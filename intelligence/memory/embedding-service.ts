import crypto from "node:crypto";

import { performSafeRuntimeHttpCall } from "../runtime/adapters/http-helper.ts";
import { validateControlledEndpointUrl } from "../runtime/endpoint-guard.ts";

export const LOCAL_EMBEDDING_MODEL_ID = "local_hash_ngram_384_v1";
export const LOCAL_EMBEDDING_DIMENSIONS = 384;

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "our",
  "their",
  "about",
  "after",
  "before",
  "should",
  "would",
  "could",
  "must",
  "will",
  "have",
  "has",
  "are",
  "was",
  "were",
  "not",
  "but",
  "all",
  "any",
  "can",
  "may",
  "use",
  "using",
  "make",
  "made",
  "need",
  "needs",
  "owner",
]);

function hash32(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function normalize(vector: number[]): number[] {
  let norm = 0;
  for (const value of vector) norm += value * value;
  const divisor = Math.sqrt(norm);
  if (divisor === 0) return vector;
  return vector.map((value) => value / divisor);
}

function localFeatures(text: string): Array<{ token: string; weight: number }> {
  const normalized = text.toLowerCase();
  const words = normalized
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));
  const features: Array<{ token: string; weight: number }> = [];
  for (const word of words) {
    features.push({ token: `w:${word}`, weight: 1 });
    const padded = `^${word}$`;
    for (let index = 0; index <= padded.length - 3; index += 1) {
      features.push({ token: `g:${padded.slice(index, index + 3)}`, weight: 0.35 });
    }
  }
  for (let index = 0; index < words.length - 1; index += 1) {
    features.push({ token: `b:${words[index]}_${words[index + 1]}`, weight: 0.7 });
  }
  return features;
}

export interface EmbeddingProvider {
  readonly model_id: string;
  readonly dimensions: number;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export class LocalHashEmbeddingProvider implements EmbeddingProvider {
  readonly model_id = LOCAL_EMBEDDING_MODEL_ID;
  readonly dimensions = LOCAL_EMBEDDING_DIMENSIONS;

  embedSync(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    for (const feature of localFeatures(text)) {
      const index = hash32(feature.token) % this.dimensions;
      const sign = hash32(`sign:${feature.token}`) % 2 === 0 ? 1 : -1;
      vector[index] += sign * feature.weight;
    }
    return normalize(vector);
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedSync(text));
  }
}

export interface OpenAiCompatibleEmbeddingOptions {
  baseUrl: string;
  modelId: string;
  dimensions: number;
  secretName?: string | null;
  secretResolver?: (name: string) => string | undefined;
  timeoutMs?: number;
}

export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly model_id: string;
  readonly dimensions: number;
  private readonly baseUrl: string;
  private readonly secretName: string | null;
  private readonly secretResolver?: (name: string) => string | undefined;
  private readonly timeoutMs: number;

  constructor(options: OpenAiCompatibleEmbeddingOptions) {
    this.model_id = options.modelId;
    this.dimensions = Math.max(16, Math.round(options.dimensions));
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.secretName = options.secretName ?? null;
    this.secretResolver = options.secretResolver;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private endpoint(): string {
    return /\/v1$/i.test(this.baseUrl)
      ? `${this.baseUrl}/embeddings`
      : `${this.baseUrl}/v1/embeddings`;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    const endpoint = validateControlledEndpointUrl(this.endpoint());
    if (!endpoint.valid || !endpoint.normalized_url) {
      throw new Error(endpoint.error ?? "Embedding endpoint is not permitted.");
    }
    const headers: Record<string, string> = {};
    if (this.secretName) {
      const secret = this.secretResolver?.(this.secretName);
      if (!secret || secret.trim().length < 4) {
        throw new Error(`Embedding credential "${this.secretName}" is not available.`);
      }
      headers.Authorization = `Bearer ${secret.trim()}`;
    }
    const response = await performSafeRuntimeHttpCall({
      method: "POST",
      url: endpoint.normalized_url,
      body: { model: this.model_id, input: texts },
      headers,
      timeoutMs: this.timeoutMs,
      signal,
    });
    if (!response.ok) {
      throw new Error(response.error ?? "Embedding request failed.");
    }
    const payload = response.json as {
      data?: Array<{ index?: number; embedding?: unknown }>;
    } | null;
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const vectors = rows
      .map((row, index) => ({
        index: typeof row.index === "number" ? row.index : index,
        vector: Array.isArray(row.embedding)
          ? row.embedding.filter((value): value is number => typeof value === "number")
          : [],
      }))
      .sort((a, b) => a.index - b.index);
    if (vectors.length !== texts.length || vectors.some((row) => row.vector.length === 0)) {
      throw new Error("Embedding response did not contain one vector per input.");
    }
    return vectors.map((row) => normalize(row.vector));
  }
}

export class EmbeddingService {
  private readonly local: LocalHashEmbeddingProvider;
  private readonly remote?: OpenAiCompatibleEmbeddingProvider;

  constructor(options?: {
    local?: LocalHashEmbeddingProvider;
    remote?: OpenAiCompatibleEmbeddingProvider;
  }) {
    this.local = options?.local ?? new LocalHashEmbeddingProvider();
    this.remote = options?.remote;
  }

  get local_model_id(): string {
    return this.local.model_id;
  }

  get local_dimensions(): number {
    return this.local.dimensions;
  }

  get active_model_id(): string {
    return this.remote?.model_id ?? this.local.model_id;
  }

  get active_dimensions(): number {
    return this.remote?.dimensions ?? this.local.dimensions;
  }

  get remote_configured(): boolean {
    return this.remote !== undefined;
  }

  embedSyncLocal(text: string): number[] {
    return this.local.embedSync(text);
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    return this.remote ? this.remote.embed(texts, signal) : this.local.embed(texts);
  }

  contentHash(text: string): string {
    return crypto.createHash("sha256").update(text).digest("hex");
  }
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length === 0 || right.length === 0 || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}
