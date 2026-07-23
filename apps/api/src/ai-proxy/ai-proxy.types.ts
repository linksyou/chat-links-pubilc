import { MessageResponse } from '../messages/message.types';
import { SessionResponse } from '../sessions/session.types';

export type SendMessageResponse = {
  userMessage: MessageResponse;
  assistantMessage: MessageResponse;
  session: SessionResponse;
};

export type StreamUsageResponse = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
};

export type SendMessageStreamEvent =
  | {
      event: 'message';
      data: {
        type: 'created';
        userMessage: MessageResponse;
        assistantMessage: MessageResponse;
        session: SessionResponse;
      };
    }
  | {
      event: 'message';
      data: {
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
      data: SendMessageResponse & {
        usage: StreamUsageResponse;
      };
    };
