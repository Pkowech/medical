import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class AcademicPlanningPreviewDto {
  @ApiPropertyOptional() @IsOptional() @IsString()
  learningPathId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString()
  courseId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString()
  unitId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString()
  topicId?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString()
  startDate?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 80 })
  @IsOptional() @IsInt() @Min(1) @Max(80) @Type(() => Number)
  weeklyHours?: number;

  @ApiPropertyOptional({ minimum: 15, maximum: 240 })
  @IsOptional() @IsInt() @Min(15) @Max(240) @Type(() => Number)
  sessionMinutes?: number;
}

export class AcademicPlanningItemDto {
  @IsString() sourceKey!: string;
  @IsString() kind!: 'course' | 'unit' | 'topic';
  @IsString() resourceId!: string;
  @IsString() title!: string;
  @IsString() date!: string;
  @IsString() endDate!: string;
  @IsInt() @Min(1) estimatedMinutes!: number;
  @IsOptional() @IsString()
  goalSourceKey?: string;
  @IsOptional() @IsString()
  deadlineSourceKey?: string;
  @IsOptional()
  metadata?: Record<string, unknown>;
}

export class AcademicPlanningApprovalDto {
  @IsString() proposalId!: string;
  @IsOptional() @IsString()
  expiresAt?: string;
  @IsOptional() @IsString()
  proposalSignature?: string;

  @IsOptional() @IsString()
  learningPathId?: string;
  @IsOptional() @IsString()
  courseId?: string;
  @IsOptional() @IsString()
  unitId?: string;
  @IsOptional() @IsString()
  topicId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AcademicPlanningItemDto)
  items!: AcademicPlanningItemDto[];
}
