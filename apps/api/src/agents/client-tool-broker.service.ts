import { Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RESULT_BYTES = 512 * 1024;

export type ClientToolCompletion =
  | { ok: true; output: unknown }
  | { ok: false; error: { code: string; message: string } };

type PendingClientToolCall = {
  userId: string;
  resolve: (completion: ClientToolCompletion) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof globalThis.setTimeout>;
  signal: AbortSignal;
  handleAbort: () => void;
};

export class ClientToolExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ClientToolExecutionError';
  }
}

@Injectable()
export class ClientToolBrokerService {
  readonly timeoutMs: number;
  private readonly maxResultBytes: number;
  private readonly pending = new Map<string, PendingClientToolCall>();

  constructor(configService: ConfigService) {
    this.timeoutMs = this.resolvePositiveInteger(
      configService.get<string>('CLIENT_TOOL_TIMEOUT_MS'),
      DEFAULT_TIMEOUT_MS,
    );
    this.maxResultBytes = this.resolvePositiveInteger(
      configService.get<string>('CLIENT_TOOL_MAX_RESULT_BYTES'),
      DEFAULT_MAX_RESULT_BYTES,
    );
  }

  waitForResult(
    userId: string,
    runId: string,
    callId: string,
    signal: AbortSignal,
  ): Promise<ClientToolCompletion> {
    const key = this.key(runId, callId);
    if (this.pending.has(key)) {
      throw new Error('Duplicate pending client tool call');
    }
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }

    return new Promise<ClientToolCompletion>((resolve, reject) => {
      const handleAbort = () => {
        this.cleanup(key);
        reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      };
      const timer = globalThis.setTimeout(() => {
        this.cleanup(key);
        reject(new ClientToolExecutionError('CLIENT_TOOL_TIMEOUT', 'Browser workspace tool timed out'));
      }, this.timeoutMs);

      this.pending.set(key, {
        userId,
        resolve,
        reject,
        timer,
        signal,
        handleAbort,
      });
      signal.addEventListener('abort', handleAbort, { once: true });
    });
  }

  complete(
    userId: string,
    runId: string,
    callId: string,
    completion: ClientToolCompletion,
  ) {
    const key = this.key(runId, callId);
    const pending = this.pending.get(key);
    if (!pending || pending.userId !== userId) {
      throw new NotFoundException('Pending client tool call not found');
    }
    const serialized = JSON.stringify(completion);
    if (Buffer.byteLength(serialized, 'utf8') > this.maxResultBytes) {
      throw new PayloadTooLargeException('Client tool result is too large');
    }

    this.cleanup(key);
    pending.resolve(completion);
    return { accepted: true as const };
  }

  private cleanup(key: string) {
    const pending = this.pending.get(key);
    if (!pending) {
      return;
    }
    globalThis.clearTimeout(pending.timer);
    pending.signal.removeEventListener('abort', pending.handleAbort);
    this.pending.delete(key);
  }

  private key(runId: string, callId: string) {
    return `${runId}\u0000${callId}`;
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
