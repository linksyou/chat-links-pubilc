export type JsonSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  allOf?: Record<string, unknown>[];
  additionalProperties?: boolean;
};

export type AgentToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: JsonSchema;
  };
};

export type AgentToolContext = {
  userId: string;
  signal: AbortSignal;
};

export interface AgentTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
  readonly timeoutMs?: number;
  readonly execution?: 'server' | 'client';
  execute?(input: unknown, context: AgentToolContext): Promise<unknown>;
}

export class AgentToolInputError extends Error {
  readonly code = 'INVALID_TOOL_INPUT';

  constructor(message: string) {
    super(message);
    this.name = 'AgentToolInputError';
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
