import { IsIn, IsOptional, IsString } from 'class-validator';

const MESSAGE_ROLES = [
  'user',
  'assistant',
  'system',
  'tool',
  'USER',
  'ASSISTANT',
  'SYSTEM',
  'TOOL',
] as const;

const MESSAGE_STATUSES = [
  'idle',
  'streaming',
  'stopped',
  'error',
  'IDLE',
  'STREAMING',
  'STOPPED',
  'ERROR',
] as const;

export class CreateMessageDto {
  @IsIn(MESSAGE_ROLES)
  role!: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  reasoningContent?: string;

  @IsOptional()
  @IsIn(MESSAGE_STATUSES)
  status?: string;

  @IsOptional()
  @IsString()
  parentId?: string | null;
}
