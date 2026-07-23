import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/types/authenticated-request';
import { AuthGuard } from '../auth/guards/auth.guard';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpdateActiveMessageDto } from './dto/update-active-message.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { SessionsService } from './sessions.service';

@UseGuards(AuthGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessionsService: SessionsService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    return this.sessionsService.list(request.user.sub);
  }

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateSessionDto = {},
  ) {
    return this.sessionsService.create(request.user.sub, dto);
  }

  @Get(':id')
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.sessionsService.get(request.user.sub, id);
  }

  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateSessionDto = {},
  ) {
    return this.sessionsService.update(request.user.sub, id, dto);
  }

  @Delete(':id')
  remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.sessionsService.remove(request.user.sub, id);
  }

  @Patch(':id/active-message')
  updateActiveMessage(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateActiveMessageDto = {},
  ) {
    return this.sessionsService.updateActiveMessage(request.user.sub, id, dto);
  }
}
