import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, promises as fsPromises } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { BindMessageAttachmentsDto } from './dto/bind-message-attachments.dto';
import { AttachmentResponse, AttachmentKindResponse } from './attachments.types';

export type UploadedAttachmentFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

export type PersistedAttachment = {
  id: string;
  userId: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  byteSize: number;
  createdAt: Date;
  updatedAt: Date;
};

const DEFAULT_UPLOAD_DIR = 'storage/uploads';
const REPOSITORY_ROOT = resolve(__dirname, '../../../..');
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const SAFE_FILENAME_PATTERN = /[^\w.\-()\[\] +]+/g;

@Injectable()
export class AttachmentsService {
  private readonly uploadRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    const configuredUploadDir =
      configService.get<string>('ATTACHMENTS_UPLOAD_DIR') ?? DEFAULT_UPLOAD_DIR;
    this.uploadRoot = this.resolveUploadRoot(configuredUploadDir);
    if (!existsSync(this.uploadRoot)) {
      mkdirSync(this.uploadRoot, { recursive: true });
    }
  }

  async upload(userId: string, file: UploadedAttachmentFile): Promise<AttachmentResponse> {
    this.assertFileAllowed(file);

    const originalName = this.normalizeFileName(file.originalname);
    const storageKey = this.generateStorageKey(file.mimetype, originalName);
    const absolutePath = this.resolveStoragePath(storageKey);
    await fsPromises.mkdir(dirname(absolutePath), { recursive: true });
    await fsPromises.writeFile(absolutePath, file.buffer);

    try {
      const attachment = await this.prisma.attachment.create({
        data: {
          userId,
          storageKey,
          originalName,
          mimeType: file.mimetype,
          byteSize: file.size,
        },
        select: this.attachmentSelect,
      });

      return this.toResponse(attachment);
    } catch (error) {
      await fsPromises.rm(absolutePath, { force: true });
      throw error;
    }
  }

  async get(userId: string, attachmentId: string): Promise<AttachmentResponse> {
    const attachment = await this.findOwnedAttachmentOrThrow(userId, attachmentId);
    return this.toResponse(attachment);
  }

  async download(userId: string, attachmentId: string) {
    const attachment = await this.findOwnedAttachmentOrThrow(userId, attachmentId);
    const absolutePath = this.resolveStoragePath(attachment.storageKey);

    if (!existsSync(absolutePath)) {
      throw new NotFoundException('Attachment file not found');
    }

    return {
      path: absolutePath,
      filename: this.normalizeFileName(attachment.originalName),
      mimeType: attachment.mimeType,
    };
  }

  async remove(userId: string, attachmentId: string): Promise<{ success: true }> {
    const attachment = await this.findOwnedAttachmentOrThrow(userId, attachmentId);
    const absolutePath = this.resolveStoragePath(attachment.storageKey);

    await this.prisma.$transaction(async (tx) => {
      await tx.messageAttachment.deleteMany({
        where: { attachmentId: attachment.id },
      });
      await tx.attachment.delete({
        where: { id: attachment.id },
      });
    });

    await fsPromises.rm(absolutePath, { force: true });
    return { success: true };
  }

  async bindToMessage(
    userId: string,
    messageId: string,
    dto: BindMessageAttachmentsDto,
  ): Promise<{ success: true; attachmentIds: string[] }> {
    const attachmentIds = Array.from(new Set(dto.attachmentIds ?? []));

    return this.prisma.$transaction(async (tx) => {
      const message = await tx.message.findFirst({
        where: {
          id: messageId,
          userId,
          chatSession: {
            deletedAt: null,
          },
        },
        select: { id: true },
      });

      if (!message) {
        throw new NotFoundException('Message not found');
      }

      const attachments = attachmentIds.length
        ? await tx.attachment.findMany({
            where: {
              id: { in: attachmentIds },
              userId,
            },
            select: { id: true },
          })
        : [];

      if (attachments.length !== attachmentIds.length) {
        throw new NotFoundException('Attachment not found');
      }

      await tx.messageAttachment.deleteMany({
        where: { messageId },
      });

      if (attachmentIds.length > 0) {
        await tx.messageAttachment.createMany({
          data: attachmentIds.map((attachmentId, index) => ({
            messageId,
            attachmentId,
            sortOrder: index,
          })),
        });
      }

      return { success: true, attachmentIds };
    });
  }

  async readAttachmentBuffer(attachment: PersistedAttachment): Promise<Buffer> {
    const absolutePath = this.resolveStoragePath(attachment.storageKey);

    if (!existsSync(absolutePath)) {
      throw new NotFoundException('Attachment file not found');
    }

    return fsPromises.readFile(absolutePath);
  }

  private async findOwnedAttachmentOrThrow(
    userId: string,
    attachmentId: string,
  ): Promise<PersistedAttachment> {
    const attachment = await this.prisma.attachment.findFirst({
      where: {
        id: attachmentId,
        userId,
      },
      select: this.attachmentSelect,
    });

    if (!attachment) {
      throw new NotFoundException('Attachment not found');
    }

    return attachment;
  }

  private assertFileAllowed(file: UploadedAttachmentFile) {
    if (!file || !file.buffer) {
      throw new BadRequestException('File is required');
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException('File is too large');
    }

    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new UnsupportedMediaTypeException('Unsupported file type');
    }

    if (!this.fileMatchesMimeType(file.buffer, file.mimetype)) {
      throw new BadRequestException('File content does not match MIME type');
    }
  }

  private fileMatchesMimeType(buffer: Buffer, mimeType: string) {
    if (buffer.length < 12) {
      return false;
    }

    const header = buffer.subarray(0, 12);
    const png = header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpeg = header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    const gif = header.subarray(0, 6).toString('ascii') === 'GIF87a' || header.subarray(0, 6).toString('ascii') === 'GIF89a';
    const webp = header.subarray(0, 4).toString('ascii') === 'RIFF' && header.subarray(8, 12).toString('ascii') === 'WEBP';

    if (mimeType === 'application/pdf') {
      return buffer.subarray(0, 4).toString('utf8') === '%PDF';
    }
    if (mimeType === 'image/png') return png;
    if (mimeType === 'image/jpeg') return jpeg;
    if (mimeType === 'image/gif') return gif;
    if (mimeType === 'image/webp') return webp;
    return false;
  }

  private generateStorageKey(mimeType: string, originalName: string) {
    const kind = this.toKind(mimeType);
    const extension = this.extensionForMimeType(mimeType, originalName);
    const token = randomUUID().replace(/-/g, '');
    return join(kind, `${token}${extension}`);
  }

  private resolveStoragePath(storageKey: string) {
    const normalizedKey = storageKey.replace(/\\/g, '/');
    const absolutePath = resolve(this.uploadRoot, normalizedKey);
    const relativePath = relative(this.uploadRoot, absolutePath);
    if (relativePath.startsWith('..') || relativePath === '' || isAbsolute(relativePath)) {
      throw new BadRequestException('Invalid attachment key');
    }
    return absolutePath;
  }

  private resolveUploadRoot(configuredUploadDir: string) {
    const normalized = configuredUploadDir.trim();
    const absoluteRoot = resolve(REPOSITORY_ROOT, normalized);
    const relativeRoot = relative(REPOSITORY_ROOT, absoluteRoot);

    if (
      !normalized ||
      relativeRoot.startsWith('..') ||
      isAbsolute(normalized) ||
      normalized.includes('..')
    ) {
      throw new Error('ATTACHMENTS_UPLOAD_DIR must stay within the repository root');
    }

    return absoluteRoot;
  }

  private normalizeFileName(originalName: string) {
    const decodedName = this.decodeMultipartFileName(originalName);
    const normalized = basename(decodedName).normalize('NFKC');
    const cleaned = normalized
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(SAFE_FILENAME_PATTERN, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.\s]+$/g, '');

    return cleaned || 'attachment';
  }

  private decodeMultipartFileName(originalName: string) {
    const repaired = Buffer.from(originalName, 'latin1').toString('utf8');
    if (this.looksLikeMultipartMojibake(originalName) && !this.looksLikeMultipartMojibake(repaired)) {
      return repaired;
    }

    return originalName;
  }

  private looksLikeMultipartMojibake(value: string) {
    return /[\u0080-\u009f\u00c0-\u00ff]/.test(value);
  }

  private extensionForMimeType(mimeType: string, originalName: string) {
    const extension = extname(originalName).toLowerCase();
    if (mimeType === 'application/pdf') return '.pdf';
    if (mimeType === 'image/png') return '.png';
    if (mimeType === 'image/jpeg') return '.jpg';
    if (mimeType === 'image/webp') return '.webp';
    if (mimeType === 'image/gif') return '.gif';
    return extension;
  }

  private toKind(mimeType: string): AttachmentKindResponse {
    if (mimeType.startsWith('image/')) {
      return 'image';
    }

    if (mimeType === 'application/pdf') {
      return 'pdf';
    }

    return 'other';
  }

  private readonly attachmentSelect = {
    id: true,
    userId: true,
    storageKey: true,
    originalName: true,
    mimeType: true,
    byteSize: true,
    createdAt: true,
    updatedAt: true,
  } as const;

  private toResponse(attachment: PersistedAttachment): AttachmentResponse {
    return {
      id: attachment.id,
      originalName: this.normalizeFileName(attachment.originalName),
      mimeType: attachment.mimeType,
      byteSize: attachment.byteSize,
      kind: this.toKind(attachment.mimeType),
      createdAt: attachment.createdAt,
      updatedAt: attachment.updatedAt,
    };
  }
}