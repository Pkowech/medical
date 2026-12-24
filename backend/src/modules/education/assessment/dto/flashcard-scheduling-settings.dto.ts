import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class FlashcardSchedulingSettingsDto {
  @IsOptional()
  @IsIn(['sm2', 'fsrs'])
  algorithm?: 'sm2' | 'fsrs';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timeZone?: string;
}
