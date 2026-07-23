import { MessageResponse } from '../messages/message.types';
import { SessionResponse } from '../sessions/session.types';
import { StreamUsageResponse } from '../ai-proxy/ai-proxy.types';
import { KnowledgeSearchResult } from '../knowledge/knowledge.types';

export type AgentStepResponse = {
  id: string;
  runId: string;
  stepIndex: number;
  type: 'thought' | 'tool_call' | 'tool_result' | 'final';
  toolName: string | null;
  input: unknown;
  output: unknown;
  status: 'running' | 'completed' | 'error';
  latencyMs: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AgentRunResponse = {
  id: string;
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  mode: 'knowledge';
  status: 'running' | 'completed' | 'error' | 'stopped';
  startedAt: Date;
  completedAt: Date | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AgentStreamEvent =
  | {
      event: 'message';
      data:
        | {
            type: 'created';
            userMessage: MessageResponse;
            assistantMessage: MessageResponse;
            session: SessionResponse;
          }
        | {
            type: 'delta';
            assistantMessageId: string;
            delta: string;
          };
    }
  | {
      event: 'reasoning';
      data: {
        assistantMessageId: string;
        delta: string;
      };
    }
  | {
      event: 'usage';
      data: StreamUsageResponse;
    }
  | {
      event: 'agent_run';
      data: AgentRunResponse;
    }
  | {
      event: 'agent_step';
      data: AgentStepResponse;
    }
  | {
      event: 'tool_call';
      data: {
        runId: string;
        stepId: string;
        toolName: string;
        input: unknown;
      };
    }
  | {
      event: 'client_tool_call';
      data: {
        runId: string;
        stepId: string;
        callId: string;
        toolName: string;
        input: unknown;
        timeoutMs: number;
      };
    }
  | {
      event: 'tool_result';
      data: {
        runId: string;
        stepId: string;
        toolName: string;
        latencyMs: number;
        status: 'completed' | 'error';
        output: unknown;
      };
    }
  | {
      event: 'citation';
      data: {
        runId: string;
        assistantMessageId: string;
        citations: Array<
          Pick<
            KnowledgeSearchResult,
            'chunkId' | 'documentId' | 'title' | 'chunkIndex' | 'pageStart' | 'pageEnd' | 'score'
          >
        >;
      };
    }
  | {
      event: 'error';
      data: {
        assistantMessageId?: string;
        message: string;
        error?: {
          code: string;
          message: string;
          statusCode: number;
          timestamp: string;
          path?: string;
          details?: unknown;
        };
      };
    }
  | {
      event: 'done';
      data: {
        userMessage: MessageResponse;
        assistantMessage: MessageResponse;
        session: SessionResponse;
        usage: StreamUsageResponse;
      };
    };

export type AgentStreamHandlers = {
  signal: AbortSignal;
  emit: (event: AgentStreamEvent) => void;
};
