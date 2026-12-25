import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Flashcard, Prisma, UserFlashcardProgress } from '@prisma/client';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { AssessmentAnalyticsService } from '#modules/ai-analytics/services/assessment-analytics.service';
import { localDateKey } from './review-timezone.utils';

const DEFAULT_DUE_PAGE_SIZE = 50;
const MAX_DUE_PAGE_SIZE = 100;

@Injectable()
export class FlashcardSchedulingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analyticsService: AssessmentAnalyticsService,
  ) {}

  private getProgressScopeWhere(filters: {
    courseId?: string;
    unitId?: string;
    topicId?: string;
  }): Prisma.UserFlashcardProgressWhereInput {
    if (!filters.courseId && !filters.unitId && !filters.topicId) return {};

    const questionScope: Prisma.QuestionWhereInput[] = [];
    if (filters.topicId) {
      questionScope.push({ topicIds: { has: filters.topicId } });
    }
    if (filters.unitId) {
      questionScope.push({
        OR: [
          { unitId: filters.unitId },
          {
            topicLinks: {
              some: {
                topic: { is: { unitId: filters.unitId } },
              },
            },
          },
        ],
      });
    }
    if (filters.courseId) {
      questionScope.push({
        OR: [
          { courseId: filters.courseId },
          { unit: { is: { courseId: filters.courseId } } },
          {
            topicLinks: {
              some: {
                topic: {
                  is: {
                    unit: { is: { courseId: filters.courseId } },
                  },
                },
              },
            },
          },
        ],
      });
    }

    return {
      flashcard: {
        question: {
          is: {
            AND: [
              ...questionScope,
              { isActive: true },
              {
                questionModerationCase: {
                  is: null,
                },
              },
            ],
          },
        },
      },
    };
  }

  async getCardStats(
    userId: string,
    filters: { courseId?: string; unitId?: string; topicId?: string } = {},
  ): Promise<{
    totalCards: number;
    dueToday: number;
    mastered: number;
    notMastered: number;
    avgEaseFactor: number | null;
    total: number;
    due: number;
    upcoming: number;
    averageInterval: number | null;
  }> {
    const where: Prisma.UserFlashcardProgressWhereInput = {
      userId,
      flashcard: {
        OR: [
          { questionId: null },
          {
            question: {
              is: {
                isActive: true,
                questionModerationCase: { is: null },
              },
            },
          },
        ],
      },
      ...this.getProgressScopeWhere(filters),
    };
    const now = new Date();
    const [aggregate, dueToday, mastered] = await Promise.all([
      this.prisma.userFlashcardProgress.aggregate({
        where,
        _count: { _all: true },
        _avg: { easeFactor: true, interval: true },
      }),
      this.prisma.userFlashcardProgress.count({
        where: { ...where, nextReview: { lte: now } },
      }),
      this.prisma.userFlashcardProgress.count({
        where: {
          ...where,
          correctStreak: { gte: 2 },
          interval: { gte: 30 },
        },
      }),
    ]);
    const totalCards = aggregate._count._all;

    return {
      totalCards,
      dueToday,
      mastered,
      notMastered: totalCards - mastered,
      avgEaseFactor: aggregate._avg.easeFactor,
      total: totalCards,
      due: dueToday,
      upcoming: totalCards - dueToday,
      averageInterval: aggregate._avg.interval,
    };
  }

  async getDueCards(
    userId: string,
    filters: {
      courseId?: string;
      unitId?: string;
      topicId?: string;
      limit?: number;
      cursor?: string;
    } = {},
  ): Promise<{
    items: Array<UserFlashcardProgress & { flashcard: Flashcard }>;
    nextCursor: string | null;
  }> {
    const limit = filters.limit ?? DEFAULT_DUE_PAGE_SIZE;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_DUE_PAGE_SIZE
    ) {
      throw new BadRequestException(
        `Due-card page size must be between 1 and ${MAX_DUE_PAGE_SIZE}`,
      );
    }

    const cursor = this.decodeDueCursor(filters.cursor);
    const now = new Date();
    const cards = await this.prisma.userFlashcardProgress.findMany({
      where: {
        userId,
        flashcard: {
          OR: [
            { questionId: null },
            {
              question: {
                is: {
                  isActive: true,
                  questionModerationCase: { is: null },
                },
              },
            },
          ],
        },
        nextReview: { lte: now },
        ...this.getProgressScopeWhere(filters),
        ...(cursor
          ? {
              OR: [
                { nextReview: { gt: cursor.dueAt } },
                { nextReview: cursor.dueAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      include: { flashcard: true },
      orderBy: [{ nextReview: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    });
    const hasMore = cards.length > limit;
    const items = hasMore ? cards.slice(0, limit) : cards;
    const last = items[items.length - 1];
    return {
      items,
      nextCursor:
        hasMore && last
          ? Buffer.from(
              JSON.stringify({
                dueAt: last.nextReview.toISOString(),
                id: last.id,
              }),
            ).toString('base64url')
          : null,
    };
  }

  private decodeDueCursor(
    cursor?: string,
  ): { dueAt: Date; id: string } | undefined {
    if (cursor === undefined) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException('The due-card cursor is invalid');
    }
    if (
      !value ||
      typeof value !== 'object' ||
      !('dueAt' in value) ||
      typeof value.dueAt !== 'string' ||
      Number.isNaN(new Date(value.dueAt).getTime()) ||
      !('id' in value) ||
      typeof value.id !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.id)
    ) {
      throw new BadRequestException('The due-card cursor is invalid');
    }
    return { dueAt: new Date(value.dueAt), id: value.id };
  }

  async getDeckStats(
    userId: string,
    scopes: Array<{ courseId: string; unitId: string }>,
    topicId?: string,
  ): Promise<
    Array<{
      courseId: string;
      unitId: string;
      stats: Awaited<ReturnType<FlashcardSchedulingService['getCardStats']>>;
    }>
  > {
    const uniqueScopes = Array.from(
      new Map(
        scopes.map((scope) => [
          `${scope.courseId}:${scope.unitId}`,
          scope,
        ]),
      ).values(),
    );
    if (uniqueScopes.length > 100) {
      throw new BadRequestException(
        'At most 100 flashcard deck scopes can be requested at once',
      );
    }
    if (uniqueScopes.length === 0) return [];

    const scopeValues = Prisma.join(
      uniqueScopes.map(
        (scope) => Prisma.sql`(${scope.unitId}, ${scope.courseId})`,
      ),
    );
    const topicFilter = topicId
      ? Prisma.sql`AND question."topic_ids" @> ARRAY[${topicId}]::text[]`
      : Prisma.empty;
    const now = new Date();
    const rows = await this.prisma.$queryRaw<
      Array<{
        unitId: string;
        totalCards: number | bigint;
        dueToday: number | bigint;
        mastered: number | bigint;
        avgEaseFactor: number | null;
        averageInterval: number | null;
      }>
    >(Prisma.sql`
      WITH requested_scope("unit_id", "course_id") AS (
        VALUES ${scopeValues}
      ),
      scoped_progress AS (
        SELECT DISTINCT
          progress."id" AS "progress_id",
          scope."unit_id",
          progress."ease_factor",
          progress."interval",
          progress."correct_streak",
          progress."next_review"
        FROM "user_flashcard_progress" AS progress
        JOIN "flashcards" AS flashcard
          ON flashcard."id" = progress."flashcard_id"
        JOIN "questions" AS question
          ON question."id" = flashcard."question_id"
        JOIN requested_scope AS scope
          ON (
            question."unit_id" = scope."unit_id"
            OR EXISTS (
              SELECT 1
              FROM "question_topics" AS question_topic
              JOIN "topics" AS topic
                ON topic."id" = question_topic."topic_id"
              WHERE question_topic."question_id" = question."id"
                AND topic."unit_id" = scope."unit_id"
            )
          )
          AND (
            question."course_id" = scope."course_id"
            OR EXISTS (
              SELECT 1
              FROM "units" AS direct_unit
              WHERE direct_unit."id" = question."unit_id"
                AND direct_unit."course_id" = scope."course_id"
            )
            OR EXISTS (
              SELECT 1
              FROM "question_topics" AS question_topic
              JOIN "topics" AS topic
                ON topic."id" = question_topic."topic_id"
              JOIN "units" AS topic_unit
                ON topic_unit."id" = topic."unit_id"
              WHERE question_topic."question_id" = question."id"
                AND topic_unit."course_id" = scope."course_id"
            )
          )
        WHERE progress."user_id" = ${userId}
          AND question."is_active" = TRUE
          AND NOT EXISTS (
            SELECT 1
            FROM "question_moderation_cases" AS moderation
            WHERE moderation."question_id" = question."id"
          )
          ${topicFilter}
      )
      SELECT
        "unit_id" AS "unitId",
        COUNT(*)::integer AS "totalCards",
        COUNT(*) FILTER (WHERE "next_review" <= ${now})::integer AS "dueToday",
        COUNT(*) FILTER (
          WHERE "correct_streak" >= 2 AND "interval" >= 30
        )::integer AS "mastered",
        AVG("ease_factor")::double precision AS "avgEaseFactor",
        AVG("interval")::double precision AS "averageInterval"
      FROM scoped_progress
      GROUP BY "unit_id"
    `);
    const statsByUnit = new Map(rows.map((row) => [row.unitId, row]));

    return uniqueScopes.map((scope) => {
      const row = statsByUnit.get(scope.unitId);
      const totalCards = Number(row?.totalCards ?? 0);
      const dueToday = Number(row?.dueToday ?? 0);
      const mastered = Number(row?.mastered ?? 0);
      return {
        ...scope,
        stats: {
          totalCards,
          dueToday,
          mastered,
          notMastered: totalCards - mastered,
          avgEaseFactor: row?.avgEaseFactor ?? null,
          total: totalCards,
          due: dueToday,
          upcoming: totalCards - dueToday,
          averageInterval: row?.averageInterval ?? null,
        },
      };
    });
  }

  /**
   * Get high-risk/struggling topic recommendations based on flashcard performance.
   */
  async getHighRiskTopics(userId: string, limit: number = 5) {
    return this.analyticsService.getFocusRecommendations(userId, limit);
  }

  async getScheduledReviews(
    userId: string,
    startDate: Date,
    endDate: Date,
    filters: { courseId?: string; unitId?: string; topicId?: string } = {},
  ): Promise<
    Array<{
      date: string;
      title: string;
      description: string;
      count: number;
      courseId: string | null;
      unitId: string | null;
      topicId: string | null;
    }>
  > {
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate < startDate
    ) {
      throw new BadRequestException('A valid review date range is required');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!user) throw new NotFoundException('User not found');
    const preferences =
      user.preferences &&
      typeof user.preferences === 'object' &&
      !Array.isArray(user.preferences)
        ? user.preferences
        : {};
    const settings =
      'spacedRepetition' in preferences &&
      preferences.spacedRepetition &&
      typeof preferences.spacedRepetition === 'object' &&
      !Array.isArray(preferences.spacedRepetition)
        ? preferences.spacedRepetition
        : {};
    const candidateTimeZone =
      'timeZone' in settings && typeof settings.timeZone === 'string'
        ? settings.timeZone
        : 'Africa/Nairobi';
    let timeZone = 'Africa/Nairobi';
    try {
      new Intl.DateTimeFormat('en-US', {
        timeZone: candidateTimeZone,
      }).format();
      timeZone = candidateTimeZone;
    } catch {
      throw new BadRequestException(
        'Your saved review time zone is invalid; update your review settings',
      );
    }

    const [progressCards, topics] = await Promise.all([
      this.prisma.userFlashcardProgress.findMany({
        where: {
          userId,
          nextReview: { lte: endDate },
          flashcard: {
            OR: [
              { questionId: null },
              {
                question: {
                  is: {
                    isActive: true,
                    questionModerationCase: { is: null },
                  },
                },
              },
            ],
          },
          ...this.getProgressScopeWhere(filters),
        },
        select: {
          nextReview: true,
          flashcard: {
            select: {
              question: {
                select: {
                  topicIds: true,
                  course: { select: { id: true, name: true } },
                  unit: {
                    select: {
                      id: true,
                      name: true,
                      course: { select: { id: true, name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.topic.findMany({
        select: { id: true, name: true },
      }),
    ]);
    const topicNames = new Map(topics.map((topic) => [topic.id, topic.name]));
    const startDay = localDateKey(startDate, timeZone);
    const groups = new Map<
      string,
      {
        date: string;
        title: string;
        description: string;
        count: number;
        courseId: string | null;
        unitId: string | null;
        topicId: string | null;
      }
    >();

    for (const progress of progressCards) {
      const question = progress.flashcard.question;
      const topicId = question?.topicIds[0] ?? null;
      const topicName = topicId ? topicNames.get(topicId) : undefined;
      const course = question?.course ?? question?.unit?.course;
      const unitId = question?.unit?.id ?? null;
      const reviewDay = localDateKey(progress.nextReview, timeZone);
      const date = reviewDay < startDay ? startDay : reviewDay;
      const key = `${date}:${course?.id ?? 'general'}:${unitId ?? 'general'}:${topicId ?? 'general'}`;
      const existing = groups.get(key);
      if (existing) {
        existing.count += 1;
        existing.title = `Review ${existing.count} ${existing.count === 1 ? 'card' : 'cards'}${topicName ? `: ${topicName}` : ''}`;
      } else {
        const title = `Review 1 card${topicName ? `: ${topicName}` : ''}`;
        groups.set(key, {
          date,
          title,
          description: course?.name
            ? `Spaced repetition review for ${course.name}`
            : 'Spaced repetition review',
          count: 1,
          courseId: course?.id ?? null,
          unitId,
          topicId,
        });
      }
    }

    return Array.from(groups.values()).sort((left, right) =>
      left.date.localeCompare(right.date),
    );
  }
}
