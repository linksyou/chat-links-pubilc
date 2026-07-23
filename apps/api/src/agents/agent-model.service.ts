import { BadGatewayException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SendMessageDto } from '../ai-proxy/dto/send-message.dto';
import { StreamUsageResponse } from '../ai-proxy/ai-proxy.types';
import { AgentToolDefinition } from './agent-tool';

const MODEL_ALIAS_MAP: Record<string, string> = {
  'DeepSeekV3.2': 'deepseek-chat',
  DeepSeekV3: 'deepseek-chat',
  'DeepSeek-R1': 'deepseek-reasoner',
};
const DEFAULT_MODEL = 'deepseek-chat';
const REQUEST_TIMEOUT_MS = 120_000;

export type AgentModelToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
};

export type AgentModelMessage =
  | {
      role: 'system' | 'user';
      content: string;
    }
  | {
      role: 'assistant';
      content: string | null;
      reasoning_content?: string;
      tool_calls?: AgentModelToolCall[];
    }
  | {
      role: 'tool';
      content: string;
      tool_call_id: string;
      name?: string;
    };

type UpstreamUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

type UpstreamStreamChunk = {
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: 'function';
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
  }>;
  usage?: UpstreamUsage;
  error?: {
    message?: string;
    type?: string;
    code?: string | number;
  };
};

@Injectable()
export class AgentModelService {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly configuredModel: string;

  constructor(configService: ConfigService) {
    this.apiUrl = this.resolveApiUrl(configService.get<string>('AI_API_URL'));
    this.apiKey = configService.get<string>('AI_API_KEY') ?? '';
    this.configuredModel = configService.get<string>('AI_MODEL') ?? DEFAULT_MODEL;
  }

  async streamChat(
    messages: AgentModelMessage[],
    dto: SendMessageDto,
    options: {
      tools: AgentToolDefinition[];
      toolChoice: 'auto' | 'none';
    },
    handlers: {
      signal: AbortSignal;
      onContent: (delta: string) => void;
      onReasoning: (delta: string) => void;
      onUsage: (usage: StreamUsageResponse) => void;
    },
  ): Promise<{
    content: string;
    reasoningContent: string;
    toolCalls: AgentModelToolCall[];
    finishReason: string | null;
    usage: StreamUsageResponse;
  }> {
    const upstreamAbortController = new AbortController();
    let streamTimedOut = false;
    const timeoutId = globalThis.setTimeout(() => {
      streamTimedOut = true;
      upstreamAbortController.abort(new BadGatewayException('AI stream timed out'));
    }, REQUEST_TIMEOUT_MS);

    const handleClientAbort = () => {
      upstreamAbortController.abort(new DOMException('The operation was aborted.', 'AbortError'));
    };

    handlers.signal.addEventListener('abort', handleClientAbort, { once: true });
    if (handlers.signal.aborted) {
      handleClientAbort();
    }

    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.resolveModel(this.configuredModel),
          messages,
          stream: true,
          enable_thinking: dto.responseMode === 'thinking',
          ...(dto.responseMode === 'thinking' ? { preserve_thinking: true } : {}),
          stream_options: { include_usage: true },
          ...(options.tools.length > 0 ? { tools: options.tools, tool_choice: options.toolChoice } : {}),
        }),
        signal: upstreamAbortController.signal,
      });

      if (!response.ok) {
        throw this.toUpstreamError(response, await response.text());
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new BadGatewayException('Streaming response body is unavailable');
      }

      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
      let reasoningContent = '';
      let usage = this.toUsageResponse();
      let finishReason: string | null = null;
      const toolCallChunks = new Map<
        number,
        { id: string; type: 'function'; name: string; arguments: string }
      >();

      const buildResult = () => ({
        content: content.trim(),
        reasoningContent: reasoningContent.trim(),
        toolCalls: this.toToolCalls(toolCallChunks),
        finishReason,
        usage,
      });

      const handlePayload = (payload: string) => {
        if (!payload || payload === '[DONE]') {
          return payload === '[DONE]';
        }

        const data = this.parseUpstreamStreamChunk(payload);
        if (data.error) {
          throw new BadGatewayException(
            `AI stream error: ${this.redactSensitiveText(
              String(data.error.message ?? data.error.type ?? data.error.code ?? 'unknown error'),
            )}`,
          );
        }

        if (data.usage) {
          usage = this.toUsageResponse(data.usage);
          handlers.onUsage(usage);
        }

        const choice = data.choices?.[0];
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
        }

        const delta = choice?.delta?.content ?? '';
        const reasoningDelta = choice?.delta?.reasoning_content ?? '';
        this.appendToolCallChunks(toolCallChunks, choice?.delta?.tool_calls ?? []);

        if (reasoningDelta) {
          reasoningContent += reasoningDelta;
          handlers.onReasoning(reasoningDelta);
        }

        if (delta) {
          content += delta;
          handlers.onContent(delta);
        }

        return false;
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.replace(/\r\n/g, '\n').split('\n\n');
        buffer = events.pop() ?? '';

        for (const event of events) {
          if (handlePayload(this.parseStreamEvent(event))) {
            return buildResult();
          }
        }
      }

      buffer += decoder.decode();
      if (buffer.trim() && handlePayload(this.parseStreamEvent(buffer))) {
        return buildResult();
      }

      if (!content.trim() && !reasoningContent.trim() && toolCallChunks.size === 0) {
        throw new BadGatewayException('AI response content is empty');
      }

      return buildResult();
    } catch (error) {
      if (streamTimedOut) {
        throw new BadGatewayException('AI stream timed out');
      }

      throw error;
    } finally {
      globalThis.clearTimeout(timeoutId);
      handlers.signal.removeEventListener('abort', handleClientAbort);
    }
  }

  private appendToolCallChunks(
    target: Map<number, { id: string; type: 'function'; name: string; arguments: string }>,
    chunks: NonNullable<NonNullable<UpstreamStreamChunk['choices']>[number]['delta']>['tool_calls'],
  ) {
    for (const chunk of chunks ?? []) {
      const index = chunk.index ?? 0;
      const current = target.get(index) ?? {
        id: '',
        type: 'function' as const,
        name: '',
        arguments: '',
      };
      current.id += chunk.id ?? '';
      current.name += chunk.function?.name ?? '';
      current.arguments += chunk.function?.arguments ?? '';
      target.set(index, current);
    }
  }

  private toToolCalls(
    chunks: Map<number, { id: string; type: 'function'; name: string; arguments: string }>,
  ): AgentModelToolCall[] {
    return [...chunks.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, call]) => {
        if (!call.id || !call.name) {
          throw new BadGatewayException('AI stream returned an incomplete tool call');
        }
        return {
          id: call.id,
          type: 'function' as const,
          function: {
            name: call.name,
            arguments: call.arguments,
          },
        };
      });
  }

  private parseStreamEvent(rawEvent: string) {
    return rawEvent
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
  }

  private parseUpstreamStreamChunk(payload: string): UpstreamStreamChunk {
    try {
      return JSON.parse(payload) as UpstreamStreamChunk;
    } catch {
      throw new BadGatewayException('AI stream returned invalid JSON from upstream.');
    }
  }

  private toUsageResponse(usage?: UpstreamUsage): StreamUsageResponse {
    return {
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      totalTokens: usage?.total_tokens ?? null,
    };
  }

  private toUpstreamError(response: Response, bodyText: string): Error {
    const upstreamMessage = this.extractUpstreamErrorMessage(bodyText);
    if (response.status >= 400 && response.status < 500) {
      return new BadGatewayException(`AI request failed (${response.status}): ${upstreamMessage}`);
    }
    return new InternalServerErrorException(`AI request failed (${response.status}): ${upstreamMessage}`);
  }

  private extractUpstreamErrorMessage(bodyText: string) {
    if (!bodyText.trim()) {
      return 'upstream provider rejected the request';
    }

    try {
      const parsed = JSON.parse(bodyText) as {
        error?: { message?: unknown; type?: unknown; code?: unknown };
        message?: unknown;
      };
      const message =
        parsed.error?.message ?? parsed.message ?? parsed.error?.type ?? parsed.error?.code;
      if (typeof message === 'string' || typeof message === 'number') {
        return this.redactSensitiveText(String(message));
      }
    } catch {
      return this.redactSensitiveText(bodyText).slice(0, 500);
    }

    return 'upstream provider rejected the request';
  }

  private redactSensitiveText(value: string) {
    let redacted = value;
    if (this.apiKey) {
      redacted = redacted.split(this.apiKey).join('[redacted]');
    }

    return redacted
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/(api[-_ ]?key\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]')
      .replace(/(authorization\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]');
  }

  private resolveApiUrl(rawUrl?: string): string {
    if (!rawUrl) {
      throw new Error('AI_API_URL is required in environment configuration');
    }

    const normalized = rawUrl.replace(/\/+$/, '');
    return normalized.endsWith('/chat/completions')
      ? normalized
      : `${normalized}/chat/completions`;
  }

  private resolveModel(model?: string) {
    if (!model) {
      return DEFAULT_MODEL;
    }
    return MODEL_ALIAS_MAP[model] ?? model;
  }
}
