import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UploadedFile as UploadedFileDecorator,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator';
import { SearchKnowledgeDto } from './dto/search-knowledge.dto';
import { KnowledgeService } from './knowledge.service';
import { UploadedKnowledgeFile } from './knowledge.types';

const { memoryStorage } = require('multer') as { memoryStorage: () => unknown };

const uploadInterceptor = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 1,
  },
});

@UseGuards(AuthGuard)
@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly knowledgeService: KnowledgeService) {}

  @Get('documents')
  listDocuments(@Req() request: AuthenticatedRequest) {
    return this.knowledgeService.listDocuments(request.user.sub);
  }

  @RateLimit({ keyPrefix: 'knowledge:upload', points: 10, windowMs: 60 * 1000 })
  @Post('documents')
  @UseInterceptors(uploadInterceptor)
  uploadDocument(
    @Req() request: AuthenticatedRequest,
    @UploadedFileDecorator() file: UploadedKnowledgeFile,
  ) {
    return this.knowledgeService.uploadDocument(request.user.sub, file);
  }

  @RateLimit({ keyPrefix: 'knowledge:upload-version', points: 10, windowMs: 60 * 1000 })
  @Post('documents/:documentId/versions')
  @UseInterceptors(uploadInterceptor)
  uploadDocumentVersion(
    @Req() request: AuthenticatedRequest,
    @Param('documentId') documentId: string,
    @UploadedFileDecorator() file: UploadedKnowledgeFile,
  ) {
    return this.knowledgeService.uploadDocumentVersion(request.user.sub, documentId, file);
  }

  @Get('documents/:documentId')
  getDocument(
    @Req() request: AuthenticatedRequest,
    @Param('documentId') documentId: string,
  ) {
    return this.knowledgeService.getDocument(request.user.sub, documentId);
  }

  @Post('documents/:documentId/versions/:versionId/activate')
  activateVersion(
    @Req() request: AuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.knowledgeService.activateVersion(request.user.sub, documentId, versionId);
  }

  @Delete('documents/:documentId/versions/:versionId')
  @HttpCode(200)
  deleteFailedVersion(
    @Req() request: AuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.knowledgeService.deleteFailedVersion(request.user.sub, documentId, versionId);
  }

  @Delete('documents/:documentId')
  @HttpCode(200)
  deleteDocument(
    @Req() request: AuthenticatedRequest,
    @Param('documentId') documentId: string,
  ) {
    return this.knowledgeService.deleteDocument(request.user.sub, documentId);
  }

  @RateLimit({ keyPrefix: 'knowledge:search', points: 60, windowMs: 60 * 1000 })
  @Post('search')
  search(
    @Req() request: AuthenticatedRequest,
    @Body() dto: SearchKnowledgeDto,
  ) {
    return this.knowledgeService.search(request.user.sub, dto);
  }
}
