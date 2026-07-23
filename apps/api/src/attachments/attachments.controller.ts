import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile as UploadedFileDecorator,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator';
import { BindMessageAttachmentsDto } from './dto/bind-message-attachments.dto';
import { AttachmentsService, UploadedAttachmentFile } from './attachments.service';

type HeaderResponse = {
  setHeader(name: string, value: string): void;
};

const { memoryStorage } = require('multer') as { memoryStorage: () => unknown };

const uploadInterceptor = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 1,
  },
});

@UseGuards(AuthGuard)
@Controller()
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @RateLimit({ keyPrefix: 'attachments:upload', points: 20, windowMs: 60 * 1000 })
  @Post('attachments')
  @UseInterceptors(uploadInterceptor)
  upload(
    @Req() request: AuthenticatedRequest,
    @UploadedFileDecorator() file: UploadedAttachmentFile,
  ) {
    return this.attachmentsService.upload(request.user.sub, file);
  }

  @Get('attachments/:attachmentId')
  get(@Req() request: AuthenticatedRequest, @Param('attachmentId') attachmentId: string) {
    return this.attachmentsService.get(request.user.sub, attachmentId);
  }

  @Get('attachments/:attachmentId/download')
  async download(
    @Req() request: AuthenticatedRequest,
    @Param('attachmentId') attachmentId: string,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    const file = await this.attachmentsService.download(request.user.sub, attachmentId);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader(
      'Content-Disposition',
      this.contentDispositionAttachment(file.filename),
    );
    return new StreamableFile(createReadStream(file.path));
  }

  @Delete('attachments/:attachmentId')
  @HttpCode(200)
  remove(@Req() request: AuthenticatedRequest, @Param('attachmentId') attachmentId: string) {
    return this.attachmentsService.remove(request.user.sub, attachmentId);
  }

  @Post('messages/:messageId/attachments')
  bind(
    @Req() request: AuthenticatedRequest,
    @Param('messageId') messageId: string,
    @Body() dto: BindMessageAttachmentsDto = {},
  ) {
    return this.attachmentsService.bindToMessage(request.user.sub, messageId, dto);
  }

  private contentDispositionAttachment(filename: string) {
    const fallback = filename.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '_') || 'attachment';
    return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
}