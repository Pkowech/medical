import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { LearningPathType, FocusContext } from '@prisma/client';

export interface TopicScore {
  topicId: string;
  topicName: string;
  rawScore: number | null;
  weight: number;
  weightedScore: number;
  focusContext: FocusContext;
  evidenceCount: number;
  lastAssessedAt: Date | null;
  evidenceType: 'none' | 'formative' | 'timed_practice' | 'mock' | 'historical_paper';
  assessedQuestions: number;
  sampleSize: number;
  evidenceStatus: 'no_evidence' | 'insufficient_evidence' | 'low_performance' | 'stable' | 'improving' | 'declining';
  missingEvidence: boolean;
  confidenceLimitations: string;
}

export interface BoardReadinessResult {
  learningPathId: string;
  learningPathTitle: string;
  pathType: LearningPathType;
  readinessScore: number; // 0-100 weighted average
  topicBreakdown: TopicScore[];
  totalWeight: number;
  assessedAt: Date;
  assessedWeight: number;
  coveragePercentage: number;
  insufficientEvidence: boolean;
  confidence: number;
  explanation: string;
}

@Injectable()
export class BlueprintService {
  private readonly logger = new Logger(BlueprintService.name);

  constructor(private readonly prisma: PrismaService) {}

  private classifyEvidence(attempt: {
    timeTaken?: number | null;
    quiz?: {
      timeLimit?: number | null;
      examPaper?: { paperType: string } | null;
    };
  }): 'formative' | 'timed_practice' | 'mock' | 'historical_paper' {
    const paperType = attempt.quiz?.examPaper?.paperType;
    if (paperType === 'mock') return 'mock';
    if (
      paperType === 'board' ||
      paperType === 'cat' ||
      paperType === 'end_of_semester' ||
      paperType === 'end_of_year'
    ) {
      return 'historical_paper';
    }
    if (
      (attempt.quiz?.timeLimit && attempt.quiz.timeLimit > 0) ||
      (attempt.timeTaken && attempt.timeTaken > 0)
    ) {
      return 'timed_practice';
    }
    return 'formative';
  }

  /**
   * Calculate Board Readiness score for a user on a specific exam blueprint.
   *
   * This aggregates quiz/assessment scores per topic, applies blueprint weights,
   * and returns a weighted average representing "readiness" for the exam.
   */
  async calculateBoardReadiness(
    userId: string,
    learningPathId: string,
  ): Promise<BoardReadinessResult> {
    // 1. Fetch the LearningPath and its BlueprintMappings
    const learningPath = await this.prisma.learningPath.findUnique({
      where: { id: learningPathId },
      include: {
        blueprintMappings: {
          include: {
            topic: true,
          },
        },
      },
    });

    if (!learningPath) {
      throw new NotFoundException(`LearningPath ${learningPathId} not found`);
    }
    if (
      learningPath.status !== 'published' &&
      learningPath.createdBy !== userId
    ) {
      throw new NotFoundException(`LearningPath ${learningPathId} not found`);
    }

    if (learningPath.pathType !== LearningPathType.EXAM_BLUEPRINT) {
      this.logger.warn(
        `LearningPath ${learningPathId} is not an EXAM_BLUEPRINT, returning raw score`,
      );
    }

    // 2. Fetch all topic evidence in one query. Missing evidence is not a zero score.
    const topicIds = learningPath.blueprintMappings.map(
      (mapping: (typeof learningPath.blueprintMappings)[number]) => mapping.topicId,
    );
    const responses = topicIds.length
      ? await this.prisma.userResponse.findMany({
          where: {
            userId,
            attempt: {
              is: {
                userId,
                completedAt: { not: null },
              },
            },
            question: {
              topicIds: { hasSome: topicIds },
            },
          },
          select: {
            attemptId: true,
            questionId: true,
            isCorrect: true,
            score: true,
            createdAt: true,
            attempt: {
              select: {
                completedAt: true,
                timeTaken: true,
                quizId: true,
                quiz: {
                  select: {
                    timeLimit: true,
                    examPaper: {
                      select: { paperType: true },
                    },
                  },
                },
              },
            },
            question: {
              select: {
                topicIds: true,
                quizQuestions: {
                  select: { quizId: true, marks: true, points: true },
                },
              },
            },
          },
        })
      : [];

    const evidenceByTopic = new Map<
      string,
      Array<{
        isCorrect: boolean;
        score: number | null;
        createdAt: Date;
        responseCreatedAt: Date;
        attemptId: string;
        questionId: string;
        scorePercentage: number;
        evidenceType: 'formative' | 'timed_practice' | 'mock' | 'historical_paper';
      }>
    >();

    for (const response of responses) {
      for (const topicId of topicIds) {
        if (!response.question.topicIds.includes(topicId)) continue;
        const bucket = evidenceByTopic.get(topicId) ?? [];
        const quizQuestion = response.question.quizQuestions.find(
          (candidate: { quizId: string }) => candidate.quizId === response.attempt.quizId,
        );
        const questionMaxScore = quizQuestion?.marks ?? quizQuestion?.points;
        const scorePercentage =
          questionMaxScore && questionMaxScore > 0 && response.score !== null
            ? Math.max(
                0,
                Math.min(100, (response.score / questionMaxScore) * 100),
              )
            : response.isCorrect
              ? 100
              : 0;
        const completedAt = response.attempt.completedAt;
        if (!completedAt) continue;
        bucket.push({
          isCorrect: response.isCorrect,
          score: response.score,
          createdAt: completedAt ?? response.createdAt,
          responseCreatedAt: response.createdAt,
          attemptId: response.attemptId,
          questionId: response.questionId,
          scorePercentage,
          evidenceType: this.classifyEvidence(response.attempt),
        });
        evidenceByTopic.set(topicId, bucket);
      }
    }

    // 3. Calculate each mapped topic independently.
    const topicBreakdown: TopicScore[] = [];
    let totalWeightedScore = 0;
    let totalWeight = 0;
    let evidenceWeight = 0;

    for (const mapping of learningPath.blueprintMappings) {
      totalWeight += mapping.weight;
      const questionEvidence = evidenceByTopic.get(mapping.topicId) ?? [];
      const questionsByAttempt = new Map<
        string,
        Map<string, (typeof questionEvidence)[number]>
      >();
      for (const item of questionEvidence) {
        const attemptQuestions =
          questionsByAttempt.get(item.attemptId) ?? new Map();
        const existingQuestion = attemptQuestions.get(item.questionId);
        if (
          !existingQuestion ||
          item.responseCreatedAt > existingQuestion.responseCreatedAt
        ) {
          attemptQuestions.set(item.questionId, item);
        }
        questionsByAttempt.set(item.attemptId, attemptQuestions);
      }
      const evidence = [...questionsByAttempt.values()].map(
        (questionEvidenceForAttempt) => {
          const items = [...questionEvidenceForAttempt.values()];
          return {
            createdAt: items[0].createdAt,
            evidenceType: items[0].evidenceType,
            questionCount: items.length,
            score:
              items.reduce((sum, item) => sum + item.scorePercentage, 0) /
              items.length,
          };
        },
      );
      let rawScore: number | null = null;
      let lastAssessedAt: Date | null = null;

      if (evidence.length > 0) {
        const percentages = evidence.map((item) => item.score);
        rawScore =
          percentages.reduce((sum, value) => sum + value, 0) /
          percentages.length;
        lastAssessedAt = evidence.reduce(
          (latest, item) =>
            item.createdAt > latest ? item.createdAt : latest,
          evidence[0].createdAt,
        );
        evidenceWeight += mapping.weight;
      }

      const weightedScore =
        rawScore === null ? 0 : rawScore * mapping.weight;
      totalWeightedScore += weightedScore;

      let evidenceStatus:
        TopicScore['evidenceStatus'] = evidence.length === 0
          ? 'no_evidence'
          : evidence.length < 3
            ? 'insufficient_evidence'
            : 'stable';
      if (evidence.length >= 4) {
        const ordered = [...evidence].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        const midpoint = Math.floor(ordered.length / 2);
        const scoreOf = (items: typeof evidence) =>
          items.reduce((sum, item) => sum + item.score, 0) / items.length;
        const older = scoreOf(ordered.slice(0, midpoint));
        const newer = scoreOf(ordered.slice(midpoint));
        if (newer - older >= 10) evidenceStatus = 'improving';
        else if (older - newer >= 10) evidenceStatus = 'declining';
        else if ((rawScore ?? 0) < 50) evidenceStatus = 'low_performance';
      } else if (evidence.length >= 3 && (rawScore ?? 0) < 50) {
        evidenceStatus = 'low_performance';
      }

      topicBreakdown.push({
        topicId: mapping.topicId,
        topicName: mapping.topic.name,
        rawScore:
          rawScore === null ? null : Math.round(rawScore * 100) / 100,
        weight: mapping.weight,
        weightedScore: Math.round(weightedScore * 100) / 100,
        focusContext: mapping.focusContext,
        evidenceCount: evidence.length,
        lastAssessedAt,
        evidenceType:
          evidence.length > 0
            ? [...evidence].sort(
                (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
              )[0].evidenceType
            : 'none',
        assessedQuestions: evidence.reduce(
          (sum, item) => sum + item.questionCount,
          0,
        ),
        sampleSize: evidence.length,
        evidenceStatus,
        missingEvidence: evidence.length === 0,
        confidenceLimitations:
          evidence.length < 3
            ? 'Limited sample size; this result is heuristic and not a pass prediction.'
            : 'Evidence confidence remains limited by available assessment records.',
      });
    }

    // 4. Calculate a weighted average over topics with evidence only.
    const readinessScore =
      evidenceWeight > 0
        ? Math.round((totalWeightedScore / evidenceWeight) * 100) / 100
        : 0;
    const coveragePercentage =
      totalWeight > 0
        ? Math.round((evidenceWeight / totalWeight) * 10000) / 100
        : 0;
    const insufficientEvidence =
      evidenceWeight === 0 || coveragePercentage < 50;
    const evidenceCount = topicBreakdown.reduce(
      (sum, topic) => sum + topic.evidenceCount,
      0,
    );
    const confidence = Math.round(
      Math.min(
        100,
        coveragePercentage * 0.7 +
          Math.min(30, evidenceCount * 1),
      ) * 100,
    ) / 100;

    return {
      learningPathId,
      learningPathTitle: learningPath.title,
      pathType: learningPath.pathType,
      readinessScore,
      topicBreakdown,
      totalWeight,
      assessedWeight: evidenceWeight,
      coveragePercentage,
      insufficientEvidence,
      confidence,
      explanation:
        'Readiness is a weighted evidence score over assessed blueprint topics only; missing evidence is not scored as zero.',
      assessedAt: new Date(),
    };
  }

  /**
   * Get a summary of all exam blueprints for a user with their readiness scores.
   */
  async getUserBlueprintSummary(userId: string): Promise<
    {
      id: string;
      title: string;
      readinessScore: number;
      topicCount: number;
      coveragePercentage: number;
      insufficientEvidence: boolean;
      confidence: number;
    }[]
  > {
    const blueprints = await this.prisma.learningPath.findMany({
      where: {
        pathType: LearningPathType.EXAM_BLUEPRINT,
        OR: [
          { status: 'published' },
          { createdBy: userId },
        ],
      },
      include: {
        blueprintMappings: true,
      },
    });

    const summaries = await Promise.all(
      blueprints.map(async (bp) => {
        const result = await this.calculateBoardReadiness(userId, bp.id);
        return {
          id: bp.id,
          title: bp.title,
          readinessScore: result.readinessScore,
          topicCount: bp.blueprintMappings.length,
          coveragePercentage: result.coveragePercentage,
          insufficientEvidence: result.insufficientEvidence,
          confidence: result.confidence,
        };
      }),
    );

    return summaries;
  }
}
