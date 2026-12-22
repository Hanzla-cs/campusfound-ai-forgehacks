import "server-only";
import { VectorCache } from "./cache";
import { CampusFoundMatchingEngine, type MatchingEngineOptions } from "./engine";
import {
  CachedEmbeddingProvider,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  type EmbeddingProvider,
} from "./providers";
import { ProviderRateLimiter, RateLimitedEmbeddingProvider } from "./rate-limit";

const sharedCache = new VectorCache(1_000);
const sharedRateLimiter = new ProviderRateLimiter();

export interface ServerMatchingOptions
  extends Omit<MatchingEngineOptions, "providers"> {
  cohereApiKey?: string;
  openaiApiKey?: string;
  cache?: VectorCache;
  rateLimiter?: ProviderRateLimiter;
  timeoutMs?: number;
}

/**
 * Builds the ordered server-side provider chain from environment configuration:
 * 1. Cohere Embed v4.0 (preferred, multimodal text+image, 512d)
 * 2. OpenAI text-embedding-3-small (semantic fallback, 512d)
 * 3. Deterministic rules_only fallback inside CampusFoundMatchingEngine (if enabled)
 */
export function buildServerProviders(
  options: Pick<
    ServerMatchingOptions,
    "cohereApiKey" | "openaiApiKey" | "cache" | "rateLimiter" | "timeoutMs"
  > = {},
): EmbeddingProvider[] {
  const cache = options.cache ?? sharedCache;
  const rateLimiter = options.rateLimiter ?? sharedRateLimiter;
  const providers: EmbeddingProvider[] = [];

  const cohereKey = (options.cohereApiKey ?? process.env.COHERE_API_KEY ?? "").trim();
  if (cohereKey) {
    providers.push(
      new CachedEmbeddingProvider(
        new RateLimitedEmbeddingProvider(
          new CohereEmbedV4Provider({
            apiKey: cohereKey,
            timeoutMs: options.timeoutMs,
          }),
          rateLimiter,
        ),
        cache,
      ),
    );
  }

  const openaiKey = (options.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "").trim();
  if (openaiKey) {
    providers.push(
      new CachedEmbeddingProvider(
        new RateLimitedEmbeddingProvider(
          new OpenAIEmbeddingProvider({
            apiKey: openaiKey,
            timeoutMs: options.timeoutMs,
          }),
          rateLimiter,
        ),
        cache,
      ),
    );
  }

  return providers;
}

export function createServerMatchingEngine(
  options: ServerMatchingOptions = {},
): CampusFoundMatchingEngine {
  const providers = buildServerProviders(options);
  return new CampusFoundMatchingEngine({
    providers,
    imageResolver: options.imageResolver,
    locationLabels: options.locationLabels,
    weights: options.weights,
    thresholds: options.thresholds,
    timeWindow: options.timeWindow,
    allowRulesFallback: options.allowRulesFallback ?? true,
  });
}

export interface ProviderCheckResult {
  provider: string;
  model: string;
  dimension: number;
  ok: boolean;
  latencyMs: number;
  errorCode?: string;
}

export async function verifyServerProviders(): Promise<ProviderCheckResult[]> {
  const providers = buildServerProviders({ cache: new VectorCache(16) });
  const results: ProviderCheckResult[] = [];

  for (const provider of providers) {
    const start = performance.now();
    try {
      const vecs = await provider.embedTexts(
        ["Over-ear wireless headphones in a soft case"],
        "search_query",
      );
      const ok = vecs.length === 1 && vecs[0].length === provider.dimension;
      results.push({
        provider: provider.name,
        model: provider.model,
        dimension: provider.dimension,
        ok,
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      });
    } catch (err) {
      results.push({
        provider: provider.name,
        model: provider.model,
        dimension: provider.dimension,
        ok: false,
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        errorCode: err instanceof ProviderError ? err.code : "UNKNOWN",
      });
    }
  }

  return results;
}
