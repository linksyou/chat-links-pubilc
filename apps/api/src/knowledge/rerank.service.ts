import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_RERANK_API_URL =
  'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank';
const DEFAULT_RERANK_MODEL = 'gte-rerank-v2';
const DEFAULT_RERANK_TIMEOUT_MS = 10_000;

type RerankApiResponse = {
  output?: {
    results?: Array<{
      index?: unknown;
      relevance_score?: unknown;
    }>;
  };
  code?: string;
  message?: string;
};

export type RerankResult = {
  index: number;
  score: number;
};

@Injectable()
export class RerankService {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(configService: ConfigService) {
    const chatApiUrl = configService.get<string>('AI_API_URL')?.trim() ?? '';
    this.apiUrl =
      configService.get<string>('AI_RERANK_API_URL')?.trim().replace(/\/+$/, '') ||
      DEFAULT_RERANK_API_URL;
    const rerankApiKey = configService.get<string>('AI_RERANK_API_KEY')?.trim() ?? '';
    const sharedApiKey = configService.get<string>('AI_API_KEY')?.trim() ?? '';
    this.apiKey = rerankApiKey || (this.hasSameHost(chatApiUrl, this.apiUrl) ? sharedApiKey : '');
    this.model = configService.get<string>('AI_RERANK_MODEL')?.trim() || DEFAULT_RERANK_MODEL;
    this.timeoutMs = this.resolvePositiveInteger(
      configService.get<string>('AI_RERANK_TIMEOUT_MS'),
      DEFAULT_RERANK_TIMEOUT_MS,
    );
  }

  get configuration() {
    return {
      model: this.model,
      timeoutMs: this.timeoutMs,
    } as const;
  }

  async rerank(query: string, documents: string[], signal?: AbortSignal): Promise<RerankResult[]> {
    if (documents.length === 0) {
      return [];
    }
    if (!this.apiUrl || !this.apiKey) {
      throw new BadGatewayException('Rerank API is not configured');
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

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
          input: { query, documents },
          parameters: {
            return_documents: false,
            top_n: documents.length,
          },
        }),
        signal: requestSignal,
      });
    } catch (error) {
      throw new BadGatewayException(
        `Failed to reach rerank provider: ${this.redactSensitiveText(
          error instanceof Error ? error.message : 'unknown error',
        )}`,
      );
    }

    const text = await response.text();
    const payload = this.parseResponse(text);
    if (!response.ok || payload.code) {
      throw new BadGatewayException(
        `Rerank request failed (${response.status}): ${this.redactSensitiveText(
          payload.message ?? payload.code ?? 'rerank request failed',
        )}`,
      );
    }

    if (!Array.isArray(payload.output?.results)) {
      throw new BadGatewayException('Rerank provider returned an invalid result list');
    }

    return payload.output.results.map((result) => {
      const index = Number(result.index);
      const score = Number(result.relevance_score);
      if (!Number.isInteger(index) || index < 0 || !Number.isFinite(score)) {
        throw new BadGatewayException('Rerank provider returned an invalid result');
      }
      return { index, score };
    });
  }

  private parseResponse(text: string): RerankApiResponse {
    try {
      return JSON.parse(text) as RerankApiResponse;
    } catch {
      throw new BadGatewayException('Rerank provider returned invalid JSON');
    }
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private hasSameHost(left: string, right: string) {
    if (!left || !right) return false;
    try {
      return new URL(left).hostname === new URL(right).hostname;
    } catch {
      return false;
    }
  }

  private redactSensitiveText(value: string) {
    return value
      .split(this.apiKey)
      .join(this.apiKey ? '[redacted]' : '')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/(api[-_ ]?key\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]');
  }
}
