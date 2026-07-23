import { Body, Controller, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { createSafeErrorResponse } from '../common/errors/safe-error-response';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator';
import { SendMessageDto } from './dto/send-message.dto';
import { SendMessageStreamEvent } from './ai-proxy.types';
import { AiProxyService } from './ai-proxy.service';

type SseResponse = {
  setHeader(name: string, value: string): void;
  flushHeaders?: () => void;
  write(chunk: string): boolean;
  end(): void;
  on(event: 'close', listener: () => void): void;
  writableEnded?: boolean;
};

@UseGuards(AuthGuard)
@Controller()
export class AiProxyController {
  constructor(private readonly aiProxyService: AiProxyService) {}

  @RateLimit({ keyPrefix: 'ai:send', points: 30, windowMs: 60 * 1000 })
  @Post('sessions/:sessionId/send')
  send(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.aiProxyService.send(request.user.sub, sessionId, dto);
  }

  @RateLimit({ keyPrefix: 'ai:send-stream', points: 30, windowMs: 60 * 1000 })
  @Post('sessions/:sessionId/send-stream')
  async sendStream(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMessageDto,
    @Res() response: SseResponse,
  ) {
    await this.writeStreamResponse(response, (signal, emit) =>
      this.aiProxyService.sendStream(request.user.sub, sessionId, dto, {
        signal,
        emit,
      }),
    );
  }

  @RateLimit({ keyPrefix: 'ai:regenerate-stream', points: 30, windowMs: 60 * 1000 })
  @Post('sessions/:sessionId/regenerate-stream')
  async regenerateStream(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMessageDto,
    @Res() response: SseResponse,
  ) {
    await this.writeStreamResponse(response, (signal, emit) =>
      this.aiProxyService.regenerateStream(request.user.sub, sessionId, dto, {
        signal,
        emit,
      }),
    );
  }

  private async writeStreamResponse(
    response: SseResponse,
    run: (
      signal: AbortSignal,
      emit: (event: SendMessageStreamEvent) => void,
    ) => Promise<void>,
  ) {
    const abortController = new AbortController();
    let streamClosed = false;

    const writeEvent = (event: SendMessageStreamEvent) => {
      if (streamClosed || response.writableEnded) {
        return;
      }

      response.write(`event: ${event.event}\n`);
      response.write(`data: ${JSON.stringify(event.data)}\n\n`);
    };

    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders?.();

    response.on('close', () => {
      streamClosed = true;
      abortController.abort();
    });

    try {
      await run(abortController.signal, writeEvent);
    } catch (error) {
      writeEvent({
        event: 'error',
        data: this.createStreamError(error),
      });
    } finally {
      if (!streamClosed && !response.writableEnded) {
        response.end();
      }
    }
  }

  private createStreamError(error: unknown) {
    const response = createSafeErrorResponse(error);
    return {
      ...response,
      message: response.error.message,
    };
  }
}