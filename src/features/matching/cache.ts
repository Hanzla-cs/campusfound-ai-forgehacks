import { createHash } from "node:crypto";

export interface VectorCacheStats {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
}

/**
 * Bounded LRU in-memory vector cache keyed by SHA-256 digests so raw descriptions
 * or image bytes are never held as keys, while preventing redundant embedding API calls.
 */
export class VectorCache {
  private readonly store = new Map<string, readonly number[]>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries = 1_000) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer");
    }
  }

  static buildKey(parts: {
    provider: string;
    model: string;
    dimension: number;
    modality: "text" | "image";
    inputType: string;
    payload: string;
  }): string {
    const digest = createHash("sha256")
      .update(parts.provider)
      .update("\0")
      .update(parts.model)
      .update("\0")
      .update(String(parts.dimension))
      .update("\0")
      .update(parts.modality)
      .update("\0")
      .update(parts.inputType)
      .update("\0")
      .update(parts.payload)
      .digest("hex");
    return `${parts.provider}:${parts.model}:${parts.dimension}:${parts.modality}:${digest}`;
  }

  get(key: string): readonly number[] | undefined {
    const value = this.store.get(key);
    if (!value) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    // Refresh recency for LRU eviction
    this.store.delete(key);
    this.store.set(key, value);
    return value;
  }

  set(key: string, vector: readonly number[]): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, Object.freeze([...vector]));
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats(): VectorCacheStats {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
    };
  }
}
