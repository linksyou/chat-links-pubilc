import { Injectable } from '@nestjs/common';
import { KnowledgeSearchResponse } from '../knowledge/knowledge.types';
import { RetrievalService } from '../knowledge/retrieval.service';
import { AgentTool, AgentToolInputError, isRecord } from './agent-tool';

export type KnowledgeSearchToolInput = {
  query: string;
  topK?: number;
};

@Injectable()
export class KnowledgeSearchTool implements AgentTool {
  readonly name = 'knowledge_search';
  readonly description =
    'Search the current user\'s private knowledge documents for passages relevant to a query.';
  readonly parameters = {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description: 'A focused semantic search query.',
      },
      topK: {
        type: 'integer',
        minimum: 1,
        maximum: 20,
        description: 'Maximum number of passages to return.',
      },
    },
    required: ['query'],
    additionalProperties: false,
  };

  constructor(private readonly retrievalService: RetrievalService) {}

  execute(input: unknown, context: { userId: string; signal: AbortSignal }): Promise<KnowledgeSearchResponse> {
    const parsed = this.parseInput(input);
    return this.retrievalService.search(context.userId, parsed.query, parsed.topK, context.signal);
  }

  private parseInput(input: unknown): KnowledgeSearchToolInput {
    if (!isRecord(input) || typeof input.query !== 'string' || !input.query.trim()) {
      throw new AgentToolInputError('query must be a non-empty string');
    }

    if (
      input.topK !== undefined &&
      (!Number.isInteger(input.topK) || Number(input.topK) < 1 || Number(input.topK) > 20)
    ) {
      throw new AgentToolInputError('topK must be an integer between 1 and 20');
    }

    return {
      query: input.query.trim(),
      ...(input.topK === undefined ? {} : { topK: Number(input.topK) }),
    };
  }
}
