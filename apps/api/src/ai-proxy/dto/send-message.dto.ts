import { ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendMessageDto {
  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  attachmentIds?: string[];

  @IsOptional()
  @IsIn(['quick', 'thinking'])
  responseMode?: 'quick' | 'thinking';

  @IsOptional()
  @IsIn(['auto', 'off'])
  webSearchMode?: 'auto' | 'off';

  @IsOptional()
  @IsBoolean()
  knowledgeEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  workspaceEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  workspaceName?: string;
}
