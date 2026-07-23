import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateSessionDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  customTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  preview?: string;
}
