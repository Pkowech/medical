import {
  BadRequestException,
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

@Injectable()
export class ExamPaperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assessmentCacheService: AssessmentCacheService,
    private readonly assessmentAnalyticsService: AssessmentAnalyticsService,
  ) {}

  async createExamPaper(data: CreateExamPaperDto, creatorId: string) {
    if (
      data.status &&
      !['draft', 'imported', 'structured', 'topic_mapped', 'under_review'].includes(
        data.status,
      )
    ) {
      throw new BadRequestException(
        'New examination papers must enter through draft, imported, structured, topic-mapped, or under-review state',
      );
    }
    if (data.unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: data.unitId },
        select: { id: true, courseId: true },
      });
      if (!unit) throw new NotFoundException(`Unit ${data.unitId} not found`);
      if (data.courseId && data.courseId !== unit.courseId) {
        throw new BadRequestException(
          'The selected unit does not belong to the course',
        );
      }
    }
    if (data.courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: data.courseId },
        select: { id: true },
      });
      if (!course) {
        throw new NotFoundException(`Course ${data.courseId} not found`);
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
        select: { id: true, examinationId: true, publicationStatus: true },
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

    return this.prisma.$transaction(async (tx) => {
      let quizId = data.quizId;
      if (quizId) {
        const quiz = await tx.quiz.findUnique({
          where: { id: quizId },
          select: { id: true, createdBy: true },
        });
        if (!quiz) throw new NotFoundException(`Quiz ${quizId} not found`);
        if (quiz.createdBy !== creatorId) {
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
              },
            },
          },
        },
      },
    });
    if (!paper || !paper.quiz.isPublished) {
      throw new NotFoundException('Published examination paper not found');
    }
    return paper;
  }

  async updateExamPaper(
    paperId: string,
    data: UpdateExamPaperDto,
    creatorId: string,
  ) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: { quiz: { select: { createdBy: true } } },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    if (paper.quiz.createdBy !== creatorId) {
      throw new ForbiddenException(
        'Only the quiz creator can update this examination paper',
      );
    }
    if (['published', 'withdrawn'].includes(paper.status)) {
      throw new BadRequestException(
        'Published or withdrawn examination papers cannot be edited',
      );
    }
    if (
      data.status &&
      ['approved', 'published', 'withdrawn'].includes(data.status)
    ) {
      throw new BadRequestException(
        'Use the review, approval, publication, and withdrawal endpoints to change lifecycle state',
      );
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
              include: { question: { select: { topicIds: true } } },
            },
          },
        },
      },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    if (paper.quiz.createdBy !== creatorId) {
      throw new ForbiddenException(
        'Only the quiz creator can submit this examination paper for review',
      );
    }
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
    if (
      paper.quiz.questions.some(
        ({ question }) => question.topicIds.length === 0,
      )
    ) {
      throw new BadRequestException(
        'Every examination question must be mapped to at least one topic',
      );
    }
    return this.prisma.examPaper.update({
      where: { id: paperId },
      data: { status: 'under_review' },
    });
  }

  async approveExamPaper(paperId: string, reviewerId: string) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    const roles = await this.prisma.userRole.findMany({
      where: { userId: reviewerId },
      select: { role: { select: { name: true } } },
    });
    if (!roles.some(({ role }) => ['instructor', 'admin'].includes(role.name))) {
      throw new ForbiddenException(
        'Only an instructor or administrator can approve examination papers',
      );
    }
    if (paper.status !== 'under_review') {
      throw new BadRequestException(
        'Only an examination paper under review can be approved',
      );
    }
    return this.prisma.examPaper.update({
      where: { id: paperId },
      data: {
        status: 'approved',
        approvedBy: reviewerId,
        approvedAt: new Date(),
      },
    });
  }

  async publishExamPaper(paperId: string, creatorId: string) {
    const paper = await this.prisma.examPaper.findUnique({
      where: { id: paperId },
      include: {
        quiz: {
          include: {
            questions: {
              include: { question: { select: { topicIds: true } } },
            },
          },
        },
      },
    });
    if (!paper) throw new NotFoundException('Examination paper not found');
    if (paper.quiz.createdBy !== creatorId) {
      const roles = await this.prisma.userRole.findMany({
        where: { userId: creatorId },
        select: { role: { select: { name: true } } },
      });
      if (!roles.some(({ role }) => role.name === 'admin')) {
        throw new ForbiddenException(
          'Only the quiz creator or an administrator can publish this examination paper',
        );
      }
    }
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

    await this.prisma.$transaction([
      this.prisma.quiz.update({
        where: { id: paper.quizId },
        data: {
          isPublished: true,
          publishedAt: new Date(),
          timeLimit: paper.durationMinutes ?? paper.quiz.timeLimit,
        },
      }),
      this.prisma.examPaper.update({
        where: { id: paperId },
        data: { status: 'published' },
      }),
    ]);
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
    if (paper.quiz.createdBy !== creatorId) {
      const roles = await this.prisma.userRole.findMany({
        where: { userId: creatorId },
        select: { role: { select: { name: true } } },
      });
      if (!roles.some(({ role }) => role.name === 'admin')) {
        throw new ForbiddenException(
          'Only the quiz creator or an administrator can withdraw this examination paper',
        );
      }
    }
    if (!['published', 'approved'].includes(paper.status)) {
      throw new BadRequestException(
        'Only published or approved examination papers can be withdrawn',
      );
    }
    await this.prisma.$transaction([
      this.prisma.quiz.update({
        where: { id: paper.quizId },
        data: { isPublished: false },
      }),
      this.prisma.examPaper.update({
        where: { id: paperId },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      }),
    ]);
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
}
