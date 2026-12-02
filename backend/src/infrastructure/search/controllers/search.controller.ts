// src/modules/search/controllers/search.controller.ts
import {
  Controller,
  Post,
  Body,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiBody,
} from '@nestjs/swagger';
import { SearchService } from '../services/search.service';
import { SearchQueryDto, SearchResponseDto } from '#common/dto/search.dto';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { User } from '#common/decorators/user.decorator';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Search published and authorized content',
    description: 'Search across courses, materials, units, topics, and quizzes',
  })
  @ApiBody({ type: SearchQueryDto })
  @ApiResponse({
    status: 200,
    description: 'Search results returned successfully',
    type: () => SearchResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid search parameters' })
  @ApiResponse({ status: 500, description: 'Search service unavailable' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async search(
    @Body() queryDto: SearchQueryDto,
    @User('id') userId: string,
  ): Promise<SearchResponseDto> {
    if (!queryDto.query?.trim()) {
      throw new BadRequestException('Search query is required');
    }

    return this.searchService.search(queryDto, userId);
  }
}
