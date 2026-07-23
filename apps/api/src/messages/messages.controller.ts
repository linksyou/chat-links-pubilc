import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { CreateMessageDto } from './dto/create-message.dto';
import { UpdateMessageDto } from './dto/update-message.dto';
import { MessagesService } from './messages.service';

@UseGuards(AuthGuard)
@Controller()
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @Get('sessions/:sessionId/messages')
  list(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ) {
    return this.messagesService.list(request.user.sub, sessionId);
  }

  @Post('sessions/:sessionId/messages')
  create(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Body() dto: CreateMessageDto,
  ) {
    return this.messagesService.create(request.user.sub, sessionId, dto);
  }

  @Patch('messages/:messageId')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('messageId') messageId: string,
    @Body() dto: UpdateMessageDto = {},
  ) {
    return this.messagesService.update(request.user.sub, messageId, dto);
  }

  @Post('messages/:messageId/select-branch')
  selectBranch(
    @Req() request: AuthenticatedRequest,
    @Param('messageId') messageId: string,
  ) {
    return this.messagesService.selectBranch(request.user.sub, messageId);
  }

  @Post('sessions/:sessionId/regenerate-placeholder')
  regeneratePlaceholder(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ) {
    return this.messagesService.regeneratePlaceholder(request.user.sub, sessionId);
  }
}
