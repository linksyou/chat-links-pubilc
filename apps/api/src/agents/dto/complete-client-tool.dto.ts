import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CompleteClientToolDto {
  @IsBoolean()
  ok!: boolean;

  @IsOptional()
  output?: unknown;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  errorCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  errorMessage?: string;
}
