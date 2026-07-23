import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ChunkingService } from './chunking.service';
import { DocumentIngestionService } from './document-ingestion.service';
import { EmbeddingService } from './embedding.service';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';
import { KeywordTextService } from './keyword-text.service';
import { PdfTextExtractorService } from './pdf-text-extractor.service';
import { RetrievalService } from './retrieval.service';
import { RerankService } from './rerank.service';
import { VersionActivationService } from './version-activation.service';

@Module({
  imports: [AuthModule, ConfigModule, PrismaModule],
  controllers: [KnowledgeController],
  providers: [
    ChunkingService,
    DocumentIngestionService,
    EmbeddingService,
    KeywordTextService,
    PdfTextExtractorService,
    KnowledgeService,
    RetrievalService,
    RerankService,
    VersionActivationService,
  ],
  exports: [EmbeddingService, KnowledgeService, RerankService, RetrievalService],
})
export class KnowledgeModule {}
