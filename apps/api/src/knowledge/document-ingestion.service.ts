import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, promises as fsPromises } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { KnowledgeDocumentVersionStatus, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChunkingService } from './chunking.service';
import { EmbeddingService } from './embedding.service';
import { KeywordTextService } from './keyword-text.service';
import { UploadedKnowledgeFile } from './knowledge.types';
import { ExtractedPage, PdfTextExtractorService } from './pdf-text-extractor.service';
import { VersionActivationService } from './version-activation.service';

const DEFAULT_KNOWLEDGE_UPLOAD_DIR = 'storage/knowledge';
const DEFAULT_PARSER_VERSION = 'pdfjs-text-v1';
const DEFAULT_CHUNKER_VERSION = 'page-character-window-v1';
const VECTOR_DIMENSIONS = 1024;
const REPOSITORY_ROOT = resolve(__dirname, '../../../..');
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const SAFE_FILENAME_PATTERN = /[^\w.\-()\[\] +]+/g;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/markdown',
  'application/octet-stream',
]);

const documentSelect = {
  id: true,
  userId: true,
  title: true,
  currentVersionId: true,
  createdAt: true,
  updatedAt: true,
  currentVersion: {
    select: {
      id: true,
      versionNumber: true,
      originalName: true,
      mimeType: true,
      byteSize: true,
      storageKey: true,
      contentHash: true,
      status: true,
      errorMessage: true,
      parserVersion: true,
      chunkerVersion: true,
      embeddingModel: true,
      embeddingDimensions: true,
      pageCount: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { chunks: true } },
    },
  },
  versions: {
    orderBy: { versionNumber: 'desc' },
    take: 1,
    select: {
      id: true,
      versionNumber: true,
      originalName: true,
      mimeType: true,
      byteSize: true,
      contentHash: true,
      status: true,
      errorMessage: true,
      parserVersion: true,
      chunkerVersion: true,
      embeddingModel: true,
      embeddingDimensions: true,
      pageCount: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { chunks: true } },
    },
  },
} satisfies Prisma.KnowledgeDocumentSelect;

export type KnowledgeDocumentRecord = Prisma.KnowledgeDocumentGetPayload<{
  select: typeof documentSelect;
}>;

@Injectable()
export class DocumentIngestionService implements OnModuleInit {
  private readonly logger = new Logger(DocumentIngestionService.name);
  private readonly uploadRoot: string;
  private readonly parserVersion: string;
  private readonly chunkerVersion: string;
  private queueTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly chunkingService: ChunkingService,
    private readonly embeddingService: EmbeddingService,
    private readonly pdfTextExtractor: PdfTextExtractorService,
    private readonly keywordTextService: KeywordTextService,
    private readonly versionActivationService: VersionActivationService,
    configService: ConfigService,
  ) {
    const configuredUploadDir = configService.get<string>('KNOWLEDGE_UPLOAD_DIR') ?? DEFAULT_KNOWLEDGE_UPLOAD_DIR;
    this.uploadRoot = this.resolveUploadRoot(configuredUploadDir);
    if (!existsSync(this.uploadRoot)) mkdirSync(this.uploadRoot, { recursive: true });
    this.parserVersion = configService.get<string>('RAG_PARSER_VERSION')?.trim() || DEFAULT_PARSER_VERSION;
    this.chunkerVersion = configService.get<string>('RAG_CHUNKER_VERSION')?.trim() || DEFAULT_CHUNKER_VERSION;
    if (this.embeddingService.configuration.dimensions !== VECTOR_DIMENSIONS) {
      throw new Error(`AI_EMBEDDING_DIMENSIONS must be ${VECTOR_DIMENSIONS}`);
    }
  }

  async onModuleInit() {
    await this.prisma.knowledgeDocumentVersion.updateMany({
      where: { status: KnowledgeDocumentVersionStatus.PROCESSING },
      data: { status: KnowledgeDocumentVersionStatus.PENDING },
    });
    const versions = await this.prisma.knowledgeDocumentVersion.findMany({
      where: { status: KnowledgeDocumentVersionStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    for (const version of versions) {
      void this.enqueue(version.id).catch((error) => {
        this.logger.error(`Recovered ingestion ${version.id} failed: ${this.publicErrorMessage(error)}`);
      });
    }
  }

  async ingest(userId: string, file: UploadedKnowledgeFile): Promise<KnowledgeDocumentRecord> {
    const stored = await this.storeFile(file);
    let documentId: string;
    let versionId: string;
    try {
      ({ documentId, versionId } = await this.prisma.$transaction(async (tx) => {
        const document = await tx.knowledgeDocument.create({
          data: { userId, title: this.titleFromFilename(stored.originalName) },
          select: { id: true },
        });
        const version = await this.createVersionRecord(tx, document.id, 1, stored);
        return { documentId: document.id, versionId: version.id };
      }));
    } catch (error) {
      await fsPromises.rm(stored.absolutePath, { force: true });
      throw error;
    }

    await this.enqueue(versionId);
    return this.findOwnedDocumentOrThrow(userId, documentId);
  }

  async createVersion(
    userId: string,
    documentId: string,
    file: UploadedKnowledgeFile,
  ): Promise<KnowledgeDocumentRecord> {
    const stored = await this.storeFile(file);
    let versionId: string;
    try {
      versionId = await this.prisma.$transaction(async (tx) => {
        const document = await tx.knowledgeDocument.findFirst({
          where: { id: documentId, userId },
          select: { id: true },
        });
        if (!document) throw new NotFoundException('Knowledge document not found');
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${documentId}))`;
        const latest = await tx.knowledgeDocumentVersion.aggregate({
          where: { documentId },
          _max: { versionNumber: true },
        });
        const version = await this.createVersionRecord(
          tx,
          documentId,
          (latest._max.versionNumber ?? 0) + 1,
          stored,
        );
        return version.id;
      });
    } catch (error) {
      await fsPromises.rm(stored.absolutePath, { force: true });
      throw error;
    }

    await this.enqueue(versionId);
    return this.findOwnedDocumentOrThrow(userId, documentId);
  }

  async removeStoredFiles(storageKeys: string[]) {
    for (const storageKey of storageKeys) {
      await fsPromises.rm(this.resolveStoragePath(storageKey), { force: true });
    }
  }

  private enqueue(versionId: string): Promise<void> {
    const job = this.queueTail.then(() => this.processVersion(versionId));
    this.queueTail = job.catch(() => undefined);
    return job;
  }

  private async processVersion(versionId: string): Promise<void> {
    const version = await this.prisma.knowledgeDocumentVersion.findUnique({
      where: { id: versionId },
      select: {
        id: true,
        documentId: true,
        versionNumber: true,
        originalName: true,
        mimeType: true,
        storageKey: true,
        status: true,
        document: { select: { id: true, title: true } },
      },
    });
    if (!version || version.status === KnowledgeDocumentVersionStatus.READY) return;

    await this.prisma.knowledgeDocumentVersion.update({
      where: { id: version.id },
      data: { status: KnowledgeDocumentVersionStatus.PROCESSING, errorMessage: null },
    });

    try {
      const buffer = await this.readDocumentBuffer(version.storageKey);
      const pages = await this.extractPages(buffer, version.mimeType);
      const chunks = this.chunkingService.chunk(pages, version.document.title);
      if (chunks.length === 0) throw new BadRequestException('Document does not contain extractable text');
      const embeddings = await this.embeddingService.embedTexts(chunks.map((chunk) => chunk.content));

      await this.prisma.$transaction(async (tx) => {
        await tx.knowledgeChunk.deleteMany({ where: { documentVersionId: version.id } });
        await tx.knowledgeChunk.createMany({
          data: chunks.map((chunk) => ({
            documentVersionId: version.id,
            content: chunk.content,
            chunkIndex: chunk.chunkIndex,
            charCount: chunk.charCount,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
            sectionTitle: chunk.sectionTitle,
            keywordText: this.keywordTextService.create(chunk.content),
            metadata: {
              ...chunk.metadata,
              documentId: version.documentId,
              documentVersionId: version.id,
              versionNumber: version.versionNumber,
              originalName: version.originalName,
            },
          })),
        });
        for (const [index, embedding] of embeddings.entries()) {
          await tx.$executeRaw`
            UPDATE "KnowledgeChunk"
            SET "embedding" = ${this.toVectorLiteral(embedding)}::vector
            WHERE "documentVersionId" = ${version.id}
              AND "chunkIndex" = ${chunks[index].chunkIndex}
          `;
        }
        await tx.knowledgeDocumentVersion.update({
          where: { id: version.id },
          data: { pageCount: pages.length },
        });
        await this.versionActivationService.activate(tx, version.documentId, version.id);
      });
    } catch (error) {
      await this.prisma.knowledgeDocumentVersion.update({
        where: { id: version.id },
        data: {
          status: KnowledgeDocumentVersionStatus.ERROR,
          errorMessage: this.publicErrorMessage(error),
        },
      });
      throw error;
    }
  }

  private async createVersionRecord(
    tx: Prisma.TransactionClient,
    documentId: string,
    versionNumber: number,
    stored: Awaited<ReturnType<DocumentIngestionService['storeFile']>>,
  ) {
    return tx.knowledgeDocumentVersion.create({
      data: {
        documentId,
        versionNumber,
        originalName: stored.originalName,
        mimeType: stored.mimeType,
        byteSize: stored.byteSize,
        storageKey: stored.storageKey,
        contentHash: stored.contentHash,
        status: KnowledgeDocumentVersionStatus.PENDING,
        parserVersion: this.parserVersion,
        chunkerVersion: this.chunkerVersion,
        embeddingModel: this.embeddingService.configuration.model,
        embeddingDimensions: this.embeddingService.configuration.dimensions,
      },
      select: { id: true },
    });
  }

  private async storeFile(file: UploadedKnowledgeFile) {
    this.assertFileAllowed(file);
    const originalName = this.normalizeFileName(file.originalname);
    const mimeType = this.normalizeMimeType(file.mimetype, originalName);
    const storageKey = this.generateStorageKey(mimeType, originalName);
    const absolutePath = this.resolveStoragePath(storageKey);
    await fsPromises.mkdir(dirname(absolutePath), { recursive: true });
    await fsPromises.writeFile(absolutePath, file.buffer);
    return {
      originalName,
      mimeType,
      byteSize: file.size,
      storageKey,
      absolutePath,
      contentHash: createHash('sha256').update(file.buffer).digest('hex'),
    };
  }

  private async extractPages(buffer: Buffer, mimeType: string): Promise<ExtractedPage[]> {
    if (mimeType === 'application/pdf') return this.pdfTextExtractor.extract(buffer);
    return [{ pageNumber: 1, text: buffer.toString('utf8') }];
  }

  private async readDocumentBuffer(storageKey: string) {
    const absolutePath = this.resolveStoragePath(storageKey);
    if (!existsSync(absolutePath)) throw new NotFoundException('Knowledge document file not found');
    return fsPromises.readFile(absolutePath);
  }

  private async findOwnedDocumentOrThrow(userId: string, documentId: string) {
    const document = await this.prisma.knowledgeDocument.findFirst({
      where: { id: documentId, userId },
      select: documentSelect,
    });
    if (!document) throw new NotFoundException('Knowledge document not found');
    return document;
  }

  private toVectorLiteral(embedding: number[]) {
    if (embedding.length !== VECTOR_DIMENSIONS || embedding.some((value) => !Number.isFinite(value))) {
      throw new BadRequestException(`Embedding dimensions must be ${VECTOR_DIMENSIONS}`);
    }
    return `[${embedding.join(',')}]`;
  }

  private assertFileAllowed(file: UploadedKnowledgeFile) {
    if (!file?.buffer) throw new BadRequestException('File is required');
    if (file.size > MAX_FILE_SIZE_BYTES) throw new BadRequestException('Knowledge document is too large');
    const mimeType = this.normalizeMimeType(file.mimetype, file.originalname);
    if (!ALLOWED_MIME_TYPES.has(mimeType)) throw new UnsupportedMediaTypeException('Unsupported knowledge document type');
    if (mimeType === 'application/pdf' && file.buffer.subarray(0, 4).toString('utf8') !== '%PDF') {
      throw new BadRequestException('File content does not match PDF MIME type');
    }
  }

  private normalizeMimeType(mimeType: string, originalName: string) {
    const extension = extname(originalName).toLowerCase();
    if (extension === '.md' || extension === '.markdown') return 'text/markdown';
    if (extension === '.txt') return 'text/plain';
    if (extension === '.pdf') return 'application/pdf';
    return mimeType || 'application/octet-stream';
  }

  private generateStorageKey(mimeType: string, originalName: string) {
    const extension = this.extensionForMimeType(mimeType, originalName);
    return join('documents', `${randomUUID().replace(/-/g, '')}${extension}`);
  }

  private resolveStoragePath(storageKey: string) {
    const absolutePath = resolve(this.uploadRoot, storageKey.replace(/\\/g, '/'));
    const relativePath = relative(this.uploadRoot, absolutePath);
    if (relativePath.startsWith('..') || relativePath === '' || isAbsolute(relativePath)) {
      throw new BadRequestException('Invalid knowledge document key');
    }
    return absolutePath;
  }

  private resolveUploadRoot(configuredUploadDir: string) {
    const normalized = configuredUploadDir.trim();
    const absoluteRoot = resolve(REPOSITORY_ROOT, normalized);
    const relativeRoot = relative(REPOSITORY_ROOT, absoluteRoot);
    if (!normalized || relativeRoot.startsWith('..') || isAbsolute(normalized) || normalized.includes('..')) {
      throw new Error('KNOWLEDGE_UPLOAD_DIR must stay within the repository root');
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
    return cleaned || 'knowledge-document';
  }

  private decodeMultipartFileName(originalName: string) {
    const repaired = Buffer.from(originalName, 'latin1').toString('utf8');
    return this.looksLikeMultipartMojibake(originalName) && !this.looksLikeMultipartMojibake(repaired)
      ? repaired
      : originalName;
  }

  private looksLikeMultipartMojibake(value: string) {
    return /[\u0080-\u009f\u00c0-\u00ff]/.test(value);
  }

  private extensionForMimeType(mimeType: string, originalName: string) {
    const extension = extname(originalName).toLowerCase();
    if (mimeType === 'application/pdf') return '.pdf';
    if (mimeType === 'text/markdown') return extension === '.markdown' ? '.markdown' : '.md';
    if (mimeType === 'text/plain') return '.txt';
    return extension || '.txt';
  }

  private titleFromFilename(filename: string) {
    const extension = extname(filename);
    const title = extension ? filename.slice(0, -extension.length) : filename;
    return title.trim() || filename;
  }

  private publicErrorMessage(error: unknown) {
    return error instanceof Error ? error.message.slice(0, 1000) : 'Document processing failed';
  }
}
