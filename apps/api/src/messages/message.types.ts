import { SessionResponse } from '../sessions/session.types';
import { AttachmentResponse } from '../attachments/attachments.types';

export type MessageRoleResponse = 'user' | 'assistant' | 'system' | 'tool';
export type MessageStatusResponse = 'idle' | 'streaming' | 'stopped' | 'error';

export type AgentStepRecordResponse = {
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

export type AgentCitationResponse = {
  chunkId: string;
  documentId: string;
  title: string;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  score: number;
};

export type MessageResponse = {
  id: string;
  sessionId: string;
  parentId: string | null;
  role: MessageRoleResponse;
  content: string;
  reasoningContent: string;
  status: MessageStatusResponse;
  attachments: AttachmentResponse[];
  agentSteps?: AgentStepRecordResponse[];
  citations?: AgentCitationResponse[];
  createdAt: Date;
  updatedAt: Date;
};

export type MessageMutationResponse = {
  session: SessionResponse;
  message: MessageResponse;
};
