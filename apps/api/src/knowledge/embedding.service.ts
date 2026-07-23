import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_EMBEDDING_MODEL = 'text-embedding-v4';
const DEFAULT_EMBEDDING_DIMENSIONS = 1024;
const DEFAULT_EMBEDDING_BATCH_SIZE = 16;
const REQUEST_TIMEOUT_MS = 60_000;

type EmbeddingApiResponse = {
  data?: Array<{
    embedding?: unknown;
  }>;
  output?: {
    embeddings?: Array<{
      embedding?: unknown;
    }>;
  };
  error?: {
    message?: string;
    type?: string;
    code?: string | number;
  };
};

@Injectable()
export class EmbeddingService {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly dimensions: number;
  private readonly batchSize: number;

  constructor(configService: ConfigService) {
    const chatApiUrl = configService.get<string>('AI_API_URL');
    this.apiUrl = this.resolveEmbeddingApiUrl(
      configService.get<string>('AI_EMBEDDING_API_URL'),
      chatApiUrl,
    );
    this.apiKey =
      configService.get<string>('AI_EMBEDDING_API_KEY') ??
      configService.get<string>('AI_API_KEY') ??
      '';
    this.model = configService.get<string>('AI_EMBEDDING_MODEL') ?? DEFAULT_EMBEDDING_MODEL;
    this.dimensions = this.resolvePositiveInteger(
      configService.get<string>('AI_EMBEDDING_DIMENSIONS'),
      DEFAULT_EMBEDDING_DIMENSIONS,
    );
    this.batchSize = this.resolvePositiveInteger(
      configService.get<string>('AI_EMBEDDING_BATCH_SIZE'),
      DEFAULT_EMBEDDING_BATCH_SIZE,
    );
  }

  get configuration() {
    return {
      model: this.model,
      dimensions: this.dimensions,
    } as const;
  }

  async embedTexts(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const embeddings: number[][] = [];
    for (let start = 0; start < texts.length; start += this.batchSize) {
      const batch = texts.slice(start, start + this.batchSize);
      const response = await this.fetchEmbedding({ input: batch, signal });
      if (response.length !== batch.length) {
        throw new BadGatewayException('Embedding provider returned an unexpected vector count');
      }
      embeddings.push(...response);
    }
    return embeddings;
  }

  async embedQuery(query: string, signal?: AbortSignal): Promise<number[]> {
    const [embedding] = await this.embedTexts([query], signal);
    return embedding;
  }

  private async fetchEmbedding(input: { input: string[]; signal?: AbortSignal }) {
    if (!this.apiUrl || !this.apiKey) {
      throw new BadGatewayException('Embedding API is not configured');
    }

    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          input: input.input,
          dimensions: this.dimensions,
        }),
        signal,
      });
    } catch (error) {
      throw new BadGatewayException(
        `Failed to reach embedding provider: ${this.redactSensitiveText(
          error instanceof Error ? error.message : 'unknown error',
        )}`,
      );
    }

    const text = await response.text();
    const payload = this.parseEmbeddingResponse(text);

    if (!response.ok || payload.error) {
      const message =
        payload.error?.message ?? payload.error?.type ?? payload.error?.code ?? 'embedding request failed';
      throw new BadGatewayException(
        `Embedding request failed (${response.status}): ${this.redactSensitiveText(String(message))}`,
      );
    }

    const rawEmbeddings = payload.data ?? payload.output?.embeddings ?? [];
    return rawEmbeddings.map((item) => this.normalizeEmbedding(item.embedding));
  }

  private parseEmbeddingResponse(text: string): EmbeddingApiResponse {
    try {
      return JSON.parse(text) as EmbeddingApiResponse;
    } catch {
      throw new BadGatewayException('Embedding provider returned invalid JSON');
    }
  }

  private normalizeEmbedding(value: unknown): number[] {
    if (!Array.isArray(value)) {
      throw new BadGatewayException('Embedding provider returned an invalid vector');
    }

    const vector = value.map((entry) => Number(entry));
    if (vector.length !== this.dimensions || vector.some((entry) => !Number.isFinite(entry))) {
      throw new BadGatewayException(
        `Embedding provider returned a vector with dimensions other than ${this.dimensions}`,
      );
    }
    if (vector.length === 0) {
      throw new BadGatewayException('Embedding provider returned an invalid vector');
    }

    return vector;
  }

  private resolveEmbeddingApiUrl(rawEmbeddingUrl?: string, rawChatUrl?: string) {
    const configured = rawEmbeddingUrl?.trim();
    if (configured) {
      return configured.replace(/\/+$/, '');
    }

    const chatUrl = rawChatUrl?.trim();
    if (!chatUrl) {
      return '';
    }

    return chatUrl
      .replace(/\/+$/, '')
      .replace(/\/chat\/completions$/, '')
      .replace(/\/v1$/, '/v1')
      .concat('/embeddings');
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private redactSensitiveText(value: string) {
    return value
      .split(this.apiKey)
      .join(this.apiKey ? '[redacted]' : '')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/(api[-_ ]?key\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]');
  }
}
