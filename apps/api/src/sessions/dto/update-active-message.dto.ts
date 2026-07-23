import { IsOptional, IsString } from 'class-validator';

export class UpdateActiveMessageDto {
  @IsOptional()
  @IsString()
  activeMessageId?: string | null;
}
