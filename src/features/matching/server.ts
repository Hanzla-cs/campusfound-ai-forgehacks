import "server-only";
import { VectorCache } from "./cache";
import { CampusFoundMatchingEngine, type MatchingEngineOptions } from "./engine";
import { buildProviderChain, type ProviderChainOptions, type ProviderRateLimiters } from "./provider-chain";
import { ProviderError, type EmbeddingProvider } from "./providers";
import { ProviderRateLimiter } from "./rate-limit";

const sharedCache = new VectorCache(1_000);
const sharedRateLimiters: ProviderRateLimiters = {
  cohere: new ProviderRateLimiter(),
  openai: new ProviderRateLimiter(),
};

export interface ServerMatchingOptions
  extends Omit<MatchingEngineOptions, "providers">, ProviderChainOptions {}

/** Provider chain from the server environment, sharing one cache and one budget per provider. */
export function buildServerProviders(options: ProviderChainOptions = {}): EmbeddingProvider[] {
  return buildProviderChain({
    ...options,
    cohereApiKey: options.cohereApiKey ?? process.env.COHERE_API_KEY,
    openaiApiKey: options.openaiApiKey ?? process.env.OPENAI_API_KEY,
    cache: options.cache ?? sharedCache,
    rateLimiters: options.rateLimiters ?? sharedRateLimiters,
  });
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
