import {
  BadRequestException,
  BadGatewayException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageRole, MessageStatus, Prisma } from '../generated/prisma/client';
import { createSafeErrorResponse } from '../common/errors/safe-error-response';
import { PersistedAttachment } from '../attachments/attachments.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { AttachmentKindResponse, AttachmentResponse } from '../attachments/attachments.types';
import { PrismaService } from '../prisma/prisma.service';
import { SendMessageDto } from './dto/send-message.dto';
import {
  SendMessageResponse,
  SendMessageStreamEvent,
  StreamUsageResponse,
} from './ai-proxy.types';
import {
  MessageResponse,
  MessageRoleResponse,
  MessageStatusResponse,
} from '../messages/message.types';
import { SessionResponse } from '../sessions/session.types';

const DEFAULT_TITLE = 'New Chat';

const MODEL_ALIAS_MAP: Record<string, string> = {
  'DeepSeekV3.2': 'deepseek-chat',
  'DeepSeekV3': 'deepseek-chat',
  'DeepSeek-R1': 'deepseek-reasoner',
};

const DEFAULT_MODEL = 'deepseek-chat';
const DEFAULT_DOCUMENT_MODEL = 'qwen-doc-turbo';
const DEFAULT_MAX_DOCUMENT_ATTACHMENTS = 1;
const REQUEST_TIMEOUT_MS = 120_000;

type PersistedMessage = {
  id: string;
  chatSessionId: string;
  parentId: string | null;
  role: MessageRole;
  content: string;
  reasoningContent: string;
  status: MessageStatus;
  attachments?: PersistedMessageAttachment[];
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

type ActivePathMessage = {
  id: string;
  parentId: string | null;
  role: MessageRole;
  content: string;
  reasoningContent: string;
};

type PreparedTextPart = { type: 'text'; text: string };
type PreparedImagePart = {
  type: 'image_url';
  image_url: { url: string };
};
type PreparedContentPart = PreparedTextPart | PreparedImagePart;

type PreparedMessage = {
  role: MessageRoleResponse;
  content: string | PreparedContentPart[];
  reasoning_content?: string;
};

type UpstreamChoice = {
  message?: {
    content?: string | null;
    reasoning_content?: string | null;
  };
};

type UpstreamUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

type UpstreamChatResponse = {
  choices?: UpstreamChoice[];
  usage?: UpstreamUsage;
};

type UpstreamStreamChoice = {
  delta?: {
    content?: string | null;
    reasoning_content?: string | null;
  };
};

type UpstreamStreamChunk = {
  choices?: UpstreamStreamChoice[];
  usage?: UpstreamUsage;
  error?: {
    message?: string;
    type?: string;
    code?: string | number;
  };
};

type PreparedSend = {
  content: string;
  userMessage: PersistedMessage;
  assistantMessage: PersistedMessage;
  session: PersistedSession;
  pathMessages: ActivePathMessage[];
};

type SendStreamHandlers = {
  signal: AbortSignal;
  emit: (event: SendMessageStreamEvent) => void;
};

@Injectable()
export class AiProxyService {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly configuredModel: string;
  private readonly configuredImageModel: string | null;
  private readonly configuredDocumentModel: string | null;
  private readonly documentsEnabled: boolean;
  private readonly maxDocumentAttachments: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly attachmentsService: AttachmentsService,
    configService: ConfigService,
  ) {
    this.apiUrl = this.resolveApiUrl(configService.get<string>('AI_API_URL'));
    this.apiKey = configService.get<string>('AI_API_KEY') ?? '';
    this.configuredModel = configService.get<string>('AI_MODEL') ?? DEFAULT_MODEL;
    this.configuredImageModel = this.normalizeOptionalConfig(
      configService.get<string>('AI_IMAGE_MODEL'),
    );
    this.configuredDocumentModel =
      this.normalizeOptionalConfig(configService.get<string>('AI_DOCUMENT_MODEL')) ??
      DEFAULT_DOCUMENT_MODEL;
    this.documentsEnabled = this.resolveBooleanConfig(
      configService.get<string>('AI_DOCUMENTS_ENABLED'),
      this.isDashScopeUrl(this.apiUrl),
    );
    this.maxDocumentAttachments = this.resolvePositiveIntegerConfig(
      configService.get<string>('AI_MAX_DOCUMENT_ATTACHMENTS'),
      DEFAULT_MAX_DOCUMENT_ATTACHMENTS,
    );
  }

  async send(
    userId: string,
    sessionId: string,
    dto: SendMessageDto,
  ): Promise<SendMessageResponse> {
    const content = dto.content ?? '';
    const attachmentIds = Array.from(new Set(dto.attachmentIds ?? []));
    const hasAttachments = attachmentIds.length > 0;
    if (!content.trim() && !hasAttachments) {
      throw new BadRequestException('Message content is required');
    }

    const preparedSend = await this.prepareSend(userId, sessionId, content, attachmentIds);

    let result: { content: string; reasoningContent: string };
    try {
      const { model, messages } = await this.prepareRequest(userId, preparedSend.pathMessages);
      result = await this.callUpstream(model, messages, dto);
    } catch (error) {
      const message = this.publicErrorMessage(error);
      const failed = await this.prisma.$transaction(async (tx) => {
        const stored = await tx.message.update({
          where: { id: preparedSend.assistantMessage.id },
          data: {
            content: `Request failed: ${message}`,
            status: MessageStatus.ERROR,
          },
          select: this.messageSelect,
        });

        const preview = this.createPreview(content, stored.content);
        const session = await tx.chatSession.update({
          where: { id: preparedSend.session.id },
          data: this.createSessionListData(preparedSend.session, preview),
          select: this.sessionSelect,
        });

        return { stored, session };
      });

      return {
        userMessage: this.toMessageResponse(preparedSend.userMessage),
        assistantMessage: this.toMessageResponse(failed.stored),
        session: this.toSessionResponse(failed.session),
      };
    }

    const finalized = await this.prisma.$transaction(async (tx) => {
      const finalAssistant = await tx.message.update({
        where: { id: preparedSend.assistantMessage.id },
        data: {
          content: result.content,
          reasoningContent: result.reasoningContent,
          status: MessageStatus.IDLE,
        },
        select: this.messageSelect,
      });

      const preview = this.createPreview(content, result.content);
      const session = await tx.chatSession.update({
        where: { id: preparedSend.session.id },
        data: this.createSessionListData(preparedSend.session, preview),
        select: this.sessionSelect,
      });

      return { finalAssistant, session };
    });

    return {
      userMessage: this.toMessageResponse(preparedSend.userMessage),
      assistantMessage: this.toMessageResponse(finalized.finalAssistant),
      session: this.toSessionResponse(finalized.session),
    };
  }

  async sendStream(
    userId: string,
    sessionId: string,
    dto: SendMessageDto,
    handlers: SendStreamHandlers,
  ): Promise<void> {
    const content = dto.content ?? '';
    const attachmentIds = Array.from(new Set(dto.attachmentIds ?? []));
    const hasAttachments = attachmentIds.length > 0;
    if (!content.trim() && !hasAttachments) {
      throw new BadRequestException('Message content is required');
    }

    const preparedSend = await this.prepareSend(userId, sessionId, content, attachmentIds);
    const baseResponse = {
      userMessage: this.toMessageResponse(preparedSend.userMessage),
      assistantMessage: this.toMessageResponse(preparedSend.assistantMessage),
      session: this.toSessionResponse(preparedSend.session),
    };

    handlers.emit({
      event: 'message',
      data: {
        type: 'created',
        ...baseResponse,
      },
    });

    let accumulatedContent = '';
    let accumulatedReasoningContent = '';
    let usage = this.toUsageResponse();

    try {
      const { model, messages } = await this.prepareRequest(userId, preparedSend.pathMessages);
      const result = await this.callUpstreamStream(model, messages, dto, {
        signal: handlers.signal,
        assistantMessageId: preparedSend.assistantMessage.id,
        onContent: (delta) => {
          accumulatedContent += delta;
          handlers.emit({
            event: 'message',
            data: {
              type: 'delta',
              assistantMessageId: preparedSend.assistantMessage.id,
              delta,
            },
          });
        },
        onReasoning: (delta) => {
          accumulatedReasoningContent += delta;
          handlers.emit({
            event: 'reasoning',
            data: {
              assistantMessageId: preparedSend.assistantMessage.id,
              delta,
            },
          });
        },
        onUsage: (nextUsage) => {
          usage = nextUsage;
          handlers.emit({ event: 'usage', data: nextUsage });
        },
      });

      accumulatedContent = result.content;
      accumulatedReasoningContent = result.reasoningContent;
      usage = result.usage;
    } catch (error) {
      if (handlers.signal.aborted || this.isAbortError(error)) {
        await this.markAssistantStopped(
          preparedSend,
          accumulatedContent,
          accumulatedReasoningContent,
        );
        return;
      }

      const message = this.publicErrorMessage(error);
      await this.markAssistantError(
        preparedSend,
        message,
        accumulatedReasoningContent,
      );
      handlers.emit({
        event: 'error',
        data: this.createStreamErrorData(error, preparedSend.assistantMessage.id),
      });
      return;
    }

    const finalized = await this.finalizeAssistant(
      preparedSend,
      accumulatedContent,
      accumulatedReasoningContent,
    );

    handlers.emit({
      event: 'done',
      data: {
        userMessage: this.toMessageResponse(preparedSend.userMessage),
        assistantMessage: this.toMessageResponse(finalized.finalAssistant),
        session: this.toSessionResponse(finalized.session),
        usage,
      },
    });
  }

  async regenerateStream(
    userId: string,
    sessionId: string,
    dto: SendMessageDto,
    handlers: SendStreamHandlers,
  ): Promise<void> {
    const preparedSend = await this.prepareRegenerate(userId, sessionId);
    const baseResponse = {
      userMessage: this.toMessageResponse(preparedSend.userMessage),
      assistantMessage: this.toMessageResponse(preparedSend.assistantMessage),
      session: this.toSessionResponse(preparedSend.session),
    };

    handlers.emit({
      event: 'message',
      data: {
        type: 'created',
        ...baseResponse,
      },
    });

    let accumulatedContent = '';
    let accumulatedReasoningContent = '';
    let usage = this.toUsageResponse();

    try {
      const { model, messages } = await this.prepareRequest(userId, preparedSend.pathMessages);
      const result = await this.callUpstreamStream(model, messages, dto, {
        signal: handlers.signal,
        assistantMessageId: preparedSend.assistantMessage.id,
        onContent: (delta) => {
          accumulatedContent += delta;
          handlers.emit({
            event: 'message',
            data: {
              type: 'delta',
              assistantMessageId: preparedSend.assistantMessage.id,
              delta,
            },
          });
        },
        onReasoning: (delta) => {
          accumulatedReasoningContent += delta;
          handlers.emit({
            event: 'reasoning',
            data: {
              assistantMessageId: preparedSend.assistantMessage.id,
              delta,
            },
          });
        },
        onUsage: (nextUsage) => {
          usage = nextUsage;
          handlers.emit({ event: 'usage', data: nextUsage });
        },
      });

      accumulatedContent = result.content;
      accumulatedReasoningContent = result.reasoningContent;
      usage = result.usage;
    } catch (error) {
      if (handlers.signal.aborted || this.isAbortError(error)) {
        await this.markAssistantStopped(
          preparedSend,
          accumulatedContent,
          accumulatedReasoningContent,
        );
        return;
      }

      const message = this.publicErrorMessage(error);
      await this.markAssistantError(
        preparedSend,
        message,
        accumulatedReasoningContent,
      );
      handlers.emit({
        event: 'error',
        data: this.createStreamErrorData(error, preparedSend.assistantMessage.id),
      });
      return;
    }

    const finalized = await this.finalizeAssistant(
      preparedSend,
      accumulatedContent,
      accumulatedReasoningContent,
    );

    handlers.emit({
      event: 'done',
      data: {
        userMessage: this.toMessageResponse(preparedSend.userMessage),
        assistantMessage: this.toMessageResponse(finalized.finalAssistant),
        session: this.toSessionResponse(finalized.session),
        usage,
      },
    });
  }

  private async prepareSend(
    userId: string,
    sessionId: string,
    content: string,
    attachmentIds: string[],
  ): Promise<PreparedSend> {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOwnedSessionOrThrow(userId, sessionId, tx);

      const userMessage = await this.createUserMessage(tx, {
        userId,
        sessionId: session.id,
        parentId: session.activeMessageId,
        content,
        attachmentIds,
      });

      const pathMessages = await this.loadActivePath(tx, userId, session.id, userMessage.id);

      const assistantMessage = await this.createAssistantPlaceholder(tx, {
        userId,
        sessionId: session.id,
        parentId: userMessage.id,
      });

      const updatedSession = await tx.chatSession.update({
        where: { id: session.id },
        data: { activeMessageId: assistantMessage.id },
        select: this.sessionSelect,
      });

      return {
        content,
        userMessage,
        assistantMessage,
        session: updatedSession,
        pathMessages,
      };
    });
  }

  private async prepareRegenerate(
    userId: string,
    sessionId: string,
  ): Promise<PreparedSend> {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOwnedSessionOrThrow(userId, sessionId, tx);
      const messages = await tx.message.findMany({
        where: { userId, chatSessionId: session.id },
        orderBy: [{ createdAt: 'asc' }, { updatedAt: 'asc' }, { id: 'asc' }],
        select: this.messageSelect,
      });
      const activePath = this.buildPersistedActivePath(messages, session.activeMessageId);
      const currentAssistant = activePath[activePath.length - 1];
      const userMessage = activePath[activePath.length - 2];

      if (
        currentAssistant?.role !== MessageRole.ASSISTANT ||
        userMessage?.role !== MessageRole.USER
      ) {
        throw new BadRequestException('Active assistant reply is required for regeneration');
      }

      const assistantMessage = await this.createAssistantPlaceholder(tx, {
        userId,
        sessionId: session.id,
        parentId: userMessage.id,
      });

      const updatedSession = await tx.chatSession.update({
        where: { id: session.id },
        data: { activeMessageId: assistantMessage.id },
        select: this.sessionSelect,
      });

      return {
        content: userMessage.content,
        userMessage,
        assistantMessage,
        session: updatedSession,
        pathMessages: activePath.slice(0, -1).map((message) => ({
          id: message.id,
          parentId: message.parentId,
          role: message.role,
          content: message.content,
          reasoningContent: message.reasoningContent,
        })),
      };
    });
  }

  private async createUserMessage(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      sessionId: string;
      parentId: string | null;
      content: string;
      attachmentIds: string[];
    },
  ): Promise<PersistedMessage> {
    if (input.parentId) {
      const parent = await tx.message.findFirst({
        where: {
          id: input.parentId,
          userId: input.userId,
          chatSessionId: input.sessionId,
        },
        select: { id: true },
      });

      if (!parent) {
        throw new NotFoundException('Parent message not found');
      }
    }

    const attachmentIds = Array.from(new Set(input.attachmentIds));
    await this.assertOwnedAttachmentIds(tx, input.userId, attachmentIds);

    const message = await tx.message.create({
      data: {
        userId: input.userId,
        chatSessionId: input.sessionId,
        parentId: input.parentId,
        role: MessageRole.USER,
        content: input.content,
        reasoningContent: '',
        status: MessageStatus.IDLE,
      },
      select: this.messageSelect,
    });

    if (attachmentIds.length > 0) {
      await tx.messageAttachment.createMany({
        data: attachmentIds.map((attachmentId, index) => ({
          messageId: message.id,
          attachmentId,
          sortOrder: index,
        })),
      });

      return tx.message.findUniqueOrThrow({
        where: { id: message.id },
        select: this.messageSelect,
      });
    }

    return message;
  }

  private async createAssistantPlaceholder(
    tx: Prisma.TransactionClient,
    input: { userId: string; sessionId: string; parentId: string },
  ): Promise<PersistedMessage> {
    return tx.message.create({
      data: {
        userId: input.userId,
        chatSessionId: input.sessionId,
        parentId: input.parentId,
        role: MessageRole.ASSISTANT,
        content: '',
        reasoningContent: '',
        status: MessageStatus.STREAMING,
      },
      select: this.messageSelect,
    });
  }

  private async loadActivePath(
    tx: Prisma.TransactionClient,
    userId: string,
    sessionId: string,
    leafMessageId: string,
  ): Promise<ActivePathMessage[]> {
    const messages = await tx.message.findMany({
      where: { userId, chatSessionId: sessionId },
      orderBy: [{ createdAt: 'asc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        parentId: true,
        role: true,
        content: true,
        reasoningContent: true,
      },
    });

    const messageMap = new Map(messages.map((message) => [message.id, message]));
    const path: ActivePathMessage[] = [];
    const visited = new Set<string>();
    let currentId: string | null = leafMessageId;

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const message = messageMap.get(currentId);
      if (!message) {
        break;
      }
      path.push(message);
      currentId = message.parentId;
    }

    return path.reverse();
  }

  private buildPersistedActivePath(
    messages: PersistedMessage[],
    activeMessageId: string | null,
  ): PersistedMessage[] {
    if (!activeMessageId) {
      return [];
    }

    const messageMap = new Map(messages.map((message) => [message.id, message]));
    const path: PersistedMessage[] = [];
    const visited = new Set<string>();
    let currentId: string | null = activeMessageId;

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const message = messageMap.get(currentId);
      if (!message) {
        break;
      }
      path.push(message);
      currentId = message.parentId;
    }

    return path.reverse();
  }

  private async prepareRequest(
    userId: string,
    pathMessages: ActivePathMessage[],
  ): Promise<{ model: string; messages: PreparedMessage[] }> {
    const resolvedModel = this.resolveModel(this.configuredModel);
    const imageModel = this.resolveModel(this.configuredImageModel ?? this.configuredModel);
    const documentModel = this.configuredDocumentModel
      ? this.resolveModel(this.configuredDocumentModel)
      : null;

    const messageIds = pathMessages.map((message) => message.id);
    const attachmentsByMessageId = await this.loadAttachmentsForMessages(userId, messageIds);

    const preparedMessages: PreparedMessage[] = [];
    const documentAttachments: PersistedAttachment[] = [];
    let imageCount = 0;

    for (const message of pathMessages) {
      const messageAttachments = attachmentsByMessageId.get(message.id) ?? [];

      for (const attachment of messageAttachments) {
        if (attachment.mimeType.startsWith('image/')) {
          imageCount += 1;
          continue;
        }

        if (attachment.mimeType === 'application/pdf') {
          documentAttachments.push(attachment);
          continue;
        }

        throw new BadRequestException(
          `Unsupported attachment type for AI requests: ${attachment.mimeType}`,
        );
      }
    }

    if (documentAttachments.length > 0 && imageCount > 0) {
      throw new BadRequestException(
        'Image and PDF attachments cannot be sent in the same AI request.',
      );
    }

    if (documentAttachments.length > this.maxDocumentAttachments) {
      throw new BadRequestException(
        `This AI provider supports at most ${this.maxDocumentAttachments} PDF attachment${this.maxDocumentAttachments === 1 ? '' : 's'} per request.`,
      );
    }

    if (documentAttachments.length > 0) {
      if (!this.documentsEnabled || !documentModel) {
        throw new BadRequestException(
          'This AI provider is not configured to support PDF attachments.',
        );
      }

      const fileIdsByAttachmentId = new Map<string, string>();
      for (const attachment of documentAttachments) {
        fileIdsByAttachmentId.set(attachment.id, await this.uploadDocument(attachment));
      }

      for (const message of pathMessages) {
        const messageAttachments = attachmentsByMessageId.get(message.id) ?? [];
        const messageDocuments = messageAttachments.filter(
          (attachment) => attachment.mimeType === 'application/pdf',
        );

        for (const attachment of messageDocuments) {
          const fileId = fileIdsByAttachmentId.get(attachment.id);
          if (!fileId) {
            throw new BadGatewayException('Uploaded document file id is unavailable.');
          }
          preparedMessages.push({
            role: 'system',
            content: `fileid://${fileId}`,
          });
        }

        if (message.content.trim()) {
          preparedMessages.push(this.withReasoning(message, message.content));
        } else if (messageDocuments.length > 0 && message.role === MessageRole.USER) {
          preparedMessages.push(
            this.withReasoning(message, 'Please use the attached document to answer.'),
          );
        }
      }

      return { model: documentModel, messages: preparedMessages };
    }

    for (const message of pathMessages) {
      const messageAttachments = attachmentsByMessageId.get(message.id) ?? [];
      const messageImages = messageAttachments.filter((attachment) =>
        attachment.mimeType.startsWith('image/'),
      );

      if (messageImages.length > 0) {
        preparedMessages.push(
          this.withReasoning(message, [
            { type: 'text', text: message.content || 'Please use the attached images to answer.' },
            ...(await Promise.all(
              messageImages.map((attachment) => this.buildImagePart(attachment)),
            )),
          ]),
        );
        continue;
      }

      preparedMessages.push(this.withReasoning(message, message.content));
    }

    return { model: imageCount > 0 ? imageModel : resolvedModel, messages: preparedMessages };
  }

  private async loadAttachmentsForMessages(
    userId: string,
    messageIds: string[],
  ): Promise<Map<string, PersistedAttachment[]>> {
    if (messageIds.length === 0) {
      return new Map();
    }

    const links = await this.prisma.messageAttachment.findMany({
      where: { messageId: { in: messageIds } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { messageId: true, attachmentId: true },
    });

    if (links.length === 0) {
      return new Map();
    }

    const attachments = await this.prisma.attachment.findMany({
      where: {
        id: { in: links.map((link) => link.attachmentId) },
        userId,
      },
      select: {
        id: true,
        userId: true,
        storageKey: true,
        originalName: true,
        mimeType: true,
        byteSize: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const attachmentById = new Map(attachments.map((attachment) => [attachment.id, attachment]));
    if (attachmentById.size !== new Set(links.map((link) => link.attachmentId)).size) {
      throw new BadGatewayException('Message attachment metadata is invalid.');
    }

    const result = new Map<string, PersistedAttachment[]>();

    for (const link of links) {
      const attachment = attachmentById.get(link.attachmentId);
      if (!attachment) {
        continue;
      }
      const list = result.get(link.messageId) ?? [];
      list.push(attachment);
      result.set(link.messageId, list);
    }

    return result;
  }

  private async assertOwnedAttachmentIds(
    tx: Prisma.TransactionClient,
    userId: string,
    attachmentIds: string[],
  ) {
    if (attachmentIds.length === 0) {
      return;
    }

    const attachments = await tx.attachment.findMany({
      where: {
        id: { in: attachmentIds },
        userId,
      },
      select: { id: true },
    });

    if (attachments.length !== attachmentIds.length) {
      throw new NotFoundException('Attachment not found');
    }
  }

  private async buildImagePart(attachment: PersistedAttachment): Promise<PreparedImagePart> {
    const buffer = await this.attachmentsService.readAttachmentBuffer(attachment);
    const base64 = buffer.toString('base64');
    return {
      type: 'image_url',
      image_url: { url: `data:${attachment.mimeType};base64,${base64}` },
    };
  }

  private async uploadDocument(attachment: PersistedAttachment): Promise<string> {
    const buffer = await this.attachmentsService.readAttachmentBuffer(attachment);
    const blob = new Blob([new Uint8Array(buffer)], { type: attachment.mimeType });
    const formData = new FormData();
    formData.append('purpose', 'file-extract');
    formData.append('file', blob, attachment.originalName);

    const response = await this.fetchUpstream(`${this.filesApiUrl()}`, {
      method: 'POST',
      headers: this.bearerHeaders(),
      body: formData,
    });

    if (!response.ok) {
      throw this.toUpstreamError(response, await response.text());
    }

    const payload = (await response.json()) as { id?: string };
    if (!payload.id) {
      throw new BadGatewayException('Document upload succeeded but no file id was returned.');
    }

    return payload.id;
  }

  private async callUpstream(
    model: string,
    messages: PreparedMessage[],
    dto: SendMessageDto,
  ): Promise<{ content: string; reasoningContent: string }> {
    const body = this.createUpstreamRequestBody(model, messages, false, dto);

    const response = await this.fetchUpstream(this.chatCompletionsUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.bearerHeaders() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw this.toUpstreamError(response, await response.text());
    }

    const payload = (await response.json()) as UpstreamChatResponse;
    const choice = payload.choices?.[0];
    const content = (choice?.message?.content ?? '').trim();
    const reasoningContent = (choice?.message?.reasoning_content ?? '').trim();

    if (!content && !reasoningContent) {
      throw new BadGatewayException('AI response content is empty');
    }

    return { content, reasoningContent };
  }

  private async callUpstreamStream(
    model: string,
    messages: PreparedMessage[],
    dto: SendMessageDto,
    handlers: {
      signal: AbortSignal;
      assistantMessageId: string;
      onContent: (delta: string) => void;
      onReasoning: (delta: string) => void;
      onUsage: (usage: StreamUsageResponse) => void;
    },
  ): Promise<{
    content: string;
    reasoningContent: string;
    usage: StreamUsageResponse;
  }> {
    const upstreamAbortController = new AbortController();
    let streamTimedOut = false;
    const timeoutId = globalThis.setTimeout(() => {
      streamTimedOut = true;
      upstreamAbortController.abort(new BadGatewayException('AI stream timed out'));
    }, REQUEST_TIMEOUT_MS);

    const handleClientAbort = () => {
      upstreamAbortController.abort(new DOMException('The operation was aborted.', 'AbortError'));
    };

    handlers.signal.addEventListener('abort', handleClientAbort, { once: true });
    if (handlers.signal.aborted) {
      handleClientAbort();
    }

    try {
      let response: Response;
      try {
        response = await fetch(this.chatCompletionsUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this.bearerHeaders() },
          body: JSON.stringify(this.createUpstreamRequestBody(model, messages, true, dto)),
          signal: upstreamAbortController.signal,
        });
      } catch (error) {
        if (upstreamAbortController.signal.aborted) {
          const reason = upstreamAbortController.signal.reason;
          if (reason instanceof Error) {
            throw reason;
          }
        }

        throw error;
      }

      if (!response.ok) {
        throw this.toUpstreamError(response, await response.text());
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new BadGatewayException('Streaming response body is unavailable');
      }

      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
      let reasoningContent = '';
      let usage = this.toUsageResponse();

      const handlePayload = (payload: string) => {
        if (!payload || payload === '[DONE]') {
          return payload === '[DONE]';
        }

        const data = this.parseUpstreamStreamChunk(payload);
        if (data.error) {
          throw new BadGatewayException(
            `AI stream error: ${this.redactSensitiveText(
              String(data.error.message ?? data.error.type ?? data.error.code ?? 'unknown error'),
            )}`,
          );
        }

        if (data.usage) {
          usage = this.toUsageResponse(data.usage);
          handlers.onUsage(usage);
        }

        const delta = data.choices?.[0]?.delta?.content ?? '';
        const reasoningDelta = data.choices?.[0]?.delta?.reasoning_content ?? '';

        if (reasoningDelta) {
          reasoningContent += reasoningDelta;
          handlers.onReasoning(reasoningDelta);
        }

        if (delta) {
          content += delta;
          handlers.onContent(delta);
        }

        return false;
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.replace(/\r\n/g, '\n').split('\n\n');
        buffer = events.pop() ?? '';

        for (const event of events) {
          const payload = this.parseStreamEvent(event);
          if (handlePayload(payload)) {
            return {
              content: content.trim(),
              reasoningContent: reasoningContent.trim(),
              usage,
            };
          }
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        const payload = this.parseStreamEvent(buffer);
        if (handlePayload(payload)) {
          return {
            content: content.trim(),
            reasoningContent: reasoningContent.trim(),
            usage,
          };
        }
      }

      const trimmedContent = content.trim();
      const trimmedReasoningContent = reasoningContent.trim();
      if (!trimmedContent && !trimmedReasoningContent) {
        throw new BadGatewayException('AI response content is empty');
      }

      return {
        content: trimmedContent,
        reasoningContent: trimmedReasoningContent,
        usage,
      };
    } catch (error) {
      if (streamTimedOut) {
        throw new BadGatewayException('AI stream timed out');
      }

      if (upstreamAbortController.signal.aborted && this.isAbortError(error)) {
        throw error;
      }

      throw error;
    } finally {
      globalThis.clearTimeout(timeoutId);
      handlers.signal.removeEventListener('abort', handleClientAbort);
    }
  }

  private createUpstreamRequestBody(
    model: string,
    messages: PreparedMessage[],
    stream: boolean,
    dto: SendMessageDto,
  ) {
    const enableThinking = dto.responseMode === 'thinking';
    return {
      model,
      messages,
      stream,
      enable_thinking: enableThinking,
      ...(enableThinking ? { preserve_thinking: true } : {}),
      ...(dto.webSearchMode === 'auto' && !this.isDocumentModel(model)
        ? { enable_search: true }
        : {}),
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };
  }

  private parseStreamEvent(rawEvent: string): string {
    return rawEvent
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
  }

  private parseUpstreamStreamChunk(payload: string): UpstreamStreamChunk {
    try {
      return JSON.parse(payload) as UpstreamStreamChunk;
    } catch {
      throw new BadGatewayException('AI stream returned invalid JSON from upstream.');
    }
  }

  private toUsageResponse(usage?: UpstreamUsage): StreamUsageResponse {
    return {
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      totalTokens: usage?.total_tokens ?? null,
    };
  }

  private async finalizeAssistant(
    preparedSend: PreparedSend,
    content: string,
    reasoningContent: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const finalAssistant = await tx.message.update({
        where: { id: preparedSend.assistantMessage.id },
        data: {
          content: content.trim(),
          reasoningContent: reasoningContent.trim(),
          status: MessageStatus.IDLE,
        },
        select: this.messageSelect,
      });

      const preview = this.createPreview(preparedSend.content, content);
      const session = await tx.chatSession.update({
        where: { id: preparedSend.session.id },
        data: this.createSessionListData(preparedSend.session, preview),
        select: this.sessionSelect,
      });

      return { finalAssistant, session };
    });
  }

  private async markAssistantError(
    preparedSend: PreparedSend,
    message: string,
    reasoningContent: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.message.update({
        where: { id: preparedSend.assistantMessage.id },
        data: {
          content: `Request failed: ${message}`,
          reasoningContent: reasoningContent.trim(),
          status: MessageStatus.ERROR,
        },
        select: this.messageSelect,
      });

      const preview = this.createPreview(preparedSend.content, `Request failed: ${message}`);
      await tx.chatSession.update({
        where: { id: preparedSend.session.id },
        data: this.createSessionListData(preparedSend.session, preview),
        select: this.sessionSelect,
      });
    });
  }

  private async markAssistantStopped(
    preparedSend: PreparedSend,
    content: string,
    reasoningContent: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.message.update({
        where: { id: preparedSend.assistantMessage.id },
        data: {
          content: content.trim() || 'Generation stopped',
          reasoningContent: reasoningContent.trim(),
          status: MessageStatus.STOPPED,
        },
        select: this.messageSelect,
      });

      const preview = this.createPreview(preparedSend.content, content);
      await tx.chatSession.update({
        where: { id: preparedSend.session.id },
        data: this.createSessionListData(preparedSend.session, preview),
        select: this.sessionSelect,
      });
    });
  }

  private async fetchUpstream(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      throw new BadGatewayException(
        `Failed to reach upstream AI service: ${
          this.redactSensitiveText(error instanceof Error ? error.message : 'unknown error')
        }`,
      );
    }
  }

  private isAbortError(error: unknown) {
    return error instanceof DOMException && error.name === 'AbortError';
  }

  private toUpstreamError(response: Response, bodyText: string): Error {
    const upstreamMessage = this.extractUpstreamErrorMessage(bodyText);
    if (response.status >= 400 && response.status < 500) {
      return new BadGatewayException(
        `AI request failed (${response.status}): ${upstreamMessage}`,
      );
    }
    return new InternalServerErrorException(
      `AI request failed (${response.status}): ${upstreamMessage}`,
    );
  }

  private extractUpstreamErrorMessage(bodyText: string): string {
    const fallback = 'upstream provider rejected the request';
    if (!bodyText.trim()) {
      return fallback;
    }

    try {
      const parsed = JSON.parse(bodyText) as {
        error?: { message?: unknown; type?: unknown; code?: unknown };
        message?: unknown;
      };
      const message =
        parsed.error?.message ?? parsed.message ?? parsed.error?.type ?? parsed.error?.code;
      if (typeof message === 'string' || typeof message === 'number') {
        return this.redactSensitiveText(String(message));
      }
    } catch {
      return this.redactSensitiveText(bodyText).slice(0, 500) || fallback;
    }

    return fallback;
  }


  private createStreamErrorData(error: unknown, assistantMessageId?: string) {
    const response = createSafeErrorResponse(error);
    return {
      ...(assistantMessageId ? { assistantMessageId } : {}),
      ...response,
      message: this.redactSensitiveText(response.error.message),
    };
  }
  private publicErrorMessage(error: unknown): string {
    if (error instanceof HttpException || error instanceof Error) {
      return this.redactSensitiveText(error.message);
    }

    return 'Unknown upstream error';
  }

  private redactSensitiveText(value: string): string {
    let redacted = value;
    if (this.apiKey) {
      redacted = redacted.split(this.apiKey).join('[redacted]');
    }

    return redacted
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/((?:access|refresh)?token\s*[:=]\s*)['\"]?[^'\"\s,}]+/gi, '$1[redacted]')
      .replace(/(password\s*[:=]\s*)['\"]?[^'\"\s,}]+/gi, '$1[redacted]')
      .replace(/(AI_API_KEY\s*[:=]\s*)['\"]?[^'\"\s,}]+/gi, '$1[redacted]')
      .replace(/(api[-_ ]?key\s*[:=]\s*)['\"]?[^'\"\s,}]+/gi, '$1[redacted]')
      .replace(/(authorization\s*[:=]\s*)['\"]?[^'\"\s,}]+/gi, '$1[redacted]');
  }

  private bearerHeaders(): Record<string, string> {
    return this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {};
  }

  private chatCompletionsUrl(): string {
    return this.apiUrl;
  }

  private filesApiUrl(): string {
    return `${this.apiUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/files`;
  }

  private resolveApiUrl(rawUrl?: string): string {
    if (!rawUrl) {
      throw new Error('AI_API_URL is required in environment configuration');
    }

    const normalized = rawUrl.replace(/\/+$/, '');
    return normalized.endsWith('/chat/completions')
      ? normalized
      : `${normalized}/chat/completions`;
  }

  private normalizeOptionalConfig(value?: string): string | null {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private resolveBooleanConfig(value: string | undefined, fallback: boolean): boolean {
    const normalized = value?.trim().toLowerCase();
    if (!normalized) {
      return fallback;
    }

    return ['1', 'true', 'yes', 'on'].includes(normalized);
  }

  private resolvePositiveIntegerConfig(value: string | undefined, fallback: number): number {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private isDashScopeUrl(url: string): boolean {
    try {
      return new URL(url).hostname.endsWith('dashscope.aliyuncs.com');
    } catch {
      return false;
    }
  }

  private resolveModel(model?: string): string {
    if (!model) {
      return DEFAULT_MODEL;
    }
    return MODEL_ALIAS_MAP[model] ?? model;
  }

  private isDocumentModel(model: string): boolean {
    return this.configuredDocumentModel !== null && model === this.resolveModel(this.configuredDocumentModel);
  }

  private withReasoning(
    message: ActivePathMessage,
    content: string | PreparedContentPart[],
  ): PreparedMessage {
    const reasoningContent =
      message.role === MessageRole.ASSISTANT ? message.reasoningContent?.trim() : '';
    return {
      role: message.role.toLowerCase() as MessageRoleResponse,
      content,
      ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
    };
  }

  private findOwnedSessionOrThrow(
    userId: string,
    sessionId: string,
    client: Prisma.TransactionClient | PrismaService,
  ) {
    return client.chatSession
      .findFirst({
        where: { id: sessionId, userId, deletedAt: null },
        select: this.sessionSelect,
      })
      .then((session) => {
        if (!session) {
          throw new NotFoundException('Session not found');
        }
        return session;
      });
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
      role: message.role.toLowerCase() as MessageRoleResponse,
      content: message.content,
      reasoningContent: message.reasoningContent,
      status: message.status.toLowerCase() as MessageStatusResponse,
      attachments: (message.attachments ?? []).map((link) => this.toAttachmentResponse(link.attachment)),
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
    };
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

  private toAttachmentKindResponse(mimeType: string): AttachmentKindResponse {
    if (mimeType.startsWith('image/')) {
      return 'image';
    }

    if (mimeType === 'application/pdf') {
      return 'pdf';
    }

    return 'other';
  }

  private createPreview(primary: string, fallback = ''): string {
    const source = primary.trim() || fallback.trim();
    return source.replace(/\s+/g, ' ').trim().slice(0, 500);
  }

  private createSessionListData(session: PersistedSession, preview: string) {
    const customTitle = session.customTitle?.trim() || null;
    const storedTitle = session.title?.trim() || '';
    const shouldKeepStoredTitle = storedTitle && storedTitle !== DEFAULT_TITLE;
    const title = customTitle || (shouldKeepStoredTitle ? storedTitle : this.deriveAutoTitle(preview));

    return {
      title,
      preview,
    };
  }

  private deriveAutoTitle(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    return normalized ? normalized.slice(0, 30) : DEFAULT_TITLE;
  }
}
