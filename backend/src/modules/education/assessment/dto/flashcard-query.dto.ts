import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class FlashcardDueQueryDto {
  @IsOptional()
  @IsUUID()
  courseId?: string;

  @IsOptional()
  @IsUUID()
  unitId?: string;

  @IsOptional()
  @IsUUID()
  topicId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  cursor?: string;
}

export class FlashcardDeckScopeDto {
  @IsUUID()
  courseId!: string;

  @IsUUID()
  unitId!: string;
}

export class FlashcardDeckStatsQueryDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FlashcardDeckScopeDto)
  scopes!: FlashcardDeckScopeDto[];

  @IsOptional()
  @IsUUID()
  topicId?: string;
}

export class StartFlashcardReviewSessionDto {
  @IsOptional()
  @IsIn(['due'])
  mode?: 'due';

  @IsOptional()
  @IsUUID()
  courseId?: string;

  @IsOptional()
  @IsUUID()
  unitId?: string;

  @IsOptional()
  @IsUUID()
  topicId?: string;
}
