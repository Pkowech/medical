import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Headers,
  Param,
  UseGuards,
  Query,
  Request,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  BadRequestException,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiTags,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { QuizService } from '../services/quiz.service';
import { QuizManagementService } from '../services/quiz-management.service';
import { ExamPaperService } from '../services/exam-paper.service';
import { QuizAttemptService } from '../services/quiz-attempt.service';
import { TopicQuizService } from '../services/topic-quiz.service';
import { WeaknessOrchestrationService } from '../services/weakness-orchestration.service';
import { MaterialQuestionGenerationService } from '../services/material-question-generation.service';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { UseRoleRateLimitCategory } from '#common/decorators/role-rate-limit-category.decorator';
import { RoleGuard } from '#common/guards/roles.guard';
import { Roles } from '#common/decorators/roles.decorator';
import { Role } from '#modules/auth/constants/role.constants';
import { User } from '#common/decorators/user.decorator';
import {
  SaveQuizAttemptAnswerDto,
  StartQuizAttemptDto,
  SubmitQuizDto,
  CreateQuizDto,
  UpdateQuizDto,
} from '#common/dto/assessment.dto';
import {
  ImportQuizDto,
  QuestionBankFilterDto,
  CreateExamPaperDto,
  UpdateExamPaperDto,
  UpdateQuestionBankDto,
} from '#common/dto/question-bank.dto';
import { QuestionBankService } from '../services/question-bank.service';

@ApiTags('Quiz')
@ApiBearerAuth()
@Controller('quizzes')
@UseGuards(JwtAuthGuard)
@UseRoleRateLimitCategory('medical')
export class QuizController {
  constructor(
    private readonly quizService: QuizService,
    private readonly quizManagementService: QuizManagementService,
    private readonly quizAttemptService: QuizAttemptService,
    private readonly topicQuizService: TopicQuizService,
    private readonly orchestrationService: WeaknessOrchestrationService,
    private readonly materialQuestionGenerationService: MaterialQuestionGenerationService,
    private readonly questionBankService: QuestionBankService,
  ) {}

  @Get('unit/:unitId')
  @ApiOperation({ summary: 'Get questions for a unit-based quiz' })
  async getQuestionsByUnit(
    @Request() req: any,
    @Param('unitId') unitId: string,
  ) {
    return this.quizService.getQuestionsByUnit(unitId, req.user.id);
  }

  @Get()
  @ApiOperation({ summary: 'List and search published quizzes' })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Search quiz titles, descriptions, categories, topics, units, and courses',
  })
  async findMany(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return this.quizManagementService.findMany(
      {
        page: Math.max(1, Number.parseInt(page ?? '1', 10) || 1),
        limit: Math.min(
          100,
          Math.max(1, Number.parseInt(limit ?? '100', 10) || 100),
        ),
      },
      { isPublished: true, search: search?.trim() || undefined },
    );
  }

  @Get('topic/:topicId')
  @ApiOperation({ summary: 'Get questions for a topic-based quiz' })
  async getQuestionsByTopic(
    @Param('topicId') topicId: string,
    @Query('attemptId') attemptId?: string,
  ) {
    return this.topicQuizService.getQuestionsByTopic(topicId, true, attemptId);
  }

  @Get('topic/:topicId/progress')
  @ApiOperation({ summary: "Get the authenticated user's topic quiz progress" })
  async getTopicQuizProgress(
    @Request() req: any,
    @Param('topicId') topicId: string,
  ) {
    return this.topicQuizService.getTopicQuizProgress(req.user.id, topicId);
  }

  @Get('assessment/:assessmentId')
  @ApiOperation({ summary: 'Get questions for a learning-path assessment' })
  async getQuestionsByAssessment(
    @Request() req: any,
    @Param('assessmentId') assessmentId: string,
  ) {
    return this.quizService.getQuestionsByAssessmentId(
      assessmentId,
      req.user.id,
    );
  }

  @Get('bank')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Browse the question bank' })
  async getQuestionBank(@Query() filters: QuestionBankFilterDto) {
    return this.quizService.getQuestionBank(filters);
  }

  @Get('bank/psychometric-review')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({
    summary: 'List high-exposure questions with psychometric review signals',
  })
  async getPsychometricReview(@Request() req: any) {
    return this.questionBankService.getPsychometricReview(
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Patch('bank/:questionId')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Edit a question bank item and create a new version' })
  async updateQuestionBankItem(
    @Request() req: any,
    @Param('questionId') questionId: string,
    @Body() body: UpdateQuestionBankDto,
  ) {
    return this.questionBankService.updateQuestion(
      questionId,
      body,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('bank/:questionId/versions/:versionId/approve')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async approveQuestionVersion(
    @Request() req: any,
    @Param('questionId') questionId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.questionBankService.approveQuestionVersion(
      questionId,
      versionId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('bank/:questionId/versions/:versionId/publish')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async publishQuestionVersion(
    @Request() req: any,
    @Param('questionId') questionId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.questionBankService.publishQuestionVersion(
      questionId,
      versionId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('bank/:questionId/versions/:versionId/retire')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async retireQuestionVersion(
    @Request() req: any,
    @Param('questionId') questionId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.questionBankService.retireQuestionVersion(
      questionId,
      versionId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post()
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Create a quiz from selected question-bank items' })
  async createQuiz(@Request() req: any, @Body() body: CreateQuizDto) {
    return this.quizManagementService.create(body, req.user.id);
  }

  @Patch(':quizId')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({
    summary: 'Update a quiz draft before learner attempts exist',
  })
  async updateQuiz(
    @Request() req: any,
    @Param('quizId') quizId: string,
    @Body() body: UpdateQuizDto,
  ) {
    return this.quizManagementService.update(quizId, body, req.user.id);
  }

  @Get(':quizId/authoring')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({ summary: 'Get an owned quiz for editing' })
  async getQuizForAuthoring(
    @Request() req: any,
    @Param('quizId') quizId: string,
  ) {
    return this.quizManagementService.findById(quizId, req.user.id);
  }

  @Post('import')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({
    summary: 'Import a quiz and its questions into the question bank',
  })
  async importQuiz(@Request() req: any, @Body() body: ImportQuizDto) {
    return this.quizManagementService.importQuiz(body, req.user.id);
  }

  @Post(':quizId/publish')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({ summary: 'Publish a draft quiz' })
  async publishQuiz(@Request() req: any, @Param('quizId') quizId: string) {
    return this.quizManagementService.publishQuiz(quizId, req.user.id);
  }

  @Post('topic/:topicId/submit')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a topic quiz' })
  async submitTopicQuiz(
    @Request() req: any,
    @Param('topicId') topicId: string,
    @Headers('x-idempotency-key') idempotencyKey: string | undefined,
    @Body() body: any,
  ) {
    const userId = req.user.id;
    return this.topicQuizService.submitTopicQuiz(
      userId,
      topicId,
      idempotencyKey,
      body.responses || [],
    );
  }

  @Post('topic/:topicId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start or resume a topic quiz attempt' })
  async startTopicQuizAttempt(
    @Request() req: any,
    @Param('topicId') topicId: string,
    @Body() body: StartQuizAttemptDto,
  ) {
    return this.topicQuizService.startTopicQuizAttempt(
      req.user.id,
      topicId,
      body.attemptId,
    );
  }

  @Post('topic/:topicId/offline-attempts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sync a formative offline topic-practice attempt' })
  async syncOfflinePracticeAttempt(
    @Request() req: any,
    @Param('topicId') topicId: string,
    @Body()
    body: {
      attemptId: string;
      responses: Array<{ questionId: string; selectedAnswers: string[] }>;
    },
  ) {
    return this.topicQuizService.syncOfflinePracticeAttempt(
      req.user.id,
      topicId,
      body.attemptId,
      body.responses,
    );
  }

  @Post(':quizId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start or resume a quiz attempt' })
  async startQuizAttempt(
    @Request() req: any,
    @Param('quizId') quizId: string,
    @Body() body: StartQuizAttemptDto,
  ) {
    return this.quizAttemptService.startQuizAttempt(
      req.user.id,
      quizId,
      body.attemptId,
    );
  }

  @Post('attempts/:attemptId/answers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save an answer without revealing correctness' })
  async saveQuizAttemptAnswer(
    @Request() req: any,
    @Param('attemptId') attemptId: string,
    @Body() body: SaveQuizAttemptAnswerDto,
  ) {
    return this.quizAttemptService.saveQuizAttemptAnswer(
      req.user.id,
      attemptId,
      body.questionId,
      body.selectedOption,
    );
  }

  @Post('unit/:unitId/generate')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({ summary: 'Generate a quiz for a unit' })
  async generateUnitQuiz(@Request() req: any, @Param('unitId') unitId: string) {
    return this.topicQuizService.generateUnitQuiz(unitId, req.user.id);
  }

  @Get('unit/:unitId/material-question-drafts')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({
    summary: 'List material-generated question drafts for review',
  })
  async listMaterialQuestionDrafts(
    @Request() req: any,
    @Param('unitId') unitId: string,
  ) {
    return this.materialQuestionGenerationService.listDraftQuestions(
      unitId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('unit/:unitId/material-question-drafts')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({
    summary: 'Generate material-based question drafts for review',
  })
  async generateMaterialQuestionDrafts(
    @Request() req: any,
    @Param('unitId') unitId: string,
  ) {
    return this.materialQuestionGenerationService.generateDraftQuestionsForUnit(
      unitId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('question-drafts/:questionId/approve')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({ summary: 'Approve a reviewed material-generated question' })
  async approveMaterialQuestionDraft(
    @Request() req: any,
    @Param('questionId') questionId: string,
  ) {
    return this.materialQuestionGenerationService.approveDraftQuestion(
      questionId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('question-drafts/:questionId/reject')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @ApiOperation({ summary: 'Reject a material-generated question draft' })
  async rejectMaterialQuestionDraft(
    @Request() req: any,
    @Param('questionId') questionId: string,
  ) {
    return this.materialQuestionGenerationService.rejectDraftQuestion(
      questionId,
      req.user.id,
      req.user.role === Role.admin,
    );
  }

  @Post('submit')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a full quiz attempt' })
  async submit(
    @Request() req: any,
    @Query('type') type: string,
    @Body() body: SubmitQuizDto,
  ) {
    const userId = req.user.id;

    if (type === 'full') {
      return this.quizAttemptService.submitQuiz(
        userId,
        body.unitId,
        body.attemptId,
        body.answers,
      );
    }

    throw new BadRequestException(
      'Submit the answer through its active quiz attempt',
    );
  }

  @Get('results/:userId/:unitId')
  @ApiOperation({ summary: 'Get quiz results for a user' })
  async getQuizResults(
    @Param('userId') userId: string,
    @Param('unitId') unitId: string,
    @User('id') authenticatedUserId: string,
  ) {
    this.assertOwnUser(authenticatedUserId, userId);
    return this.quizAttemptService.getUserQuizResults(userId, unitId);
  }

  @Get('assessments/auto-generated-quizzes')
  @ApiOperation({ summary: 'Get pending auto-generated quizzes for user' })
  async getAutoGeneratedQuizzes(@Request() req: any) {
    const userId = req.user.id;
    const quizzes =
      await this.orchestrationService.getPendingAutoQuizzes(userId);
    return { data: quizzes };
  }

  @Get('analytics/weakness-chains')
  @ApiOperation({ summary: 'Get weakness chains for user' })
  async getWeaknessChains(@Request() req: any) {
    const userId = req.user.id;
    const chains =
      await this.orchestrationService.getWeaknessChainsForUser(userId);
    return { data: chains };
  }

  @Post('assessments/auto-quiz/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record completion of auto-generated quiz' })
  async completeAutoQuiz(
    @Request() req: any,
    @Body() body: { quizId: string; score: number; maxScore: number },
  ) {
    return this.orchestrationService.completeAutoQuiz(
      req.user.id,
      body.quizId,
      body.score,
      body.maxScore,
    );
  }

  private assertOwnUser(
    authenticatedUserId: string,
    requestedUserId: string,
  ): void {
    if (authenticatedUserId !== requestedUserId) {
      throw new ForbiddenException('You can only access your own quiz data');
    }
  }
}

@ApiTags('Examination Papers')
@ApiBearerAuth()
@Controller('exam-papers')
@UseGuards(JwtAuthGuard)
export class ExamPaperController {
  constructor(private readonly examPaperService: ExamPaperService) {}

  @Get('analytics/me')
  async analytics(@Request() req: any) {
    return this.examPaperService.getExamPaperAnalytics(req.user.id);
  }

  @Get()
  async list(
    @Query('paperType') paperType?: string,
    @Query('courseId') courseId?: string,
    @Query('unitId') unitId?: string,
    @Query('institutionId') institutionId?: string,
    @Query('examYear') examYear?: string,
  ) {
    return this.examPaperService.listExamPapers({
      paperType,
      courseId,
      unitId,
      institutionId,
      examYear: examYear ? Number.parseInt(examYear, 10) : undefined,
    });
  }

  @Get(':paperId')
  async get(@Param('paperId') paperId: string) {
    return this.examPaperService.getExamPaper(paperId);
  }

  @Post()
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async create(@Request() req: any, @Body() body: CreateExamPaperDto) {
    return this.examPaperService.createExamPaper(body, req.user.id);
  }

  @Patch(':paperId')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async update(
    @Request() req: any,
    @Param('paperId') paperId: string,
    @Body() body: UpdateExamPaperDto,
  ) {
    return this.examPaperService.updateExamPaper(paperId, body, req.user.id);
  }

  @Post(':paperId/submit-review')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async submitForReview(
    @Request() req: any,
    @Param('paperId') paperId: string,
  ) {
    return this.examPaperService.submitExamPaperForReview(paperId, req.user.id);
  }

  @Post(':paperId/approve')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async approve(@Request() req: any, @Param('paperId') paperId: string) {
    return this.examPaperService.approveExamPaper(paperId, req.user.id);
  }

  @Post(':paperId/publish')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async publish(@Request() req: any, @Param('paperId') paperId: string) {
    return this.examPaperService.publishExamPaper(paperId, req.user.id);
  }

  @Post(':paperId/withdraw')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  async withdraw(@Request() req: any, @Param('paperId') paperId: string) {
    return this.examPaperService.withdrawExamPaper(paperId, req.user.id);
  }
}
