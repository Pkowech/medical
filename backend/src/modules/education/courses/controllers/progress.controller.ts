import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Request,
  ParseUUIDPipe,
  Headers,
  Query,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { User } from '@prisma/client';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { Role } from '#modules/auth/constants/role.constants';
import { getUserPrimaryRole } from '#common/utils/role.util';
import { CurrentUser } from '#common/decorators/current-user.decorator';
import { ProgressService } from '../services/progress.service';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { AssessmentAnalyticsService } from '../../../ai-analytics/services/assessment-analytics.service';
import { StudyService } from '../services/study.service';

type WeeklyStudyTimeRow = { date: string; minutes: number };
type WeeklyStudyTimeState = 'available' | 'empty' | 'unavailable' | 'partial';

const normalizeWeeklyStudyTime = (
  value: unknown,
): { rows: WeeklyStudyTimeRow[] | null; state: WeeklyStudyTimeState } => {
  if (!Array.isArray(value) || value.length === 0) {
    return { rows: null, state: 'unavailable' };
  }

  const rows = new Map<string, number>();
  const duplicateDates = new Set<string>();
  let malformedRows = 0;
  for (const candidate of value) {
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      Array.isArray(candidate)
    ) {
      malformedRows += 1;
      continue;
    }

    const row = candidate as Record<string, unknown>;
    const date = row.date;
    const minutes = row.minutes;
    if (
      typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isSafeInteger(Date.parse(`${date}T00:00:00.000Z`)) ||
      new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date ||
      typeof minutes !== 'number' ||
      !Number.isSafeInteger(minutes) ||
      minutes < 0
    ) {
      malformedRows += 1;
      continue;
    }
    if (rows.has(date)) {
      rows.delete(date);
      duplicateDates.add(date);
      malformedRows += 1;
      continue;
    }
    if (!duplicateDates.has(date)) rows.set(date, minutes);
  }

  const normalizedRows = [...rows.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, minutes]) => ({ date, minutes }));
  const consecutive =
    normalizedRows.length === 7 &&
    normalizedRows.every((row, index) => {
      if (index === 0) return true;
      const current = Date.parse(`${row.date}T00:00:00.000Z`);
      const previous = Date.parse(
        `${normalizedRows[index - 1].date}T00:00:00.000Z`,
      );
      return current - previous === 86_400_000;
    });

  if (malformedRows > 0 || !consecutive) {
    return {
      rows: normalizedRows.length > 0 ? normalizedRows : null,
      state: normalizedRows.length > 0 ? 'partial' : 'unavailable',
    };
  }

  return {
    rows: normalizedRows,
    state: normalizedRows.some((row) => row.minutes > 0) ? 'available' : 'empty',
  };
};

@ApiTags('Progress')
@Controller('progress')
@UseGuards(JwtAuthGuard)
export class ProgressController {
  constructor(
    private readonly progressService: ProgressService,
    private readonly assessmentAnalyticsService: AssessmentAnalyticsService,
    private readonly studyService: StudyService,
  ) {}

  private parseClientTimestamp(value?: string): bigint | undefined {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value)) {
      throw new BadRequestException(
        'X-Client-Timestamp must be epoch milliseconds.',
      );
    }
    return BigInt(value);
  }

  private parseExpectedRevision(value?: string): number {
    if (value === undefined || !/^\d+$/.test(value)) {
      throw new BadRequestException(
        'X-Expected-Revision is required and must be a non-negative integer.',
      );
    }
    const revision = Number(value);
    if (!Number.isSafeInteger(revision)) {
      throw new BadRequestException(
        'X-Expected-Revision must be a safe integer.',
      );
    }
    return revision;
  }

  private parseTrendRangeDays(value?: string): 30 | 90 | 365 {
    if (value === undefined) return 365;
    switch (value) {
      case '30':
        return 30;
      case '90':
        return 90;
      case '365':
        return 365;
      default:
        throw new BadRequestException(
          'rangeDays must be one of 30, 90, or 365.',
        );
    }
  }

  private assertCanReadUserProgress(
    currentUser: User,
    requestedUserId: string,
  ): void {
    if (
      currentUser.id !== requestedUserId &&
      getUserPrimaryRole(currentUser) !== Role.admin
    ) {
      throw new ForbiddenException('You can only access your own progress');
    }
  }

  @Get('dashboard/:userId')
  @ApiOperation({
    summary: 'Get aggregated study dashboard data to reduce HTTP round-trips',
  })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiQuery({
    name: 'rangeDays',
    required: false,
    enum: [30, 90, 365],
    description: 'UTC reporting window for completed assessment attempts.',
  })
  @ApiQuery({
    name: 'courseId',
    required: false,
    description: 'Restrict assessment trends to one course.',
  })
  @ApiResponse({ status: 200, description: 'Aggregated dashboard data' })
  async getDashboardData(
    @Param('userId') userIdParam: string,
    @CurrentUser() currentUser: User,
    @Query('rangeDays') rangeDaysParam?: string,
    @Query('courseId', new ParseUUIDPipe({ optional: true }))
    courseId?: string,
  ) {
    const userId = userIdParam === 'me' ? currentUser.id : userIdParam;
    this.assertCanReadUserProgress(currentUser, userId);
    const rangeDays = this.parseTrendRangeDays(rangeDaysParam);

    // Fetch all components with individual error handling to ensure resilience
    // If one service (e.g. gRPC analytics) is down, we still want to show the rest
    const [
      overviewResult,
      coursesResult,
      assessmentTrendsResult,
      enrolledUnitsResult,
      activitiesResult,
      peerComparisonResult,
      streaksResult,
      deadlinesResult,
      dueReviewsResult,
      achievementsResult,
    ] = await Promise.allSettled([
      this.progressService.getUserOverallProgress(userId),
      this.progressService.getCourseProgress(userId),
      this.progressService.getAssessmentTrends(userId, rangeDays, courseId),
      this.progressService.getEnrolledUnitsDashboard(userId),
      courseId
        ? this.progressService.getUserActivitiesForCourse(userId, courseId)
        : this.progressService.getUserActivities(userId),
      this.progressService.getPeerComparison(userId),
      this.progressService.getUserStreaks(userId),
      this.studyService.getDeadlines(userId),
      this.studyService.getDueReviews(userId),
      this.progressService.getUserAchievements(userId),
    ]);

    const listState = (
      result: PromiseSettledResult<unknown[]>,
    ): 'available' | 'empty' | 'unavailable' => {
      if (result.status === 'rejected' || !Array.isArray(result.value)) {
        return 'unavailable';
      }
      return result.value.length === 0 ? 'empty' : 'available';
    };
    const nullableState = (
      result: PromiseSettledResult<unknown>,
    ): 'available' | 'empty' | 'unavailable' =>
      result.status === 'rejected'
        ? 'unavailable'
        : result.value == null
          ? 'empty'
          : 'available';
    const overviewStats =
      overviewResult.status === 'fulfilled'
        ? overviewResult.value?.stats
        : undefined;
    const weeklyStudyTime = normalizeWeeklyStudyTime(
      overviewStats?.weeklyStudyTime,
    );
    const assessmentTrends =
      assessmentTrendsResult.status === 'fulfilled'
        ? assessmentTrendsResult.value
        : null;
    const assessmentTrendsState =
      assessmentTrendsResult.status === 'rejected' ||
      !Array.isArray(assessmentTrends)
        ? 'unavailable'
        : assessmentTrends.length > 0
          ? 'available'
          : 'empty';
    const activityPayload: unknown =
      activitiesResult.status === 'fulfilled' ? activitiesResult.value : null;
    const activityEnvelope =
      typeof activityPayload === 'object' &&
      activityPayload !== null &&
      !Array.isArray(activityPayload)
        ? (activityPayload as Record<string, unknown>)
        : null;
    const activities =
      Array.isArray(activityPayload)
        ? activityPayload
        : Array.isArray(activityEnvelope?.activities)
          ? activityEnvelope.activities
          : null;
    const activityState =
      activitiesResult.status === 'rejected' || activities === null
        ? 'unavailable'
        : activityEnvelope?.isPartial === true
          ? 'partial'
          : activities.length > 0
            ? 'available'
            : 'empty';
    const coursesState =
      coursesResult.status === 'rejected' || !Array.isArray(coursesResult.value)
        ? 'unavailable'
        : coursesResult.value.length === 0
          ? 'empty'
          : coursesResult.value.some(
                (course) =>
                  course.progressState === 'unavailable' ||
                  course.lastAccessedAtState === 'unavailable' ||
                  (course.progressState !== 'empty' &&
                    (typeof course.progressPercentage !== 'number' ||
                      !Number.isFinite(course.progressPercentage))),
              )
            ? 'partial'
            : 'available';
    const sectionStates = {
      overview:
        overviewResult.status === 'fulfilled' && overviewStats
          ? 'available'
          : 'unavailable',
      courses: coursesState,
      enrolledUnits: listState(enrolledUnitsResult),
      activities: activityState,
      assessmentTrends: assessmentTrendsState,
      studyTime:
        overviewStats &&
        typeof overviewStats.totalStudyTime === 'number' &&
        Number.isFinite(overviewStats.totalStudyTime)
          ? overviewStats.totalStudyTime > 0
            ? 'available'
            : 'empty'
          : 'unavailable',
      weeklyStudyTime: weeklyStudyTime.state,
      achievements: listState(achievementsResult),
      peerComparison: nullableState(peerComparisonResult),
      streaks:
        streaksResult.status === 'rejected' || !streaksResult.value
          ? 'unavailable'
          : streaksResult.value.currentStreak === 0 &&
              streaksResult.value.lastActivityDate === null
            ? 'empty'
            : 'available',
      deadlines: listState(deadlinesResult),
      dueReviews: listState(dueReviewsResult),
    } as const;
    const unavailableSections = Object.entries(sectionStates)
      .filter(([, state]) => state === 'unavailable')
      .map(([section]) => section);
    const partialSections = Object.entries(sectionStates)
      .filter(([, state]) => state === 'partial')
      .map(([section]) => section);
    const allCollectionSectionsEmpty = [
      sectionStates.courses,
      sectionStates.enrolledUnits,
      sectionStates.activities,
      sectionStates.achievements,
      sectionStates.deadlines,
      sectionStates.dueReviews,
    ].every((state) => state === 'empty');
    const dashboardHasSummaryData =
      (overviewStats?.totalCourses ?? 0) > 0 ||
      (overviewStats?.totalStudyTime ?? 0) > 0 ||
      assessmentTrendsState === 'available' ||
      (streaksResult.status === 'fulfilled' &&
        (streaksResult.value?.currentStreak ?? 0) > 0);
    const status =
      unavailableSections.length === Object.keys(sectionStates).length
        ? 'unavailable'
        : unavailableSections.length > 0 || partialSections.length > 0
          ? 'partial'
          : allCollectionSectionsEmpty && !dashboardHasSummaryData
            ? 'empty'
            : 'available';

    return {
      status,
      sectionStates,
      partialSections,
      overview:
        overviewResult.status === 'fulfilled' &&
        overviewResult.value &&
        typeof overviewResult.value === 'object' &&
        overviewStats &&
        typeof overviewStats === 'object'
          ? {
              ...overviewResult.value,
              stats: {
                ...overviewStats,
                weeklyStudyTime: weeklyStudyTime.rows,
              },
            }
          : overviewResult.status === 'fulfilled'
            ? overviewResult.value
            : null,
      courses: coursesResult.status === 'fulfilled' ? coursesResult.value : [],
      enrolledUnits:
        enrolledUnitsResult.status === 'fulfilled'
          ? enrolledUnitsResult.value
          : [],
      activities: activities ?? [],
      assessmentTrends:
        assessmentTrendsResult.status === 'fulfilled' &&
        Array.isArray(assessmentTrendsResult.value)
          ? assessmentTrendsResult.value
          : null,
      assessmentRangeDays: rangeDays,
      weeklyStudyTime:
        weeklyStudyTime.state !== 'unavailable' ? weeklyStudyTime.rows : null,
      achievements:
        achievementsResult.status === 'fulfilled'
          ? achievementsResult.value
          : [],
      peerComparison:
        peerComparisonResult.status === 'fulfilled'
          ? peerComparisonResult.value
          : null,
      streaks:
        streaksResult.status === 'fulfilled' ? streaksResult.value : null,
      deadlines:
        deadlinesResult.status === 'fulfilled' ? deadlinesResult.value : [],
      dueReviews:
        dueReviewsResult.status === 'fulfilled' ? dueReviewsResult.value : [],
      unavailableSections,
    };
  }

  @Get('overview/:userId')
  @ApiOperation({ summary: 'Get user progress overview across all units' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({
    status: 200,
    description: 'Progress overview retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getProgressOverview(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    // Return the full overall progress object (includes stats, streaks, enrollments)
    return this.progressService.getUserOverallProgress(userId);
  }

  @Get('me')
  @ApiOperation({ summary: 'Get progress for the authenticated user' })
  @ApiResponse({
    status: 200,
    description: 'User progress retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getMyProgress(@Request() req: any) {
    return this.progressService.getUserOverallProgress(req.user.id);
  }

  @Get('courses/:userId')
  @ApiOperation({ summary: 'Get course progress for a specific user' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({
    status: 200,
    description: 'Course progress retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getCourseProgress(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    return this.progressService.getCourseProgress(userId);
  }

  @Get('courses/:courseId/detailed')
  @ApiOperation({
    summary: 'Get detailed progress for a specific course (current user)',
  })
  @ApiParam({ name: 'courseId', description: 'Course ID' })
  @ApiResponse({
    status: 200,
    description: 'Detailed course progress retrieved successfully',
  })
  async getDetailedCourseProgress(
    @Request() req: any,
    @Param('courseId', ParseUUIDPipe) courseId: string,
  ) {
    return this.progressService.getUserProgress(req.user.id, courseId);
  }

  @Get('activities')
  @ApiOperation({ summary: 'Get recent user activities' })
  @ApiResponse({
    status: 200,
    description: 'User activities retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getUserActivities(@Request() req: any) {
    return this.progressService.getUserActivities(req.user.id);
  }

  @Get('achievements')
  @ApiOperation({ summary: 'Get user achievements' })
  @ApiResponse({
    status: 200,
    description: 'User achievements retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  getUserAchievements(@CurrentUser() currentUser: User) {
    return this.progressService.getUserAchievements(currentUser.id);
  }

  @Get('peer-comparison/:userId')
  @ApiOperation({ summary: 'Get peer comparison and analytics for user' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({
    status: 200,
    description: 'Peer comparison data retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getPeerComparison(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    return this.progressService.getPeerComparison(userId);
  }

  @Post('materials/:materialId/read')
  @ApiOperation({
    summary: 'Mark a material as read for the authenticated user',
  })
  @ApiParam({ name: 'materialId', description: 'Material ID' })
  @ApiResponse({
    status: 201,
    description: 'Material marked as read successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Material not found' })
  @ApiResponse({ status: 409, description: 'Conflict - server has newer data' })
  async markMaterialAsRead(
    @Param('materialId', ParseUUIDPipe) materialId: string,
    @Request() req: any,
    @Headers('X-Client-Timestamp') clientTimestampHeader?: string,
    @Headers('X-Idempotency-Key') idempotencyKey?: string,
    @Headers('X-Expected-Revision') expectedRevisionHeader?: string,
  ) {
    const clientTimestamp = this.parseClientTimestamp(clientTimestampHeader);
    if (clientTimestamp === undefined) {
      throw new BadRequestException(
        'X-Client-Timestamp is required for material progress updates.',
      );
    }
    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 200
    ) {
      throw new BadRequestException(
        'X-Idempotency-Key is required and must be at most 200 characters.',
      );
    }
    const expectedRevision = this.parseExpectedRevision(
      expectedRevisionHeader,
    );
    return this.progressService.markMaterialAsRead(
      req.user.id,
      materialId,
      clientTimestamp,
      idempotencyKey,
      expectedRevision,
    );
  }

  /**
   * Get comprehensive learning analytics for a user
   */
  @Get('learning-insights/:userId')
  @ApiOperation({ summary: 'Get user learning analytics' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({
    status: 200,
    description:
      'Returns detailed learning analytics including quiz scores and unit completions',
  })
  async getUserLearningAnalytics(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    return this.assessmentAnalyticsService.getUserLearningAnalytics(userId);
  }

  /**
   * Get user streak information
   */
  @Get('streaks/:userId')
  @ApiOperation({ summary: 'Get user current and longest streak' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiResponse({
    status: 200,
    description: 'Returns current streak and longest streak data',
    schema: {
      example: {
        userId: 'uuid',
        currentStreak: 5,
        longestStreak: 14,
        lastActivityDate: '2025-01-05T12:00:00Z',
      },
    },
  })
  @ApiResponse({ status: 404, description: 'User not found' })
  async getUserStreaks(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    return this.progressService.getUserStreaks(userId);
  }

  @Get('sync')
  @ApiOperation({ summary: 'Get progress data for synchronization' })
  @ApiQuery({ name: 'userId', description: 'User ID' })
  @ApiResponse({ status: 200, description: 'Progress data retrieved' })
  async getSyncProgress(
    @Query('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: User,
  ) {
    this.assertCanReadUserProgress(currentUser, userId);
    return this.progressService.getProgressByUser(userId);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save progress data from synchronization' })
  @ApiResponse({ status: 200, description: 'Progress saved successfully' })
  async saveSyncProgress(
    @Request() req: any,
    @Body() progress: any,
    @Headers('X-Client-Timestamp') clientTimestampHeader?: string,
    @Headers('X-Idempotency-Key') idempotencyKeyHeader?: string,
  ) {
    const clientTimestamp = this.parseClientTimestamp(clientTimestampHeader);
    if (clientTimestamp === undefined) {
      throw new BadRequestException(
        'X-Client-Timestamp is required for progress synchronization.',
      );
    }

    const idempotencyKey =
      idempotencyKeyHeader ?? progress?.idempotencyKey;
    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 200
    ) {
      throw new BadRequestException(
        'X-Idempotency-Key is required and must be at most 200 characters.',
      );
    }
    const expectedRevision = progress?.expectedRevision;
    if (
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      throw new BadRequestException(
        'expectedRevision is required and must be a non-negative safe integer.',
      );
    }

    if (
      progress.courseId ||
      progress.unitId ||
      progress.materialId ||
      progress.topicId
    ) {
      return this.progressService.updateUnitMaterialTopicProgress(req.user.id, {
        ...progress,
        status: progress.status || 'completed',
        progressPercentage: progress.progressPercentage ?? 100,
        timeSpent: progress.timeSpentMinutes ?? progress.timeSpent ?? 0,
        clientTimestamp,
        idempotencyKey,
        expectedRevision,
      });
    }
    return { success: true, count: 0 };
  }
}
