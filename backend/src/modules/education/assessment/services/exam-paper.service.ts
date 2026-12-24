import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { AssessmentAnalyticsService } from '#modules/ai-analytics/services/assessment-analytics.service';
import {
  CreateExamPaperDto,
  UpdateExamPaperDto,
} from '#common/dto/question-bank.dto';
import { AssessmentCacheService } from './assessment-cache.service';
import {
  assertCourseManager,
  assertInstitutionAccess,
} from '../../../../common/utils/course-authorization.utils';
import { parseQuestionVersionOptions } from './quiz-attempt.helpers';

@Injectable()
export class ExamPaperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assessmentCacheService: AssessmentCacheService,
    private readonly assessmentAnalyticsService: AssessmentAnalyticsService,
  ) {}

  private async validateRelations(data: {
    unitId?: string;
    courseId?: string;
    institutionId?: string;
    examinationId?: string;
    examinationBlueprintId?: string;
  }): Promise<void> {
    if (data.unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: data.unitId },
        select: {
          id: true,
          courseId: true,
          course: { select: { institutionId: true } },
        },
      });
      if (!unit) throw new NotFoundException(`Unit ${data.unitId} not found`);
      if (data.courseId && data.courseId !== unit.courseId) {
        throw new BadRequestException(
          'The selected unit does not belong to the course',
        );
      }
      if (
        data.institutionId &&
        unit.course.institutionId &&
        data.institutionId !== unit.course.institutionId
      ) {
        throw new BadRequestException(
          'The selected institution does not own the selected unit',
        );
      }
    }
    if (data.courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: data.courseId },
        select: { id: true, institutionId: true },
      });
      if (!course) {
        throw new NotFoundException(`Course ${data.courseId} not found`);
      }
      if (
        data.institutionId &&
        course.institutionId &&
        data.institutionId !== course.institutionId
      ) {
        throw new BadRequestException(
          'The selected institution does not own the selected course',
        );
      }
    }
    if (data.institutionId) {
      const institution = await this.prisma.institution.findUnique({
        where: { id: data.institutionId },
        select: { id: true },
      });
      if (!institution) {
        throw new NotFoundException(
          `Institution ${data.institutionId} not found`,
        );
      }
    }
    if (data.examinationId) {
      const examination = await this.prisma.examinationDefinition.findUnique({
        where: { id: data.examinationId },
        select: { id: true, isActive: true },
      });
      if (!examination) {
        throw new NotFoundException(`Examination ${data.examinationId} not found`);
      }
      if (!examination.isActive) {
        throw new BadRequestException('The selected examination is inactive');
      }
    }
    if (data.examinationBlueprintId) {
      const blueprint = await this.prisma.examinationBlueprint.findUnique({
        where: { id: data.examinationBlueprintId },
        select: { id: true, examinationId: true },
      });
      if (!blueprint) {
        throw new NotFoundException(
          `Examination blueprint ${data.examinationBlueprintId} not found`,
        );
      }
      if (
        data.examinationId &&
        blueprint.examinationId !== data.examinationId
      ) {
        throw new BadRequestException(
          'The blueprint does not belong to the selected examination',
        );
      }
    }
  }

  async createExamPaper(data: CreateExamPaperDto, creatorId: string) {
    if (
      data.status &&
      !['draft', 'imported', 'structured', 'topic_mapped'].includes(
        data.status,
      )
    ) {
      throw new BadRequestException(
        'New examination papers must enter through draft, imported, structured, topic-mapped, or under-review state',
      );
    }
    await this.validateRelations(data);
    const scopedCourseId =
      data.courseId ??
      (data.unitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: data.unitId },
              select: { courseId: true },
            })
          )?.courseId
        : undefined);
    if (scopedCourseId) {
      await assertCourseManager(this.prisma, scopedCourseId, creatorId);
    }
    if (data.institutionId) {
      await assertInstitutionAccess(this.prisma, data.institutionId, creatorId);
    }

    return this.prisma.$transaction(async (tx) => {
      let quizId = data.quizId;
      if (quizId) {
        const quiz = await tx.quiz.findUnique({
          where: { id: quizId },
          select: { id: true, createdBy: true },
        });
        if (!quiz) throw new NotFoundException(`Quiz ${quizId} not found`);
        if (!scopedCourseId && quiz.createdBy !== creatorId) {
          throw new ForbiddenException(
            'Only the quiz creator can attach an examination paper',
          );
        }
      } else {
        const quiz = await tx.quiz.create({
          data: {
            title: data.title,
            description: `${data.paperType} examination paper`,
            timeLimit: data.durationMinutes,
            unitId: data.unitId,
            passingScore: 70,
            isPublished: false,
            createdBy: creatorId,
          },
        });
        quizId = quiz.id;
      }

      const paper = await tx.examPaper.create({
        data: {
          quizId,
          title: data.title,
          paperType: data.paperType,
          courseId: data.courseId,
          unitId: data.unitId,
          institutionId: data.institutionId,
          yearOfStudy: data.yearOfStudy,
          examYear: data.examYear,
          semester: data.semester,
          sequence: data.sequence,
          durationMinutes: data.durationMinutes,
          totalMarks: data.totalMarks,
          status: data.status ?? 'draft',
          sourceMaterialId: data.sourceMaterialId,
          markingSchemeId: data.markingSchemeId,
          examinationId: data.examinationId,
          examinationBlueprintId: data.examinationBlueprintId,
        },
        include: {
          quiz: {
            select: { id: true, isPublished: true, questionCount: true },
          },
        },
      });
      await this.assessmentCacheService.invalidateAssessmentCaches(
        data.unitId ? [data.unitId] : [],
        [],
        [quizId],
      );
      return paper;
    });
  }

  async listExamPapers(filters: {
    paperType?: string;
    courseId?: string;
    unitId?: string;
    institutionId?: string;
    examYear?: number;
  }) {
    return this.prisma.examPaper.findMany({
      where: {
        status: 'published',
        ...(filters.paperType ? { paperType: filters.paperType as never } : {}),
        ...(filters.courseId ? { courseId: filters.courseId } : {}),
        ...(filters.unitId ? { unitId: filters.unitId } : {}),
        ...(filters.institutionId
          ? { institutionId: filters.institutionId }
          : {}),
        ...(filters.examYear ? { examYear: filters.examYear } : {}),
      },
      include: {
        quiz: {
          select: {
            id: true,
            title: true,
            timeLimit: true,
            questionCount: true,
            isPublished: true,
            publishedAt: true,
          },
        },
      },
      orderBy: [{ examYear: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getExamPaper(paperId: string) {
    const paper = await this.prisma.examPaper.findFirst({
      where: { id: paperId, status: 'published' },
      include: {
        quiz: {
          include: {
            questions: {
              orderBy: { order: 'asc' },
              include: {
                question: {
                  select: {
                    id: true,
                    text: true,
                    type: true,
                    explanation: true,
                    sourceType: true,
                    sourceLabel: true,
                    sourceMaterialId: true,
                    sourcePage: true,
                    originalQuestionNumber: true,
                    options: {
                      select: { id: true, text: true, order: true },
                      orderBy: { order: 'asc' },
                    },
                  },
                },
                questionVersion: {
                  select: {
                    id: true,
                    text: true,
                    type: true,
                    optionsSnapshot: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!paper || !paper.quiz.isPublished) {
      throw new NotFoundException('Published examination paper not found');
    }
    return {
      ...paper,
      quiz: {
        ...paper.quiz,
        questions: paper.quiz.questions.map(
          ({ question, questionVersion, ...quizQuestion }) => ({
            ...quizQuestion,
            question: {
              ...question,
              text: questionVersion.text,
              type: questionVersion.type,
              options: parseQuestionVersionOptions(
                questionVersion.id,
                questionVersion.optionsSnapshot,
              ).map(({ id, text, order }) => ({ id, text, order })),
              explanation: null,
            },
          }),
        ),
      },
    };
  }

  async updateExamPaper(
    paperId: string,
    data: UpdateExamPaperDto,
    creatorId: string,
  ) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    await this.assertPaperScope(
      paper.courseId,
      paper.unitId,
      paper.institutionId,
      creatorId,
    );
    if (['published', 'withdrawn'].includes(paper.status)) {
      throw new BadRequestException(
        'Published or withdrawn examination papers cannot be edited',
      );
    }
    await this.validateRelations({
      unitId: data.unitId ?? paper.unitId ?? undefined,
      courseId: data.courseId ?? paper.courseId ?? undefined,
      institutionId: data.institutionId ?? paper.institutionId ?? undefined,
      examinationId:
        data.examinationId ?? paper.examinationId ?? undefined,
      examinationBlueprintId:
        data.examinationBlueprintId ??
        paper.examinationBlueprintId ??
        undefined,
    });
    const newCourseId =
      data.courseId ??
      (data.unitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: data.unitId },
              select: { courseId: true },
            })
          )?.courseId
        : paper.courseId ?? undefined);
    if (newCourseId) {
      await assertCourseManager(this.prisma, newCourseId, creatorId);
    }
    if (data.institutionId) {
      await assertInstitutionAccess(this.prisma, data.institutionId, creatorId);
    }
    const updated = await this.prisma.examPaper.update({
      where: { id: paperId },
      data,
    });
    await this.assessmentCacheService.invalidateAssessmentCaches(
      [paper.unitId, data.unitId].filter((id): id is string => Boolean(id)),
      [],
      [paper.quizId],
    );
    return updated;
  }

  async submitExamPaperForReview(paperId: string, creatorId: string) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: {
        quiz: {
          select: {
            createdBy: true,
            questions: {
              include: {
                question: { select: { topicIds: true } },
                questionVersion: { select: { id: true } },
              },
            },
          },
        },
      },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    await this.assertPaperScope(
      paper.courseId,
      paper.unitId,
      paper.institutionId,
      creatorId,
    );
    if (!['draft', 'imported', 'structured', 'topic_mapped'].includes(paper.status)) {
      throw new BadRequestException(
        'Only an unfinished examination paper can enter review',
      );
    }
    if (paper.quiz.questions.length === 0) {
      throw new BadRequestException(
        'The examination paper must contain at least one question',
      );
    }
    if (paper.quiz.questions.some(({ questionVersion }) => !questionVersion)) {
      throw new BadRequestException(
        'Every examination question must reference an immutable version',
      );
    }
    if (
      paper.quiz.questions.some(
        ({ question }) => question.topicIds.length === 0,
      )
    ) {
      throw new BadRequestException(
        'Every examination question must be mapped to at least one topic',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const submitted = await tx.examPaper.updateMany({
        where: {
          id: paperId,
          status: { in: ['draft', 'imported', 'structured', 'topic_mapped'] },
        },
        data: { status: 'under_review' },
      });
      if (submitted.count !== 1) {
        throw new ConflictException(
          'The examination paper lifecycle changed during submission',
        );
      }
      return tx.examPaper.findUnique({ where: { id: paperId } });
    });
  }

  async approveExamPaper(paperId: string, reviewerId: string) {
    const roles = await this.prisma.userRole.findMany({
      where: { userId: reviewerId },
      select: { role: { select: { name: true } } },
    });
    if (!roles.some(({ role }) => ['instructor', 'admin'].includes(role.name))) {
      throw new ForbiddenException(
        'Only an instructor or administrator can approve examination papers',
      );
    }
    const paperScope = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      select: { courseId: true, unitId: true, institutionId: true },
    });
    if (!paperScope) throw new NotFoundException('Examination paper not found');
    await this.assertPaperScope(
      paperScope.courseId,
      paperScope.unitId,
      paperScope.institutionId,
      reviewerId,
    );
    const result = await this.prisma.$transaction(async (tx) => {
      const paper = await tx.examPaper.findUnique({
        where: { id: paperId },
      });
      if (!paper) throw new NotFoundException('Examination paper not found');
      if (paper.status !== 'under_review') {
        throw new BadRequestException(
          'Only an examination paper under review can be approved',
        );
      }
      const updatedCount = await tx.examPaper.updateMany({
        where: { id: paperId, status: 'under_review' },
        data: {
          status: 'approved',
          approvedBy: reviewerId,
          approvedAt: new Date(),
        },
      });
      if (updatedCount.count !== 1) {
        throw new ConflictException(
          'The examination paper lifecycle changed during approval',
        );
      }
      return tx.examPaper.findUnique({ where: { id: paperId } });
    });
    if (!result) {
      throw new NotFoundException('Examination paper not found');
    }
    return result;
  }

  async publishExamPaper(paperId: string, creatorId: string) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: {
        quiz: {
          include: {
            questions: {
              include: {
                question: { select: { topicIds: true } },
                questionVersion: { select: { status: true } },
              },
            },
          },
        },
      },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    await this.assertPaperScope(
      paper.courseId,
      paper.unitId,
      paper.institutionId,
      creatorId,
    );
    if (paper.status !== 'approved') {
      throw new BadRequestException(
        'The examination paper must be approved before publication',
      );
    }
    if (paper.quiz.questions.length === 0) {
      throw new BadRequestException(
        'An examination paper must contain at least one question',
      );
    }
    if (
      paper.quiz.questions.some(
        ({ questionVersion }) => questionVersion?.status !== 'published',
      )
    ) {
      throw new BadRequestException(
        'Every examination question must reference a published immutable version',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const conditionalPaper = await tx.examPaper.updateMany({
        where: { id: paperId, status: 'approved' },
        data: { status: 'published' },
      });
      if (conditionalPaper.count !== 1) {
        throw new ConflictException(
          'The examination paper lifecycle changed during publication',
        );
      }
      await tx.quiz.update({
        where: { id: paper.quizId },
        data: {
          isPublished: true,
          publishedAt: new Date(),
          timeLimit: paper.durationMinutes ?? paper.quiz.timeLimit,
        },
      });
    });
    await this.assessmentCacheService.invalidateAssessmentCaches(
      paper.unitId ? [paper.unitId] : [],
      [
        ...new Set(
          paper.quiz.questions.flatMap(({ question }) => question.topicIds),
        ),
      ],
      [paper.quizId],
    );
    return this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: { quiz: true },
    });
  }

  async withdrawExamPaper(paperId: string, creatorId: string) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: {
        quiz: {
          select: {
            createdBy: true,
            questions: {
              include: { question: { select: { topicIds: true } } },
            },
          },
        },
      },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    await this.assertPaperScope(
      paper.courseId,
      paper.unitId,
      paper.institutionId,
      creatorId,
    );
    if (!['published', 'approved'].includes(paper.status)) {
      throw new BadRequestException(
        'Only published or approved examination papers can be withdrawn',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const conditionalPaper = await tx.examPaper.updateMany({
        where: { id: paperId, status: { in: ['published', 'approved'] } },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      });
      if (conditionalPaper.count !== 1) {
        throw new ConflictException(
          'The examination paper lifecycle changed during withdrawal',
        );
      }
      await tx.quiz.update({
        where: { id: paper.quizId },
        data: { isPublished: false },
      });
    });
    await this.assessmentCacheService.invalidateAssessmentCaches(
      paper.unitId ? [paper.unitId] : [],
      [
        ...new Set(
          paper.quiz.questions.flatMap(({ question }) => question.topicIds),
        ),
      ],
      [paper.quizId],
    );
    return this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: { quiz: true },
    });
  }

  async getExamPaperAnalytics(userId: string) {
    return this.assessmentAnalyticsService.getExamPaperAnalytics(userId);
  }

  private async assertPaperScope(
    courseId: string | null,
    unitId: string | null,
    institutionId: string | null,
    actorId: string,
  ): Promise<void> {
    const scopedCourseId =
      courseId ??
      (unitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: unitId },
              select: { courseId: true },
            })
          )?.courseId
        : undefined);
    if (institutionId) {
      await assertInstitutionAccess(this.prisma, institutionId, actorId);
    }
    if (scopedCourseId) {
      await assertCourseManager(this.prisma, scopedCourseId, actorId);
    } else if (!institutionId) {
      const roles = await this.prisma.userRole.findMany({
        where: { userId: actorId },
        select: { role: { select: { name: true } } },
      });
      if (!roles.some(({ role }) => role.name === 'admin')) {
        throw new ForbiddenException(
          'Only an administrator can manage unscoped examination papers',
        );
      }
    }
  }
}
