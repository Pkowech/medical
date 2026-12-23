// FEED-002: Instructor Override Authority
// Instructors can hide, mark irrelevant, or update explanations for questions.
// All actions are audit-logged and affected students are notified.

import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { NotificationPriority } from '@prisma/client';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { RedisService } from '#infrastructure/redis/redis.service';
import { getErrorMessage } from '#common/utils/error.utils';
import { createQuestionVersion } from '#common/utils/question-version.utils';

export type OverrideAction = 'hide' | 'mark_irrelevant' | 'update_explanation';

export interface ApplyOverrideDto {
  instructorId: string;
  questionId: string;
  action: OverrideAction;
  reason?: string;
  newExplanation?: string;
}

@Injectable()
export class InstructorOverrideService {
  private readonly logger = new Logger(InstructorOverrideService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  async applyOverride(dto: ApplyOverrideDto): Promise<void> {
    const question = await this.prisma.question.findUnique({
      where: { id: dto.questionId },
      select: {
        unitId: true,
        topicIds: true,
        quizQuestions: { select: { quizId: true } },
      },
    });
    if (!question) {
      throw new NotFoundException(`Question ${dto.questionId} not found`);
    }

    await this.prisma.$transaction(async (tx) => {
      if (dto.action !== 'mark_irrelevant') {
        const quizIds = [
          ...new Set(question.quizQuestions.map(({ quizId }) => quizId)),
        ].sort();
        for (const quizId of quizIds) {
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM quizzes WHERE id = ${quizId} FOR UPDATE
          `;
        }
        const attempts = quizIds.length
          ? await tx.quizAttempt.count({
              where: { quizId: { in: quizIds } },
            })
          : 0;
        if (attempts > 0) {
          throw new ConflictException(
            'Questions used by attempted quizzes cannot be changed; create a new quiz version instead',
          );
        }
      }

      await tx.instructorOverride.create({
        data: {
          instructorId: dto.instructorId,
          questionId: dto.questionId,
          action: dto.action,
          reason: dto.reason,
        },
      });

      switch (dto.action) {
        case 'hide':
          await tx.question.update({
            where: { id: dto.questionId },
            data: { isActive: false },
          });
          break;

        case 'mark_irrelevant':
          await tx.question.update({
            where: { id: dto.questionId },
            data: {
              metadata: {
                irrelevant: true,
                markedAt: new Date().toISOString(),
              },
            },
          });
          break;

        case 'update_explanation':
          if (dto.newExplanation) {
            await tx.question.update({
              where: { id: dto.questionId },
              data: { explanation: dto.newExplanation },
            });
            await createQuestionVersion(
              tx,
              dto.questionId,
              dto.instructorId,
              'Instructor updated the explanation',
            );
          }
          break;
      }
    });

    if (dto.action === 'hide') {
      await this.notifyAffectedStudents(
        dto.questionId,
        'removed from the question bank',
      );
    } else if (dto.action === 'update_explanation' && dto.newExplanation) {
      await this.notifyAffectedStudents(
        dto.questionId,
        'had its explanation updated by an instructor',
      );
    }

    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('unit:*:questions:v2'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v2'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      this.redisService.delPattern('unit_quiz:*'),
      ...(question?.unitId
        ? [
            this.redisService.del(`unit:${question.unitId}:questions:v2`),
            this.redisService.del(`unit_quiz:${question.unitId}`),
          ]
        : []),
      ...(question?.topicIds ?? []).map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
      ...(question?.quizQuestions ?? []).map(({ quizId }) =>
        this.redisService.del(`quiz:${quizId}`),
      ),
    ]);

    this.logger.log(
      `Instructor ${dto.instructorId} applied "${dto.action}" to question ${dto.questionId}.`,
    );
  }

  /**
   * Notify students who answered this question that it was modified.
   */
  private async notifyAffectedStudents(
    questionId: string,
    actionDescription: string,
  ): Promise<void> {
    try {
      const affectedUsers = await this.prisma.userResponse.findMany({
        where: { questionId },
        select: { userId: true },
        distinct: ['userId'],
        take: 100, // Cap to avoid mass notifications
      });

      for (const { userId } of affectedUsers) {
        await this.prisma.notification.create({
          data: {
            userId,
            message: `A question you previously answered has been ${actionDescription}. Your past score is unaffected.`,
            type: 'instructor_override',
            priority: NotificationPriority.low,
            metadata: { questionId },
          },
        });
      }
    } catch (error) {
      this.logger.error(`Failed to notify students: ${getErrorMessage(error)}`);
    }
  }

  async getOverridesForQuestion(questionId: string) {
    return this.prisma.instructorOverride.findMany({
      where: { questionId },
      orderBy: { appliedAt: 'desc' },
    });
  }
}
