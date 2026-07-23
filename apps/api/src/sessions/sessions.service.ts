import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpdateActiveMessageDto } from './dto/update-active-message.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { SessionResponse } from './session.types';

const DEFAULT_TITLE = 'New Chat';

type PersistedSession = {
  id: string;
  title: string | null;
  customTitle: string | null;
  preview: string | null;
  activeMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class SessionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<SessionResponse[]> {
    const sessions = await this.prisma.chatSession.findMany({
      where: {
        userId,
        deletedAt: null,
      },
      orderBy: {
        updatedAt: 'desc',
      },
      select: this.sessionSelect,
    });

    return sessions.map((session) => this.toResponse(session));
  }

  async create(
    userId: string,
    _dto: CreateSessionDto = {},
  ): Promise<SessionResponse> {
    const session = await this.prisma.chatSession.create({
      data: {
        userId,
        title: DEFAULT_TITLE,
        customTitle: null,
        preview: '',
        activeMessageId: null,
      },
      select: this.sessionSelect,
    });

    return this.toResponse(session);
  }

  async get(userId: string, id: string): Promise<SessionResponse> {
    const session = await this.findOwnedSessionOrThrow(userId, id);
    return this.toResponse(session);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateSessionDto = {},
  ): Promise<SessionResponse> {
    const currentSession = await this.findOwnedSessionOrThrow(userId, id);
    const nextPreview = Object.prototype.hasOwnProperty.call(dto, 'preview')
      ? this.normalizeText(dto.preview, 500) ?? ''
      : currentSession.preview ?? '';
    const hasCustomTitle = Object.prototype.hasOwnProperty.call(dto, 'customTitle');
    const hasTitle = Object.prototype.hasOwnProperty.call(dto, 'title');
    const nextCustomTitle = hasCustomTitle
      ? this.normalizeText(dto.customTitle, 200)
      : hasTitle
        ? this.normalizeText(dto.title, 200)
        : currentSession.customTitle;
    const explicitTitle = hasTitle && !hasCustomTitle
      ? this.normalizeText(dto.title, 200)
      : null;
    const nextTitle = this.resolveTitle(nextCustomTitle, nextPreview, explicitTitle);

    const session = await this.prisma.chatSession.update({
      where: { id: currentSession.id },
      data: {
        title: nextTitle,
        customTitle: nextCustomTitle,
        preview: nextPreview,
      },
      select: this.sessionSelect,
    });

    return this.toResponse(session);
  }

  async remove(userId: string, id: string): Promise<SessionResponse> {
    const currentSession = await this.findOwnedSessionOrThrow(userId, id);
    const session = await this.prisma.chatSession.update({
      where: { id: currentSession.id },
      data: {
        deletedAt: new Date(),
      },
      select: this.sessionSelect,
    });

    return this.toResponse(session);
  }

  async updateActiveMessage(
    userId: string,
    id: string,
    dto: UpdateActiveMessageDto = {},
  ): Promise<SessionResponse> {
    const currentSession = await this.findOwnedSessionOrThrow(userId, id);
    const hasActiveMessageId = Object.prototype.hasOwnProperty.call(
      dto,
      'activeMessageId',
    );

    if (!hasActiveMessageId) {
      return this.toResponse(currentSession);
    }

    const activeMessageId = dto.activeMessageId ?? null;

    if (activeMessageId) {
      const activeMessage = await this.prisma.message.findFirst({
        where: {
          id: activeMessageId,
          userId,
          chatSessionId: currentSession.id,
        },
        select: { id: true },
      });

      if (!activeMessage) {
        throw new NotFoundException('Active message not found');
      }
    }

    const session = await this.prisma.chatSession.update({
      where: { id: currentSession.id },
      data: { activeMessageId },
      select: this.sessionSelect,
    });

    return this.toResponse(session);
  }

  private findOwnedSessionOrThrow(userId: string, id: string) {
    return this.prisma.chatSession
      .findFirst({
        where: {
          id,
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

  private readonly sessionSelect = {
    id: true,
    title: true,
    customTitle: true,
    preview: true,
    activeMessageId: true,
    createdAt: true,
    updatedAt: true,
  } as const;

  private toResponse(session: PersistedSession): SessionResponse {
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

  private resolveTitle(
    customTitle: string | null,
    preview: string,
    explicitTitle: string | null,
  ) {
    return customTitle || explicitTitle || preview || DEFAULT_TITLE;
  }

  private normalizeText(value: string | null | undefined, maxLength: number) {
    const normalized = value?.replace(/\s+/g, ' ').trim() ?? '';
    return normalized ? normalized.slice(0, maxLength) : null;
  }

  private deriveAutoTitle(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    return normalized ? normalized.slice(0, 30) : DEFAULT_TITLE;
  }
}
