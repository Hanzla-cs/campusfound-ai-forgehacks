import { VectorCache } from "./cache";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  COHERE_EMBED_MODEL,
  DEFAULT_EMBEDDING_DIMENSION,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  IMAGES_PER_REQUEST,
  MAX_IMAGE_BYTES,
  OPENAI_EMBED_MODEL,
  TEXTS_PER_REQUEST,
  type AllowedImageMimeType,
} from "./config";

export type EmbeddingInputType = "search_query" | "search_document";

export interface ResolvedImage {
  mimeType: AllowedImageMimeType;
  base64: string;
}

/**
 * Callback supplied by the trusted server to load private storage objects by safe `imageRef`.
 * Keeps the matching module completely decoupled from Supabase credentials and prevents SSRF.
 */
export type ImageResolver = (imageRef: string) => Promise<ResolvedImage | null>;

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimension: number;
  readonly supportsImages: boolean;
  readonly version: string;
  embedTexts(texts: readonly string[], inputType: EmbeddingInputType): Promise<number[][]>;
  embedImages?(images: readonly ResolvedImage[]): Promise<number[][]>;
}

export class ProviderError extends Error {
  constructor(
    public readonly provider: string,
    public readonly code: "TIMEOUT" | "AUTH" | "RATE_LIMIT" | "HTTP_ERROR" | "INVALID_RESPONSE",
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function estimateBase64Bytes(base64: string): number {
  const cleaned = base64.trim();
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  return Math.floor((cleaned.length * 3) / 4) - padding;
}

export function validateResolvedImage(image: ResolvedImage): string {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(image.mimeType)) {
    throw new ProviderError("image", "INVALID_RESPONSE", "Unsupported image MIME type");
  }
  const trimmed = image.base64.trim();
  if (trimmed.length === 0) {
    throw new ProviderError("image", "INVALID_RESPONSE", "Empty image payload");
  }
  const bytes = estimateBase64Bytes(trimmed);
  if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) {
    throw new ProviderError("image", "INVALID_RESPONSE", "Image exceeds allowed size limit");
  }
  return `data:${image.mimeType};base64,${trimmed}`;
}

function mapHttpError(provider: string, status: number): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError(provider, "AUTH", `${provider} authentication failed`, status);
  }
  if (status === 429) {
    return new ProviderError(provider, "RATE_LIMIT", `${provider} rate limit exceeded`, status);
  }
  return new ProviderError(provider, "HTTP_ERROR", `${provider} request failed with HTTP ${status}`, status);
}

async function fetchJsonWithTimeout(
  fetchImpl: FetchLike,
  provider: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw mapHttpError(provider, response.status);
    }
    try {
      return await response.json();
    } catch (err) {
      // The deadline also covers a body that stalls after the headers arrive.
      if (controller.signal.aborted) throw err;
      throw new ProviderError(provider, "INVALID_RESPONSE", `${provider} returned invalid JSON`);
    }
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    if (controller.signal.aborted) {
      throw new ProviderError(provider, "TIMEOUT", `${provider} request timed out after ${timeoutMs}ms`);
    }
    throw new ProviderError(provider, "HTTP_ERROR", `${provider} network request failed`);
  } finally {
    clearTimeout(timer);
  }
}

function validateVectors(
  provider: string,
  vectors: unknown,
  expectedCount: number,
  expectedDim: number,
): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
    throw new ProviderError(provider, "INVALID_RESPONSE", `${provider} returned unexpected embedding count`);
  }
  const out: number[][] = [];
  for (const row of vectors) {
    if (!Array.isArray(row) || row.length !== expectedDim) {
      throw new ProviderError(provider, "INVALID_RESPONSE", `${provider} returned unexpected vector dimension`);
    }
    const nums: number[] = [];
    for (const val of row) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new ProviderError(provider, "INVALID_RESPONSE", `${provider} returned non-finite vector value`);
      }
      nums.push(val);
    }
    out.push(nums);
  }
  return out;
}

export interface CohereProviderOptions {
  apiKey: string;
  model?: string;
  dimension?: 256 | 512 | 1024 | 1536;
  timeoutMs?: number;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

/**
 * Preferred multimodal provider: Cohere Embed v4.0 (`POST /v2/embed`).
 * Supports consistent 512-dim float embeddings for both text and image inputs.
 */
export class CohereEmbedV4Provider implements EmbeddingProvider {
  readonly name = "cohere";
  readonly model: string;
  readonly dimension: number;
  readonly supportsImages = true;
  readonly version: string;

  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: CohereProviderOptions) {
    const key = options.apiKey.trim();
    if (!key) {
      throw new ProviderError("cohere", "AUTH", "Cohere API key is required");
    }
    this.apiKey = key;
    this.model = options.model ?? COHERE_EMBED_MODEL;
    this.dimension = options.dimension ?? DEFAULT_EMBEDDING_DIMENSION;
    this.version = `cohere-${this.model}-d${this.dimension}`;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    this.endpoint = `${(options.baseUrl ?? "https://api.cohere.com").replace(/\/$/, "")}/v2/embed`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embedTexts(texts: readonly string[], inputType: EmbeddingInputType): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];

    for (const batch of chunkArray(texts, TEXTS_PER_REQUEST)) {
      const payload = await fetchJsonWithTimeout(
        this.fetchImpl,
        this.name,
        this.endpoint,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            model: this.model,
            texts: batch,
            input_type: inputType,
            output_dimension: this.dimension,
            embedding_types: ["float"],
          }),
        },
        this.timeoutMs,
      );

      const floatEmbeddings = (payload as { embeddings?: { float?: unknown } })?.embeddings?.float;
      results.push(...validateVectors(this.name, floatEmbeddings, batch.length, this.dimension));
    }

    return results;
  }

  async embedImages(images: readonly ResolvedImage[]): Promise<number[][]> {
    if (images.length === 0) return [];
    const dataUris = images.map(validateResolvedImage);
    const results: number[][] = [];

    for (const batch of chunkArray(dataUris, IMAGES_PER_REQUEST)) {
      const payload = await fetchJsonWithTimeout(
        this.fetchImpl,
        this.name,
        this.endpoint,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            model: this.model,
            images: batch,
            input_type: "image",
            output_dimension: this.dimension,
            embedding_types: ["float"],
          }),
        },
        this.timeoutMs,
      );

      const floatEmbeddings = (payload as { embeddings?: { float?: unknown } })?.embeddings?.float;
      results.push(...validateVectors(this.name, floatEmbeddings, batch.length, this.dimension));
    }

    return results;
  }
}

export interface OpenAIProviderOptions {
  apiKey: string;
  model?: string;
  dimension?: number;
  timeoutMs?: number;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

/**
 * Semantic text fallback provider: OpenAI `text-embedding-3-small` (`POST /v1/embeddings`).
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai";
  readonly model: string;
  readonly dimension: number;
  readonly supportsImages = false;
  readonly version: string;

  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: OpenAIProviderOptions) {
    const key = options.apiKey.trim();
    if (!key) {
      throw new ProviderError("openai", "AUTH", "OpenAI API key is required");
    }
    this.apiKey = key;
    this.model = options.model ?? OPENAI_EMBED_MODEL;
    this.dimension = options.dimension ?? DEFAULT_EMBEDDING_DIMENSION;
    this.version = `openai-${this.model}-d${this.dimension}`;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    this.endpoint = `${(options.baseUrl ?? "https://api.openai.com").replace(/\/$/, "")}/v1/embeddings`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embedTexts(texts: readonly string[], inputType: EmbeddingInputType): Promise<number[][]> {
    void inputType;
    if (texts.length === 0) return [];
    const results: number[][] = [];

    for (const batch of chunkArray(texts, TEXTS_PER_REQUEST)) {
      const payload = await fetchJsonWithTimeout(
        this.fetchImpl,
        this.name,
        this.endpoint,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            model: this.model,
            input: batch,
            dimensions: this.dimension,
            encoding_format: "float",
          }),
        },
        this.timeoutMs,
      );

      const data = (payload as { data?: Array<{ index?: unknown; embedding?: unknown }> })?.data;
      if (!Array.isArray(data) || data.length !== batch.length) {
        throw new ProviderError(this.name, "INVALID_RESPONSE", "OpenAI returned unexpected embedding payload");
      }

      const ordered = [...data].sort((a, b) => Number(a?.index) - Number(b?.index));
      if (ordered.some((entry, position) => entry?.index !== position)) {
        throw new ProviderError(this.name, "INVALID_RESPONSE", "OpenAI returned unexpected embedding positions");
      }
      const vectors = ordered.map((item) => item.embedding);
      results.push(...validateVectors(this.name, vectors, batch.length, this.dimension));
    }

    return results;
  }
}

/**
 * Caching decorator over any EmbeddingProvider using SHA-256 keyed LRU storage.
 */
export class CachedEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimension: number;
  readonly supportsImages: boolean;
  readonly version: string;

  constructor(
    private readonly inner: EmbeddingProvider,
    private readonly cache: VectorCache = new VectorCache(),
  ) {
    this.name = inner.name;
    this.model = inner.model;
    this.dimension = inner.dimension;
    this.supportsImages = inner.supportsImages;
    this.version = inner.version;
  }

  async embedTexts(texts: readonly string[], inputType: EmbeddingInputType): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: Array<number[] | undefined> = new Array(texts.length);
    const missingIndices: number[] = [];
    const missingTexts: string[] = [];
    const missingKeys: string[] = [];

    for (let i = 0; i < texts.length; i += 1) {
      const key = VectorCache.buildKey({
        provider: this.name,
        model: this.model,
        dimension: this.dimension,
        modality: "text",
        inputType,
        payload: texts[i],
      });
      const cached = this.cache.get(key);
      if (cached) {
        results[i] = [...cached];
      } else {
        missingIndices.push(i);
        missingTexts.push(texts[i]);
        missingKeys.push(key);
      }
    }

    if (missingTexts.length > 0) {
      const fresh = await this.inner.embedTexts(missingTexts, inputType);
      for (let j = 0; j < missingIndices.length; j += 1) {
        const vec = fresh[j];
        this.cache.set(missingKeys[j], vec);
        results[missingIndices[j]] = vec;
      }
    }

    return results as number[][];
  }

  async embedImages(images: readonly ResolvedImage[]): Promise<number[][]> {
    if (!this.inner.embedImages) {
      throw new ProviderError(this.name, "INVALID_RESPONSE", `${this.name} does not support image embeddings`);
    }
    if (images.length === 0) return [];

    const results: Array<number[] | undefined> = new Array(images.length);
    const missingIndices: number[] = [];
    const missingImages: ResolvedImage[] = [];
    const missingKeys: string[] = [];

    for (let i = 0; i < images.length; i += 1) {
      const img = images[i];
      const key = VectorCache.buildKey({
        provider: this.name,
        model: this.model,
        dimension: this.dimension,
        modality: "image",
        inputType: "image",
        payload: `${img.mimeType}:${img.base64}`,
      });
      const cached = this.cache.get(key);
      if (cached) {
        results[i] = [...cached];
      } else {
        missingIndices.push(i);
        missingImages.push(img);
        missingKeys.push(key);
      }
    }

    if (missingImages.length > 0) {
      const fresh = await this.inner.embedImages(missingImages);
      for (let j = 0; j < missingIndices.length; j += 1) {
        const vec = fresh[j];
        this.cache.set(missingKeys[j], vec);
        results[missingIndices[j]] = vec;
      }
    }

    return results as number[][];
  }
}
