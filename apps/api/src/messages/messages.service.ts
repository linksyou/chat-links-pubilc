import { Injectable, NotFoundException } from '@nestjs/common';
import { MessageRole, MessageStatus, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SessionResponse } from '../sessions/session.types';
import { AttachmentKindResponse, AttachmentResponse } from '../attachments/attachments.types';
import { CreateMessageDto } from './dto/create-message.dto';
import { UpdateMessageDto } from './dto/update-message.dto';
import {
  MessageMutationResponse,
  MessageResponse,
  MessageRoleResponse,
  MessageStatusResponse,
  AgentCitationResponse,
  AgentStepRecordResponse,
} from './message.types';

type PersistedMessage = {
  id: string;
  chatSessionId: string;
  parentId: string | null;
  role: MessageRole;
  content: string;
  reasoningContent: string;
  status: MessageStatus;
  attachments?: PersistedMessageAttachment[];
  agentAssistantRuns?: PersistedAgentRun[];
  createdAt: Date;
  updatedAt: Date;
};

type PersistedAgentRun = {
  id: string;
  steps: PersistedAgentStep[];
};

type PersistedAgentStep = {
  id: string;
  runId: string;
  stepIndex: number;
  type: string;
  toolName: string | null;
  input: Prisma.JsonValue | null;
  output: Prisma.JsonValue | null;
  status: string;
  latencyMs: number | null;
  createdAt: Date;
  updatedAt: Date;
};

type PersistedMessageAttachment = {
  attachment: {
    id: string;
    originalName: string;
    mimeType: string;
    byteSize: number;
    createdAt: Date;
    updatedAt: Date;
  };
};

type PersistedSession = {
  id: string;
  title: string | null;
  customTitle: string | null;
  preview: string | null;
  activeMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type SessionMessage = Pick<
  PersistedMessage,
  'id' | 'parentId' | 'role' | 'createdAt' | 'updatedAt'
>;

const DEFAULT_TITLE = 'New Chat';

@Injectable()
export class MessagesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, sessionId: string): Promise<MessageResponse[]> {
    const session = await this.findOwnedSessionOrThrow(userId, sessionId);
    const messages = await this.prisma.message.findMany({
      where: {
        userId,
        chatSessionId: session.id,
      },
      orderBy: [{ createdAt: 'asc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      select: this.messageSelect,
    });

    return messages.map((message) => this.toMessageResponse(message));
  }

  async create(
    userId: string,
    sessionId: string,
    dto: CreateMessageDto,
  ): Promise<MessageMutationResponse> {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOwnedSessionOrThrow(userId, sessionId, tx);
      const role = this.normalizeRole(dto.role);
      const hasParentId = Object.prototype.hasOwnProperty.call(dto, 'parentId');
      const parentId = hasParentId
        ? dto.parentId ?? null
        : session.activeMessageId ?? null;

      await this.ensureParentBelongsToSession(userId, session.id, parentId, tx);

      const message = await tx.message.create({
        data: {
          userId,
          chatSessionId: session.id,
          parentId,
          role,
          content: dto.content ?? '',
          reasoningContent: dto.reasoningContent ?? '',
          status: dto.status ? this.normalizeStatus(dto.status) : MessageStatus.IDLE,
        },
        select: this.messageSelect,
      });
      const updatedSession = await tx.chatSession.update({
        where: { id: session.id },
        data: { activeMessageId: message.id },
        select: this.sessionSelect,
      });

      return {
        session: this.toSessionResponse(updatedSession),
        message: this.toMessageResponse(message),
      };
    });
  }

  async update(
    userId: string,
    messageId: string,
    dto: UpdateMessageDto,
  ): Promise<MessageResponse> {
    const currentMessage = await this.findOwnedMessageOrThrow(userId, messageId);
    const updateData: Prisma.MessageUpdateInput = {};

    if (Object.prototype.hasOwnProperty.call(dto, 'content')) {
      updateData.content = dto.content ?? '';
    }

    if (Object.prototype.hasOwnProperty.call(dto, 'reasoningContent')) {
      updateData.reasoningContent = dto.reasoningContent ?? '';
    }

    if (Object.prototype.hasOwnProperty.call(dto, 'status') && dto.status) {
      updateData.status = this.normalizeStatus(dto.status);
    }

    const message = await this.prisma.message.update({
      where: { id: currentMessage.id },
      data: updateData,
      select: this.messageSelect,
    });

    return this.toMessageResponse(message);
  }

  async selectBranch(userId: string, messageId: string): Promise<SessionResponse> {
    const selectedMessage = await this.findOwnedMessageOrThrow(userId, messageId);
    const session = await this.findOwnedSessionOrThrow(
      userId,
      selectedMessage.chatSessionId,
    );
    const messages = await this.listSessionMessages(userId, session.id);
    const activeMessageId = this.resolveBranchLeaf(messages, selectedMessage.id);

    const updatedSession = await this.prisma.chatSession.update({
      where: { id: session.id },
      data: { activeMessageId },
      select: this.sessionSelect,
    });

    return this.toSessionResponse(updatedSession);
  }

  async regeneratePlaceholder(
    userId: string,
    sessionId: string,
  ): Promise<MessageMutationResponse> {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOwnedSessionOrThrow(userId, sessionId, tx);
      const messages = await this.listSessionMessages(userId, session.id, tx);
      const activePath = this.buildActivePath(messages, session.activeMessageId);
      const parentMessage =
        [...activePath].reverse().find((message) => message.role === MessageRole.USER) ??
        [...messages].reverse().find((message) => message.role === MessageRole.USER);

      if (!parentMessage) {
        throw new NotFoundException('User message not found');
      }

      const message = await tx.message.create({
        data: {
          userId,
          chatSessionId: session.id,
          parentId: parentMessage.id,
          role: MessageRole.ASSISTANT,
          content: '',
          reasoningContent: '',
          status: MessageStatus.STREAMING,
        },
        select: this.messageSelect,
      });
      const updatedSession = await tx.chatSession.update({
        where: { id: session.id },
        data: { activeMessageId: message.id },
        select: this.sessionSelect,
      });

      return {
        session: this.toSessionResponse(updatedSession),
        message: this.toMessageResponse(message),
      };
    });
  }

  private findOwnedSessionOrThrow(
    userId: string,
    sessionId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.chatSession
      .findFirst({
        where: {
          id: sessionId,
          userId,
          deletedAt: null,
        },
        select: this.sessionSelect,
      })
      .then((session) => {
        if (!session) {
          throw new NotFoundException('Session not found');
        }

        return session;
      });
  }

  private findOwnedMessageOrThrow(userId: string, messageId: string) {
    return this.prisma.message
      .findFirst({
        where: {
          id: messageId,
          userId,
          chatSession: {
            deletedAt: null,
          },
        },
        select: this.messageSelect,
      })
      .then((message) => {
        if (!message) {
          throw new NotFoundException('Message not found');
        }

        return message;
      });
  }

  private async ensureParentBelongsToSession(
    userId: string,
    sessionId: string,
    parentId: string | null,
    client: Prisma.TransactionClient | PrismaService,
  ) {
    if (!parentId) {
      return;
    }

    const parent = await client.message.findFirst({
      where: {
        id: parentId,
        userId,
        chatSessionId: sessionId,
      },
      select: { id: true },
    });

    if (!parent) {
      throw new NotFoundException('Parent message not found');
    }
  }

  private listSessionMessages(
    userId: string,
    sessionId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.message.findMany({
      where: {
        userId,
        chatSessionId: sessionId,
      },
      orderBy: [{ createdAt: 'asc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        parentId: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  private buildActivePath(
    messages: SessionMessage[],
    activeMessageId: string | null,
  ): SessionMessage[] {
    if (!activeMessageId) {
      return [];
    }

    const messageMap = new Map(messages.map((message) => [message.id, message]));
    const path: SessionMessage[] = [];
    const visitedIds = new Set<string>();
    let currentId: string | null = activeMessageId;

    while (currentId && !visitedIds.has(currentId)) {
      visitedIds.add(currentId);
      const message = messageMap.get(currentId);

      if (!message) {
        break;
      }

      path.push(message);
      currentId = message.parentId;
    }

    return path.reverse();
  }

  private resolveBranchLeaf(
    messages: SessionMessage[],
    startMessageId: string,
  ): string {
    const messageMap = new Map(messages.map((message) => [message.id, message]));
    const childrenByParentId = new Map<string, SessionMessage[]>();
    let currentMessage = messageMap.get(startMessageId);

    for (const message of messages) {
      if (!message.parentId) {
        continue;
      }

      const children = childrenByParentId.get(message.parentId) ?? [];
      children.push(message);
      childrenByParentId.set(message.parentId, children);
    }

    while (currentMessage) {
      const children = childrenByParentId.get(currentMessage.id) ?? [];

      if (children.length === 0) {
        return currentMessage.id;
      }

      currentMessage = children[children.length - 1];
    }

    return startMessageId;
  }

  private readonly messageSelect = {
    id: true,
    chatSessionId: true,
    parentId: true,
    role: true,
    content: true,
    reasoningContent: true,
    status: true,
    attachments: {
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] as Prisma.MessageAttachmentOrderByWithRelationInput[],
      select: {
        attachment: {
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            byteSize: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    },
    agentAssistantRuns: {
      orderBy: [{ createdAt: 'desc' }] as Prisma.AgentRunOrderByWithRelationInput[],
      take: 1,
      select: {
        id: true,
        steps: {
          orderBy: [{ stepIndex: 'asc' }] as Prisma.AgentStepOrderByWithRelationInput[],
          select: {
            id: true,
            runId: true,
            stepIndex: true,
            type: true,
            toolName: true,
            input: true,
            output: true,
            status: true,
            latencyMs: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    },
    createdAt: true,
    updatedAt: true,
  } satisfies Prisma.MessageSelect;

  private readonly sessionSelect = {
    id: true,
    title: true,
    customTitle: true,
    preview: true,
    activeMessageId: true,
    createdAt: true,
    updatedAt: true,
  } as const;

  private toMessageResponse(message: PersistedMessage): MessageResponse {
    return {
      id: message.id,
      sessionId: message.chatSessionId,
      parentId: message.parentId,
      role: this.toRoleResponse(message.role),
      content: message.content,
      reasoningContent: message.reasoningContent,
      status: this.toStatusResponse(message.status),
      attachments: (message.attachments ?? []).map((link) => this.toAttachmentResponse(link.attachment)),
      agentSteps: this.toAgentStepResponses(message),
      citations: this.toAgentCitationResponses(message),
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
    };
  }

  private toAgentStepResponses(message: PersistedMessage): AgentStepRecordResponse[] | undefined {
    const steps = message.agentAssistantRuns?.[0]?.steps ?? [];
    if (steps.length === 0) {
      return undefined;
    }

    return steps.map((step) => ({
      id: step.id,
      runId: step.runId,
      stepIndex: step.stepIndex,
      type: step.type.toLowerCase() as AgentStepRecordResponse['type'],
      toolName: step.toolName,
      input: step.input,
      output: step.output,
      status: step.status.toLowerCase() as AgentStepRecordResponse['status'],
      latencyMs: step.latencyMs,
      createdAt: step.createdAt,
      updatedAt: step.updatedAt,
    }));
  }

  private toAgentCitationResponses(message: PersistedMessage): AgentCitationResponse[] | undefined {
    const results = (message.agentAssistantRuns?.[0]?.steps ?? [])
      .filter((step) => step.type === 'TOOL_RESULT' && step.status === 'COMPLETED')
      .flatMap((step) => {
        const output = step.output;
        if (!output || typeof output !== 'object' || !('results' in output)) {
          return [];
        }
        return Array.isArray(output.results) ? output.results : [];
      });

    const citations = results
      .map((result): AgentCitationResponse | null => {
        if (!result || typeof result !== 'object') {
          return null;
        }

        const item = result as Record<string, unknown>;
        const chunkId = typeof item.chunkId === 'string' ? item.chunkId : null;
        const documentId = typeof item.documentId === 'string' ? item.documentId : null;
        const title = typeof item.title === 'string' ? item.title : null;
        const chunkIndex = Number(item.chunkIndex);
        const pageStart = item.pageStart === null || item.pageStart === undefined ? null : Number(item.pageStart);
        const pageEnd = item.pageEnd === null || item.pageEnd === undefined ? null : Number(item.pageEnd);
        const score = Number(item.score);

        if (
          !chunkId ||
          !documentId ||
          !title ||
          !Number.isFinite(chunkIndex) ||
          (pageStart !== null && !Number.isFinite(pageStart)) ||
          (pageEnd !== null && !Number.isFinite(pageEnd)) ||
          !Number.isFinite(score)
        ) {
          return null;
        }

        return {
          chunkId,
          documentId,
          title,
          chunkIndex,
          pageStart,
          pageEnd,
          score,
        };
      })
      .filter((result): result is AgentCitationResponse => result !== null)
      .filter(
        (citation, index, all) =>
          all.findIndex((candidate) => candidate.chunkId === citation.chunkId) === index,
      );

    return citations.length > 0 ? citations : undefined;
  }

  private toAttachmentResponse(
    attachment: PersistedMessageAttachment['attachment'],
  ): AttachmentResponse {
    return {
      id: attachment.id,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      byteSize: attachment.byteSize,
      kind: this.toAttachmentKindResponse(attachment.mimeType),
      createdAt: attachment.createdAt,
      updatedAt: attachment.updatedAt,
    };
  }

  private toSessionResponse(session: PersistedSession): SessionResponse {
    const customTitle = session.customTitle?.trim() || null;
    const preview = session.preview?.trim() ?? '';
    const storedTitle = session.title?.trim() || '';

    return {
      id: session.id,
      title: customTitle || (storedTitle && storedTitle !== DEFAULT_TITLE ? storedTitle : this.deriveAutoTitle(preview)),
      customTitle,
      preview: session.preview ?? '',
      activeMessageId: session.activeMessageId ?? null,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }

  private normalizeRole(value: string): MessageRole {
    const normalized = value.trim().toUpperCase();

    if (normalized in MessageRole) {
      return MessageRole[normalized as keyof typeof MessageRole];
    }

    throw new NotFoundException('Message role not found');
  }

  private normalizeStatus(value: string): MessageStatus {
    const normalized = value.trim().toUpperCase();

    if (normalized in MessageStatus) {
      return MessageStatus[normalized as keyof typeof MessageStatus];
    }

    throw new NotFoundException('Message status not found');
  }

  private toRoleResponse(role: MessageRole): MessageRoleResponse {
    return role.toLowerCase() as MessageRoleResponse;
  }

  private toStatusResponse(status: MessageStatus): MessageStatusResponse {
    return status.toLowerCase() as MessageStatusResponse;
  }

  private toAttachmentKindResponse(mimeType: string): AttachmentKindResponse {
    if (mimeType.startsWith('image/')) {
      return 'image';
    }

    if (mimeType === 'application/pdf') {
      return 'pdf';
    }

    return 'other';
  }

  private deriveAutoTitle(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    return normalized ? normalized.slice(0, 30) : DEFAULT_TITLE;
  }
}
