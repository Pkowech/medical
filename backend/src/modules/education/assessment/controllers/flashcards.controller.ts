import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  ParseUUIDPipe,
  ForbiddenException,
  Query,
  BadRequestException,
  Patch,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { FlashcardsService } from '../services/flashcards.service';
import { FlashcardSchedulingService } from '../services/flashcard-scheduling.service';
import { FlashcardSyncService } from '../services/flashcard-sync.service';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { CurrentUser } from '#common/decorators/current-user.decorator';
import { Role } from '#modules/auth/constants/role.constants';
import { getUserPrimaryRole } from '#common/utils/role.util';
import { CreateFlashcardDto } from '#common/dto';
import { FlashcardSchedulingSettingsDto } from '../dto/flashcard-scheduling-settings.dto';

@Controller('flashcards')
@UseGuards(JwtAuthGuard)
export class FlashcardsController {
  constructor(
    private readonly flashcardsService: FlashcardsService,
    private readonly schedulingService: FlashcardSchedulingService,
    private readonly syncService: FlashcardSyncService,
  ) {}

  @Post('create')
  async createFlashcard(
    @Body() dto: CreateFlashcardDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.flashcardsService.createFlashcard(currentUser.id, dto);
  }

  @Post('sessions')
  async startReviewSession(
    @Body() body: { mode?: string; courseId?: string; unitId?: string; topicId?: string },
    @CurrentUser() currentUser: User,
  ) {
    return this.flashcardsService.startReviewSession(currentUser.id, body);
  }

  @Get('settings/me')
  async getMySchedulingSettings(@CurrentUser() currentUser: User) {
    return this.flashcardsService.getReviewSettings(currentUser.id);
  }

  @Patch('settings/me')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async updateMySchedulingSettings(
    @Body() body: FlashcardSchedulingSettingsDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.flashcardsService.updateReviewSettings(
      currentUser.id,
      body,
    );
  }

  @Post('sessions/:sessionId/complete')
  async completeReviewSession(
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() body: { cardsShown?: number; cardsReviewed?: number },
    @CurrentUser() currentUser: User,
  ) {
    return this.flashcardsService.completeReviewSession(currentUser.id, sessionId, body);
  }

  @Get('due/me')
  async getMyDueCards(
    @Query('courseId') courseId: string | undefined,
    @Query('unitId') unitId: string | undefined,
    @Query('topicId') topicId: string | undefined,
    @CurrentUser() currentUser: User,
  ) {
    return this.schedulingService.getDueCards(currentUser.id, {
      courseId,
      unitId,
      topicId,
    });
  }

  @Get('due/:userId')
  async getDueCards(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query('courseId') courseId: string | undefined,
    @Query('unitId') unitId: string | undefined,
    @Query('topicId') topicId: string | undefined,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanAccessUser(currentUser, userId);
    return this.schedulingService.getDueCards(userId, {
      courseId,
      unitId,
      topicId,
    });
  }

  @Get('schedule/:userId')
  async getScheduledReviews(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('courseId') courseId: string | undefined,
    @Query('unitId') unitId: string | undefined,
    @Query('topicId') topicId: string | undefined,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanAccessUser(currentUser, userId);
    return this.schedulingService.getScheduledReviews(
      userId,
      new Date(startDate),
      new Date(endDate),
      { courseId, unitId, topicId },
    );
  }

  @Post('update/:cardId')
  async updateCard(
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body('quality') quality: number,
    @Body('idempotencyKey') idempotencyKey: string,
    @CurrentUser() currentUser: User,
  ) {
    if (!Number.isInteger(quality) || quality < 0 || quality > 5) {
      throw new BadRequestException('quality must be an integer between 0 and 5');
    }
    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 200
    ) {
      throw new BadRequestException(
        'idempotencyKey is required and must be at most 200 characters.',
      );
    }
    return this.flashcardsService.updateCard(
      cardId,
      quality,
      currentUser.id,
      idempotencyKey,
    );
  }

  @Get('overview/me')
  async getMyCardStats(
    @Query('courseId') courseId: string | undefined,
    @Query('unitId') unitId: string | undefined,
    @Query('topicId') topicId: string | undefined,
    @CurrentUser() currentUser: User,
  ) {
    return this.schedulingService.getCardStats(currentUser.id, {
      courseId,
      unitId,
      topicId,
    });
  }

  @Get('overview/:userId')
  async getCardStats(
    @Param('userId') userId: string,
    @Query('courseId') courseId: string | undefined,
    @Query('unitId') unitId: string | undefined,
    @Query('topicId') topicId: string | undefined,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanAccessUser(currentUser, userId);
    return this.schedulingService.getCardStats(userId, {
      courseId,
      unitId,
      topicId,
    });
  }

  @Get('high-risk-topics/:userId')
  async getHighRiskTopics(
    @Param('userId') userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanAccessUser(currentUser, userId);
    return this.schedulingService.getHighRiskTopics(userId);
  }

  @Post('sync/:userId')
  async syncCards(
    @Param('userId') userId: string,
    @Body('cards') cards: any[],
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanAccessUser(currentUser, userId);
    return this.syncService.syncCards(userId, cards);
  }

  private assertCanAccessUser(
    currentUser: User,
    requestedUserId: string,
  ): void {
    if (
      currentUser.id !== requestedUserId &&
      getUserPrimaryRole(currentUser) !== Role.admin
    ) {
      throw new ForbiddenException('You can only access your own flashcards');
    }
  }
}
