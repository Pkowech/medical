import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Question,
  QuestionType,
  QuestionDifficulty,
  QuestionCategory,
  ExamPaperType,
  ExamPaperStatus,
  QuestionSourceType,
} from '@prisma/client';
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsOptional,
  IsArray,
  IsUUID,
  ValidateNested,
  Min,
  ArrayMinSize,
  IsUrl,
  MinLength,
  ArrayMaxSize,
  IsInt,
  IsIn,
  Max,
  MaxLength,
} from 'class-validator';
import { QuestionOptionDto } from './base';

const toStringArray = (value: unknown): unknown => {
  if (value === undefined || value === null) return value;
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((entry) =>
    typeof entry === 'string'
      ? entry
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [entry],
  );
};

export class CreateQuestionDto {
  @ApiProperty({ description: 'Question text' })
  @IsString()
  @IsNotEmpty()
  text!: string;

  @ApiProperty({ enum: QuestionType, description: 'Question type' })
  @IsEnum(QuestionType)
  type!: QuestionType;

  @ApiProperty({ enum: QuestionDifficulty, description: 'Difficulty level' })
  @IsEnum(QuestionDifficulty)
  difficulty!: QuestionDifficulty;

  @ApiProperty({
    type: () => QuestionOptionDto,
    isArray: true,
    description: 'Answer options',
  })
  @IsArray()
  @Type(() => QuestionOptionDto)
  options!: QuestionOptionDto[];

  @ApiPropertyOptional({ description: 'Question category/topic' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Learning objectives tags' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Question explanation' })
  @IsOptional()
  @IsString()
  explanation?: string;

  @ApiPropertyOptional({ description: 'Reference materials' })
  @IsOptional()
  @IsString()
  references?: string;
}

export class QuestionBankFilterDto {
  @ApiPropertyOptional({ description: 'Search question text and tags' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({
    enum: QuestionType,
    description: 'Filter by question type',
  })
  @IsOptional()
  @IsEnum(QuestionType)
  type?: QuestionType;

  @ApiPropertyOptional({
    enum: QuestionDifficulty,
    description: 'Filter by difficulty',
  })
  @IsOptional()
  @IsEnum(QuestionDifficulty)
  difficulty?: QuestionDifficulty;

  @ApiPropertyOptional({ description: 'Filter by category' })
  @IsOptional()
  @IsEnum(QuestionCategory)
  category?: QuestionCategory;

  @ApiPropertyOptional({ description: 'Filter by tags' })
  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Filter by course ID' })
  @IsOptional()
  @IsUUID('all')
  courseId?: string;

  @ApiPropertyOptional({ description: 'Filter by unit ID' })
  @IsOptional()
  @IsUUID('all')
  unitId?: string;

  @ApiPropertyOptional({ description: 'Filter by question author ID' })
  @IsOptional()
  @IsUUID('all')
  createdBy?: string;

  @ApiPropertyOptional({ description: 'Include active or inactive questions' })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: [
      'id',
      'text',
      'type',
      'difficulty',
      'category',
      'usageCount',
      'successRate',
      'averageTime',
      'difficultyIndex',
      'averageScore',
      'createdAt',
      'updatedAt',
    ],
  })
  @IsOptional()
  @IsIn([
    'id',
    'text',
    'type',
    'difficulty',
    'category',
    'usageCount',
    'successRate',
    'averageTime',
    'difficultyIndex',
    'averageScore',
    'createdAt',
    'updatedAt',
  ])
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC';

  @ApiPropertyOptional({ type: [String], description: 'Question IDs to omit' })
  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  excludeQuestionIds?: string[];
}

export class QuestionBankResponseDto {
  @ApiProperty({ description: 'Question ID' })
  id!: string;

  @ApiProperty({ description: 'Question text' })
  text!: string;

  @ApiProperty({ enum: QuestionType, description: 'Question type' })
  type!: QuestionType;

  @ApiProperty({ enum: QuestionDifficulty, description: 'Difficulty level' })
  difficulty!: QuestionDifficulty;

  @ApiProperty({ description: 'Number of options' })
  optionsCount!: number;

  @ApiPropertyOptional({ description: 'Question category' })
  category?: string;

  @ApiPropertyOptional({ description: 'Associated tags' })
  tags?: string[];

  @ApiProperty({ description: 'Creation date' })
  createdAt!: Date;

  @ApiProperty({ description: 'Times used in quizzes' })
  usageCount!: number;
}

export class CreateQuestionBankDto {
  @IsString()
  @MinLength(10)
  questionText!: string;

  @IsEnum(QuestionType)
  type!: QuestionType;

  @IsEnum(QuestionDifficulty)
  difficulty!: QuestionDifficulty;

  @IsEnum(QuestionCategory)
  category!: QuestionCategory;

  @IsNumber()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  points?: number;

  @IsString()
  @IsOptional()
  explanation?: string;

  @IsString()
  @IsOptional()
  reference?: string;

  @IsUrl()
  @IsOptional()
  imageUrl?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsArray()
  @IsUUID('all', { each: true })
  @IsOptional()
  topicIds?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  conceptsCovered?: string[];

  @IsUUID()
  @IsOptional()
  courseId?: string;

  @IsUUID()
  @IsOptional()
  unitId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @ArrayMinSize(1)
  @Type(() => QuestionOptionDto)
  options!: QuestionOptionDto[];

  @IsEnum(QuestionSourceType)
  @IsOptional()
  sourceType?: QuestionSourceType;

  @IsString()
  @IsOptional()
  sourceLabel?: string;

  @IsUUID()
  @IsOptional()
  sourceMaterialId?: string;

  @IsInt()
  @IsOptional()
  sourcePage?: number;

  @IsString()
  @IsOptional()
  originalQuestionNumber?: string;
}

export class ImportQuizDto {
  @IsString()
  @MinLength(1)
  title!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUUID()
  @IsOptional()
  courseId?: string;

  @IsUUID()
  @IsOptional()
  unitId?: string;

  @IsUUID()
  @IsOptional()
  topicId?: string;

  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(100)
  passingScore?: number;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsArray()
  @IsUUID('all', { each: true })
  @IsOptional()
  existingQuestionIds?: string[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @IsOptional()
  @Type(() => CreateQuestionBankDto)
  questions?: CreateQuestionBankDto[];
}

export class CreateExamPaperDto {
  @IsString()
  @MinLength(1)
  title!: string;

  @IsEnum(ExamPaperType)
  paperType!: ExamPaperType;

  @IsUUID()
  @IsOptional()
  quizId?: string;

  @IsUUID()
  @IsOptional()
  courseId?: string;

  @IsUUID()
  @IsOptional()
  unitId?: string;

  @IsUUID()
  @IsOptional()
  institutionId?: string;

  @IsInt()
  @IsOptional()
  yearOfStudy?: number;

  @IsInt()
  examYear!: number;

  @IsInt()
  @IsOptional()
  semester?: number;

  @IsString()
  @IsOptional()
  sequence?: string;

  @IsInt()
  @IsOptional()
  durationMinutes?: number;

  @IsNumber()
  @IsOptional()
  totalMarks?: number;

  @IsEnum(ExamPaperStatus)
  @IsOptional()
  status?: ExamPaperStatus;

  @IsUUID()
  @IsOptional()
  sourceMaterialId?: string;

  @IsUUID()
  @IsOptional()
  markingSchemeId?: string;

  @IsUUID()
  @IsOptional()
  examinationId?: string;

  @IsUUID()
  @IsOptional()
  examinationBlueprintId?: string;
}

export class UpdateExamPaperDto {
  @IsString()
  @MinLength(1)
  @IsOptional()
  title?: string;

  @IsEnum(ExamPaperType)
  @IsOptional()
  paperType?: ExamPaperType;

  @IsUUID()
  @IsOptional()
  courseId?: string;

  @IsUUID()
  @IsOptional()
  unitId?: string;

  @IsUUID()
  @IsOptional()
  institutionId?: string;

  @IsInt()
  @IsOptional()
  yearOfStudy?: number;

  @IsInt()
  @IsOptional()
  examYear?: number;

  @IsInt()
  @IsOptional()
  semester?: number;

  @IsString()
  @IsOptional()
  sequence?: string;

  @IsInt()
  @IsOptional()
  durationMinutes?: number;

  @IsNumber()
  @IsOptional()
  totalMarks?: number;

  @IsEnum(ExamPaperStatus)
  @IsOptional()
  status?: ExamPaperStatus;

  @IsUUID()
  @IsOptional()
  sourceMaterialId?: string;

  @IsUUID()
  @IsOptional()
  markingSchemeId?: string;

  @IsUUID()
  @IsOptional()
  examinationId?: string;

  @IsUUID()
  @IsOptional()
  examinationBlueprintId?: string;
}

export class UpdateQuestionBankDto {
  @IsString()
  @MinLength(10)
  @IsOptional()
  questionText?: string;

  @IsEnum(QuestionType)
  @IsOptional()
  type?: QuestionType;

  @IsEnum(QuestionDifficulty)
  @IsOptional()
  difficulty?: QuestionDifficulty;

  @IsEnum(QuestionCategory)
  @IsOptional()
  category?: QuestionCategory;

  @IsNumber()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  points?: number;

  @IsString()
  @IsOptional()
  explanation?: string;

  @IsString()
  @IsOptional()
  reference?: string;

  @IsUrl()
  @IsOptional()
  imageUrl?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsUUID()
  @IsOptional()
  courseId?: string;

  @IsUUID()
  @IsOptional()
  unitId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @ArrayMinSize(1)
  @IsOptional()
  @Type(() => QuestionOptionDto)
  options?: QuestionOptionDto[];
}

export class QuestionUsageStatsDto {
  @ApiProperty({ description: 'Question ID' })
  id!: string;

  @ApiProperty({
    description: 'Number of times the question was answered correctly',
  })
  correctAnswers!: number;

  @ApiProperty({
    description: 'Number of times the question was answered incorrectly',
  })
  incorrectAnswers!: number;

  @ApiProperty({
    description: 'Total number of times the question was attempted',
  })
  totalAttempts!: number;

  @ApiProperty({ description: 'Last time the question was attempted' })
  lastAttemptedAt!: Date;
}

export class QuestionBankStatsResponseDto {
  @ApiProperty({ description: 'Total number of questions' })
  totalQuestions!: number;

  @ApiProperty({ description: 'Number of questions answered correctly' })
  correctAnswers!: number;

  @ApiProperty({ description: 'Number of questions answered incorrectly' })
  incorrectAnswers!: number;

  @ApiProperty({ description: 'Total number of attempts' })
  totalAttempts!: number;

  @ApiProperty({ description: 'Last time a question was attempted' })
  lastAttemptedAt!: Date;
}

export class QuestionBankUsageResponseDto {
  @ApiProperty({ description: 'Total number of questions' })
  totalQuestions!: number;

  @ApiProperty({ description: 'Number of questions answered correctly' })
  correctAnswers!: number;

  @ApiProperty({ description: 'Number of questions answered incorrectly' })
  incorrectAnswers!: number;

  @ApiProperty({ description: 'Total number of attempts' })
  totalAttempts!: number;

  @ApiProperty({ description: 'Last time a question was attempted' })
  lastAttemptedAt!: Date;
}

export class QuestionBankPaginationDto {
  @ApiProperty({ description: 'Current page number' })
  currentPage!: number;

  @ApiProperty({ description: 'Number of items per page' })
  itemsPerPage!: number;

  @ApiProperty({ description: 'Total number of items' })
  totalItems!: number;

  @ApiProperty({ description: 'Total number of pages' })
  totalPages!: number;
}

export class PaginatedQuestionBankResponseDto {
  @ApiProperty({ description: 'Pagination information' })
  pagination!: QuestionBankPaginationDto;

  @ApiProperty({ description: 'List of questions' })
  questions!: CreateQuestionBankDto[];
}

export class BulkQuestionUploadResponseDto {
  @ApiProperty({ description: 'List of successfully uploaded questions' })
  uploadedQuestions!: CreateQuestionBankDto[];

  @ApiProperty({ description: 'List of failed uploads with error messages' })
  failedUploads!: { question: CreateQuestionBankDto; error: string }[];
}

export class QuestionBankImportDto {
  @ApiProperty({ description: 'List of questions to import' })
  questions!: CreateQuestionBankDto[];
}

export class QuestionBankExportDto {
  @ApiProperty({ description: 'List of questions to export' })
  questions!: CreateQuestionBankDto[];
}

export class QuestionBankImportResponseDto {
  @ApiProperty({ description: 'List of successfully imported questions' })
  importedQuestions!: CreateQuestionBankDto[];

  @ApiProperty({ description: 'List of failed imports with error messages' })
  failedImports!: { question: CreateQuestionBankDto; error: string }[];
}

export interface QuestionBankFilters {
  search?: string;
  type?: QuestionType;
  difficulty?: QuestionDifficulty;
  category?: QuestionCategory;
  courseId?: string;
  unitId?: string;
  tags?: string[];
  createdBy?: string;
  isActive?: boolean;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'ASC' | 'DESC';
  excludeQuestionIds?: string[];
}

export interface PaginatedQuestions {
  questions: Question[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}
