import { Injectable } from '@nestjs/common';
import { KnowledgeDocumentStatusResponse } from '../knowledge/knowledge.types';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { AgentTool, AgentToolInputError, isRecord } from './agent-tool';

type KnowledgeListDocumentsInput = {
  status?: KnowledgeDocumentStatusResponse;
};

const DOCUMENT_STATUSES = new Set<KnowledgeDocumentStatusResponse>([
  'pending',
  'processing',
  'ready',
  'error',
]);

@Injectable()
export class KnowledgeListDocumentsTool implements AgentTool {
  readonly name = 'knowledge_list_documents';
  readonly description =
    'List the current user\'s private knowledge documents and their ingestion status.';
  readonly parameters = {
    type: 'object' as const,
    properties: {
      status: {
        type: 'string',
        enum: [...DOCUMENT_STATUSES],
        description: 'Optionally return only documents with this ingestion status.',
      },
    },
    additionalProperties: false,
  };

  constructor(private readonly knowledgeService: KnowledgeService) {}

  async execute(input: unknown, context: { userId: string; signal: AbortSignal }) {
    const parsed = this.parseInput(input);
    context.signal.throwIfAborted();
    const documents = await this.knowledgeService.listDocuments(context.userId);
    context.signal.throwIfAborted();
    const filtered = parsed.status
      ? documents.filter((document) => document.status === parsed.status)
      : documents;

    return {
      documents: filtered.map((document) => ({
        id: document.id,
        title: document.title,
        originalName: document.originalName,
        status: document.status,
        chunkCount: document.chunkCount,
        updatedAt: document.updatedAt,
      })),
    };
  }

  private parseInput(input: unknown): KnowledgeListDocumentsInput {
    if (input === undefined || input === null) {
      return {};
    }
    if (!isRecord(input)) {
      throw new AgentToolInputError('input must be an object');
    }
    if (input.status === undefined) {
      return {};
    }
    if (typeof input.status !== 'string' || !DOCUMENT_STATUSES.has(input.status as KnowledgeDocumentStatusResponse)) {
      throw new AgentToolInputError('status must be pending, processing, ready, or error');
    }
    return { status: input.status as KnowledgeDocumentStatusResponse };
  }
}
