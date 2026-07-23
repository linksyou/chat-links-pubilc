import { IsIn, IsOptional, IsString } from 'class-validator';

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

export class UpdateMessageDto {
  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  reasoningContent?: string;

  @IsOptional()
  @IsIn(MESSAGE_STATUSES)
  status?: string;
}
