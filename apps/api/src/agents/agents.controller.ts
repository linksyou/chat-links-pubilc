import { Body, Controller, Get, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { SendMessageDto } from '../ai-proxy/dto/send-message.dto';
import { createSafeErrorResponse } from '../common/errors/safe-error-response';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentStreamEvent } from './agents.types';
import { ClientToolBrokerService } from './client-tool-broker.service';
import { CompleteClientToolDto } from './dto/complete-client-tool.dto';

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
export class AgentsController {
  constructor(
    private readonly orchestrator: AgentOrchestratorService,
    private readonly clientToolBroker: ClientToolBrokerService,
  ) {}

  @RateLimit({ keyPrefix: 'agent:stream', points: 30, windowMs: 60 * 1000 })
  @Post('sessions/:sessionId/agent-stream')
  async sendAgentStream(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMessageDto,
    @Res() response: SseResponse,
  ) {
    await this.writeStreamResponse(response, (signal, emit) =>
      this.orchestrator.sendKnowledgeStream(request.user.sub, sessionId, dto, {
        signal,
        emit,
      }),
    );
  }

  @RateLimit({ keyPrefix: 'agent:regenerate-stream', points: 30, windowMs: 60 * 1000 })
  @Post('sessions/:sessionId/agent-regenerate-stream')
  async regenerateAgentStream(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMessageDto,
    @Res() response: SseResponse,
  ) {
    await this.writeStreamResponse(response, (signal, emit) =>
      this.orchestrator.sendKnowledgeStream(request.user.sub, sessionId, dto, {
        signal,
        emit,
      }, {
        regenerate: true,
      }),
    );
  }

  @Get('agent-runs/:runId')
  getRun(@Req() request: AuthenticatedRequest, @Param('runId') runId: string) {
    return this.orchestrator.getRun(request.user.sub, runId);
  }

  @Get('agent-runs/:runId/steps')
  getRunSteps(@Req() request: AuthenticatedRequest, @Param('runId') runId: string) {
    return this.orchestrator.getRunSteps(request.user.sub, runId);
  }

  @RateLimit({ keyPrefix: 'agent:client-tool-result', points: 240, windowMs: 60 * 1000 })
  @Post('agent-runs/:runId/client-tool-results/:callId')
  completeClientTool(
    @Req() request: AuthenticatedRequest,
    @Param('runId') runId: string,
    @Param('callId') callId: string,
    @Body() dto: CompleteClientToolDto,
  ) {
    return this.clientToolBroker.complete(
      request.user.sub,
      runId,
      callId,
      dto.ok
        ? { ok: true, output: dto.output ?? null }
        : {
            ok: false,
            error: {
              code: dto.errorCode?.trim() || 'CLIENT_TOOL_FAILED',
              message: dto.errorMessage?.trim() || 'Browser workspace tool failed',
            },
          },
    );
  }

  private async writeStreamResponse(
    response: SseResponse,
    run: (
      signal: AbortSignal,
      emit: (event: AgentStreamEvent) => void,
    ) => Promise<void>,
  ) {
    const abortController = new AbortController();
    let streamClosed = false;

    const writeEvent = (event: AgentStreamEvent) => {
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
