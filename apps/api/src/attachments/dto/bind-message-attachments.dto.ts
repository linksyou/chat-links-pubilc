import { ArrayUnique, IsArray, IsOptional, IsString } from 'class-validator';

export class BindMessageAttachmentsDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  attachmentIds?: string[];
}
