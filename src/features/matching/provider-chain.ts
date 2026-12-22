import { VectorCache } from "./cache";
import {
  CachedEmbeddingProvider,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  type EmbeddingProvider,
  type FetchLike,
} from "./providers";
import { ProviderRateLimiter, RateLimitedEmbeddingProvider } from "./rate-limit";

export interface ProviderRateLimiters {
  cohere: ProviderRateLimiter;
  openai: ProviderRateLimiter;
}

export interface ProviderChainOptions {
  cohereApiKey?: string;
  openaiApiKey?: string;
  cache?: VectorCache;
  /** One budget per provider, so using up Cohere's never blocks the OpenAI fallback. */
  rateLimiters?: ProviderRateLimiters;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/** Ordered providers for the keys given: Cohere (text and photos), then OpenAI (text only). */
export function buildProviderChain(options: ProviderChainOptions): EmbeddingProvider[] {
  const { timeoutMs, fetchImpl } = options;
  const cache = options.cache ?? new VectorCache();
  const limiters = options.rateLimiters ?? { cohere: new ProviderRateLimiter(), openai: new ProviderRateLimiter() };
  const guard = (provider: EmbeddingProvider, limiter: ProviderRateLimiter) =>
    new CachedEmbeddingProvider(new RateLimitedEmbeddingProvider(provider, limiter), cache);

  const providers: EmbeddingProvider[] = [];
  const cohereKey = options.cohereApiKey?.trim();
  if (cohereKey) providers.push(guard(new CohereEmbedV4Provider({ apiKey: cohereKey, timeoutMs, fetchImpl }), limiters.cohere));
  const openaiKey = options.openaiApiKey?.trim();
  if (openaiKey) providers.push(guard(new OpenAIEmbeddingProvider({ apiKey: openaiKey, timeoutMs, fetchImpl }), limiters.openai));
  return providers;
}
