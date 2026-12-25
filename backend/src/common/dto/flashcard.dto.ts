import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { QuestionDifficulty } from '@prisma/client';

export class CreateFlashcardDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  materialId?: string;

  // canonical fields used by spaced-repetition APIs
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  question?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  answer?: string;

  // compatibility fields used by the flashcards service
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  questionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  front?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  back?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(Object.values(QuestionDifficulty))
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  hints?: string[];
}

export class RecordFlashcardResponseDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  flashcardId!: string;

  @ApiProperty()
  quality!: number;
}

export class FlashcardItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  materialId!: string;

  @ApiProperty()
  easeFactor!: number;

  @ApiProperty()
  interval!: number;

  @ApiProperty()
  nextReview!: Date;

  @ApiProperty()
  @Type(() => Date)
  createdAt!: Date;

  @ApiProperty()
  @Type(() => Date)
  updatedAt!: Date;
}

export type FlashcardItemResponse = FlashcardItemDto;

export class FlashcardReviewDto {
  @ApiProperty()
  flashcardId!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  quality!: number;

  @ApiPropertyOptional()
  notes?: string;
}

export class FlashcardReviewResponseDto {
  @ApiProperty()
  flashcardId!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  quality!: number;

  @ApiPropertyOptional()
  notes?: string;
}

export class FlashcardDeckDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  title!: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiProperty()
  @Type(() => Date)
  createdAt!: Date;

  @ApiProperty()
  @Type(() => Date)
  updatedAt!: Date;
}

export type FlashcardDeckResponse = FlashcardDeckDto;

export class UpdateFlashcardDto {
  @ApiPropertyOptional()
  questionId?: string;

  @ApiPropertyOptional()
  front?: string;

  @ApiPropertyOptional()
  back?: string;

  @ApiPropertyOptional()
  difficulty?: string;

  @ApiPropertyOptional({ type: [String] })
  tags?: string[];

  @ApiPropertyOptional({ type: [String] })
  hints?: string[];
}

export type UpdateFlashcardResponse = UpdateFlashcardDto;

export class FlashcardSearchDto {
  @ApiPropertyOptional()
  query?: string;

  @ApiPropertyOptional({ type: [String] })
  tags?: string[];
}

export class SyncFlashcardDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  questionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  front?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  back?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(Object.values(QuestionDifficulty))
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  hints?: string[];

}

export class SyncFlashcardsDto {
  @ApiProperty({ type: [SyncFlashcardDto], maxItems: 100 })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SyncFlashcardDto)
  cards!: SyncFlashcardDto[];
}

export class AdaptiveQuizResultDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  quizId!: string;

  @ApiProperty()
  score!: number;

  @ApiProperty()
  totalQuestions!: number;

  @ApiProperty()
  correctAnswers!: number;

  @ApiProperty()
  incorrectAnswers!: number;

  @ApiProperty()
  @Type(() => Date)
  createdAt!: Date;

  @ApiProperty()
  @Type(() => Date)
  updatedAt!: Date;
}

export type AdaptiveQuizResultResponse = AdaptiveQuizResultDto;

export class AdaptiveQuizQuestionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  quizId!: string;

  @ApiProperty()
  question!: string;

  @ApiProperty({ type: [String] })
  options!: string[];

  @ApiProperty()
  correctAnswer!: string;

  @ApiProperty()
  @Type(() => Date)
  createdAt!: Date;

  @ApiProperty()
  @Type(() => Date)
  updatedAt!: Date;
}

export type AdaptiveQuizQuestionResponse = AdaptiveQuizQuestionDto;
