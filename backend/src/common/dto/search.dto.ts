import { Type, Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SearchQueryDto {
  @ApiProperty({ description: 'Search keyword', example: 'cardiology' })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(2, 200)
  query!: string;

  @ApiPropertyOptional({ description: 'Page number', example: 1, maximum: 1000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Items per page', example: 10, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number = 10;

  @ApiPropertyOptional({
    description: 'Entity type to search',
    example: 'course',
    enum: ['course', 'material', 'unit', 'topic', 'quiz', 'all'],
  })
  @IsString()
  @IsIn(['course', 'material', 'unit', 'topic', 'quiz', 'all'])
  @IsOptional()
  type?: 'course' | 'material' | 'unit' | 'topic' | 'quiz' | 'all';

  @ApiPropertyOptional({
    description: 'Context type (e.g. current page)',
    example: 'course',
  })
  @IsString()
  @IsIn(['course', 'unit', 'topic'])
  @MaxLength(64)
  @IsOptional()
  contextType?: 'course' | 'unit' | 'topic';

  @ApiPropertyOptional({
    description: 'ID related to the course context (e.g. courseId)',
    example: '123',
  })
  @IsString()
  @MaxLength(128)
  @IsOptional()
  courseContextId?: string;
}

export class SearchResult {
  @ApiProperty({ description: 'Entity ID', example: '123' })
  id!: string;

  @ApiProperty({ description: 'Entity type', example: 'course' })
  type!: string;

  @ApiProperty({ description: 'File type', example: 'pdf' })
  fileType!: string;

  @ApiProperty({ description: 'Title or name', example: 'Cardiology Basics' })
  title!: string;

  @ApiPropertyOptional({
    description: 'Description or summary',
    example: 'Introductory course on cardiology',
  })
  description?: string;

  @ApiPropertyOptional({
    description: 'Text snippet with matches highlighted',
    example: '...introduction to <mark>cardiology</mark> basics...',
  })
  snippet?: string;

  @ApiPropertyOptional({ description: 'Context required to open the result' })
  metadata?: Record<string, string | number | boolean>;

  @ApiProperty({ description: 'Relevance score', example: 0.95 })
  relevance!: number;

  @ApiPropertyOptional({ description: 'Term that matched via synonym', example: 'Heart Attack' })
  matchedSynonym?: string;
}

export class SearchResponseDto {
  @ApiProperty({
    description: 'Search results',
    type: () => SearchResult,
    isArray: true,
  })
  results!: SearchResult[];

  @ApiProperty({ description: 'Total number of results', example: 100 })
  total!: number;

  @ApiProperty({ description: 'Current page', example: 1 })
  page!: number;

  @ApiProperty({ description: 'Items per page', example: 10 })
  limit!: number;

  @ApiPropertyOptional({ description: 'The query after expansion', example: '(Heart Attack | Myocardial Infarction)' })
  expandedQuery?: string;

  @ApiPropertyOptional({ description: 'List of medical terms that matched synonyms', example: ['Myocardial Infarction'] })
  synonymsMatched?: string[];

  @ApiPropertyOptional({
    description: 'Result counts by entity type',
    example: { course: 5, material: 10 },
  })
  facets?: Record<string, number>;
}
