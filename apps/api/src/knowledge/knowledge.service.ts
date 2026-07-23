import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { KnowledgeDocumentVersionStatus, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SearchKnowledgeDto } from './dto/search-knowledge.dto';
import { DocumentIngestionService } from './document-ingestion.service';
import {
  KnowledgeDocumentResponse,
  KnowledgeDocumentDetailResponse,
  KnowledgeDocumentStatusResponse,
  KnowledgeDocumentVersionResponse,
  UploadedKnowledgeFile,
} from './knowledge.types';
import { RetrievalService } from './retrieval.service';
import { VersionActivationService } from './version-activation.service';

type KnowledgeDocumentWithCount = Prisma.KnowledgeDocumentGetPayload<{
  select: {
    id: true;
    title: true;
    currentVersionId: true;
    createdAt: true;
    updatedAt: true;
    currentVersion: {
      select: {
        id: true;
        versionNumber: true;
        originalName: true;
        mimeType: true;
        byteSize: true;
        contentHash: true;
        status: true;
        errorMessage: true;
        parserVersion: true;
        chunkerVersion: true;
        embeddingModel: true;
        embeddingDimensions: true;
        pageCount: true;
        createdAt: true;
        updatedAt: true;
        _count: {
          select: {
            chunks: true;
          };
        };
      };
    };
    versions: {
      select: {
        id: true;
        versionNumber: true;
        originalName: true;
        mimeType: true;
        byteSize: true;
        contentHash: true;
        status: true;
        errorMessage: true;
        parserVersion: true;
        chunkerVersion: true;
        embeddingModel: true;
        embeddingDimensions: true;
        pageCount: true;
        createdAt: true;
        updatedAt: true;
        _count: { select: { chunks: true } };
      };
    };
  };
}>;

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingestionService: DocumentIngestionService,
    private readonly retrievalService: RetrievalService,
    private readonly versionActivationService: VersionActivationService,
  ) {}

  async listDocuments(userId: string): Promise<KnowledgeDocumentResponse[]> {
    const documents = await this.prisma.knowledgeDocument.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }],
      select: this.documentSelect,
    });

    return documents.map((document) => this.toDocumentResponse(document));
  }

  async uploadDocument(userId: string, file: UploadedKnowledgeFile): Promise<KnowledgeDocumentResponse> {
    const document = await this.ingestionService.ingest(userId, file);
    return this.toDocumentResponse(document);
  }

  async uploadDocumentVersion(
    userId: string,
    documentId: string,
    file: UploadedKnowledgeFile,
  ): Promise<KnowledgeDocumentResponse> {
    const document = await this.ingestionService.createVersion(userId, documentId, file);
    return this.toDocumentResponse(document);
  }

  async getDocument(userId: string, documentId: string): Promise<KnowledgeDocumentDetailResponse> {
    const document = await this.findOwnedDocumentOrThrow(userId, documentId);
    return {
      ...this.toDocumentResponse(document),
      versions: document.versions.map((version) => this.toVersionResponse(version)),
    };
  }

  async activateVersion(
    userId: string,
    documentId: string,
    versionId: string,
  ): Promise<{ success: true; currentVersionId: string }> {
    const version = await this.findOwnedVersionOrThrow(userId, documentId, versionId);
    if (version.status !== KnowledgeDocumentVersionStatus.READY) {
      throw new BadRequestException('Only ready document versions can be activated');
    }
    await this.prisma.$transaction((tx) =>
      this.versionActivationService.activate(tx, documentId, versionId),
    );
    return { success: true, currentVersionId: versionId };
  }

  async deleteFailedVersion(
    userId: string,
    documentId: string,
    versionId: string,
  ): Promise<{ success: true; documentDeleted: boolean }> {
    const version = await this.findOwnedVersionOrThrow(userId, documentId, versionId);
    if (version.status !== KnowledgeDocumentVersionStatus.ERROR) {
      throw new BadRequestException('Only failed document versions can be deleted');
    }
    const documentDeleted = version.document._count.versions === 1;
    await this.prisma.$transaction(async (tx) => {
      if (documentDeleted) {
        await tx.knowledgeDocument.delete({ where: { id: documentId } });
      } else {
        await tx.knowledgeDocumentVersion.delete({ where: { id: versionId } });
      }
    });
    await this.ingestionService.removeStoredFiles([version.storageKey]);
    return { success: true, documentDeleted };
  }

  async deleteDocument(userId: string, documentId: string): Promise<{ success: true }> {
    const document = await this.findOwnedDocumentOrThrow(userId, documentId);
    const versions = await this.prisma.knowledgeDocumentVersion.findMany({
      where: { documentId: document.id },
      select: { storageKey: true },
    });
    await this.prisma.knowledgeDocument.delete({
      where: { id: document.id },
    });
    await this.ingestionService.removeStoredFiles(
      versions.map((version) => version.storageKey),
    );
    return { success: true };
  }

  async search(userId: string, dto: SearchKnowledgeDto) {
    return this.retrievalService.search(userId, dto.query, dto.topK, undefined, dto.debug);
  }

  private async findOwnedDocumentOrThrow(userId: string, documentId: string) {
    const document = await this.prisma.knowledgeDocument.findFirst({
      where: {
        id: documentId,
        userId,
      },
      select: this.documentSelect,
    });

    if (!document) {
      throw new NotFoundException('Knowledge document not found');
    }

    return document;
  }

  private async findOwnedVersionOrThrow(userId: string, documentId: string, versionId: string) {
    const version = await this.prisma.knowledgeDocumentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
        document: { userId },
      },
      select: {
        id: true,
        documentId: true,
        status: true,
        storageKey: true,
        document: { select: { _count: { select: { versions: true } } } },
      },
    });
    if (!version) throw new NotFoundException('Knowledge document version not found');
    return version;
  }

  private toDocumentResponse(document: KnowledgeDocumentWithCount): KnowledgeDocumentResponse {
    const version = this.requireCurrentVersion(document);
    return {
      id: document.id,
      title: document.title,
      currentVersionId: document.currentVersionId,
      versionNumber: version.versionNumber,
      originalName: version.originalName,
      mimeType: version.mimeType,
      byteSize: version.byteSize,
      contentHash: version.contentHash,
      status: this.toStatusResponse(version.status),
      errorMessage: version.errorMessage,
      parserVersion: version.parserVersion,
      chunkerVersion: version.chunkerVersion,
      embeddingModel: version.embeddingModel,
      embeddingDimensions: version.embeddingDimensions,
      pageCount: version.pageCount,
      chunkCount: version._count.chunks,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    };
  }

  private toVersionResponse(
    version: KnowledgeDocumentWithCount['versions'][number],
  ): KnowledgeDocumentVersionResponse {
    return {
      id: version.id,
      versionNumber: version.versionNumber,
      originalName: version.originalName,
      mimeType: version.mimeType,
      byteSize: version.byteSize,
      contentHash: version.contentHash,
      status: this.toStatusResponse(version.status),
      errorMessage: version.errorMessage,
      parserVersion: version.parserVersion,
      chunkerVersion: version.chunkerVersion,
      embeddingModel: version.embeddingModel,
      embeddingDimensions: version.embeddingDimensions,
      pageCount: version.pageCount,
      chunkCount: version._count.chunks,
      createdAt: version.createdAt,
      updatedAt: version.updatedAt,
    };
  }

  private requireCurrentVersion(document: KnowledgeDocumentWithCount) {
    const version = document.currentVersion ?? document.versions[0];
    if (!version) throw new NotFoundException('Knowledge document has no versions');
    return version;
  }

  private toStatusResponse(status: KnowledgeDocumentVersionStatus): KnowledgeDocumentStatusResponse {
    return status.toLowerCase() as KnowledgeDocumentStatusResponse;
  }

  private readonly documentSelect = {
    id: true,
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
        _count: {
          select: {
            chunks: true,
          },
        },
      },
    },
    versions: {
      orderBy: { versionNumber: 'desc' },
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
}
