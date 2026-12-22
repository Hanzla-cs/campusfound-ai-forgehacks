import { IMAGES_PER_REQUEST, TEXTS_PER_REQUEST } from "./config";
import {
  ProviderError,
  type EmbeddingInputType,
  type EmbeddingProvider,
  type ResolvedImage,
} from "./providers";

export interface RateLimitWindow {
  maxCalls: number;
  windowMs: number;
}

export interface RateLimiterOptions {
  /** One or more sliding windows enforced together (e.g., per-minute and per-hour). */
  windows?: readonly RateLimitWindow[];
  /** Injectable clock for deterministic testing. Defaults to `Date.now`. */
  now?: () => number;
}

export const DEFAULT_PROVIDER_RATE_LIMITS: readonly RateLimitWindow[] = Object.freeze([
  Object.freeze({ maxCalls: 30, windowMs: 60_000 }),
  Object.freeze({ maxCalls: 200, windowMs: 3_600_000 }),
]);

/**
 * In-memory sliding-window guard placed underneath `CachedEmbeddingProvider` so cache hits
 * are free while repeated outbound paid provider calls are capped per server instance.
 */
export class ProviderRateLimiter {
  private readonly windows: readonly RateLimitWindow[];
  private readonly maxWindowMs: number;
  private readonly now: () => number;
  private readonly timestamps: number[] = [];

  constructor(options: RateLimiterOptions = {}) {
    const windows = options.windows ?? DEFAULT_PROVIDER_RATE_LIMITS;
    if (windows.length === 0) {
      throw new RangeError("At least one rate-limit window is required");
    }
    for (const w of windows) {
      if (!Number.isInteger(w.maxCalls) || w.maxCalls < 1 || w.windowMs < 1) {
        throw new RangeError("Rate-limit windows must have positive maxCalls and windowMs");
      }
    }
    this.windows = windows;
    this.maxWindowMs = Math.max(...windows.map((w) => w.windowMs));
    this.now = options.now ?? Date.now;
  }

  /**
   * Reserves `calls` outbound slots together, or none. Returns `false` if any window lacks room.
   */
  tryAcquire(calls = 1): boolean {
    const current = this.now();
    this.prune(current);
    for (const w of this.windows) {
      const cutoff = current - w.windowMs;
      let count = 0;
      for (let i = this.timestamps.length - 1; i >= 0; i -= 1) {
        if (this.timestamps[i] > cutoff) count += 1;
        else break;
      }
      if (count + calls > w.maxCalls) {
        return false;
      }
    }
    for (let i = 0; i < calls; i += 1) this.timestamps.push(current);
    return true;
  }

  recentCalls(windowMs = this.maxWindowMs): number {
    const current = this.now();
    this.prune(current);
    const cutoff = current - windowMs;
    return this.timestamps.filter((t) => t > cutoff).length;
  }

  reset(): void {
    this.timestamps.length = 0;
  }

  private prune(current: number): void {
    const cutoff = current - this.maxWindowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }
}

/**
 * Decorator that enforces a `ProviderRateLimiter` before invoking an outbound `EmbeddingProvider`.
 * On limit exhaustion, raises `ProviderError(provider, "RATE_LIMIT")` before any network call.
 */
export class RateLimitedEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimension: number;
  readonly supportsImages: boolean;
  readonly version: string;

  constructor(
    private readonly inner: EmbeddingProvider,
    private readonly limiter: ProviderRateLimiter = new ProviderRateLimiter(),
  ) {
    this.name = inner.name;
    this.model = inner.model;
    this.dimension = inner.dimension;
    this.supportsImages = inner.supportsImages;
    this.version = inner.version;
  }

  async embedTexts(texts: readonly string[], inputType: EmbeddingInputType): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.limiter.tryAcquire(Math.ceil(texts.length / TEXTS_PER_REQUEST))) {
      throw new ProviderError(
        this.name,
        "RATE_LIMIT",
        `${this.name} local outbound call budget exceeded`,
        429,
      );
    }
    return this.inner.embedTexts(texts, inputType);
  }

  async embedImages(images: readonly ResolvedImage[]): Promise<number[][]> {
    if (!this.inner.embedImages) {
      throw new ProviderError(
        this.name,
        "INVALID_RESPONSE",
        `${this.name} does not support image embeddings`,
      );
    }
    if (images.length === 0) return [];
    if (!this.limiter.tryAcquire(Math.ceil(images.length / IMAGES_PER_REQUEST))) {
      throw new ProviderError(
        this.name,
        "RATE_LIMIT",
        `${this.name} local outbound call budget exceeded`,
        429,
      );
    }
    return this.inner.embedImages(images);
  }
}
