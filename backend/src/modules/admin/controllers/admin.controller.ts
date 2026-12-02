import {
  Controller,
  Get,
  UseGuards,
  Post,
  Body,
  Put,
  Param,
  Query,
  Delete,
  BadRequestException,
  Req,
  Patch,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { RoleGuard } from '#common/guards/roles.guard';
import { Roles } from '#common/decorators/roles.decorator';
import { Role } from '#modules/auth/constants/role.constants';
import { AdminService } from '../services/admin.service';
import { PaginationDto, CreateRoleDto, UpdateRoleDto } from '#common/dto';
import { Resource } from '#common/decorators/resource.decorator';
import { Action } from '#common/decorators/action.decorator';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { AdminCreateUserDto, AdminUpdateUserDto } from '../dto/admin-user.dto';
import { AdminSettingsService } from '../services/admin-settings.service';
import { AdminSystemSettingsDto } from '../dto/system-settings.dto';
import {
  ApplicationOutboxProcessor,
  OutboxEventState,
} from '#modules/engagement-communication/services/application-outbox.processor';
import { AuditLogService } from '#modules/auth/services/audit-log.service';
import { securityEventTypes } from '#common/dto/security.dto';
import type { AuthenticatedRequest } from '#common/dto/user.dto';
import { QuestionFlagService } from '#modules/education/courses/services/question-flag.service';
import { StudyGroupsService } from '#modules/education/courses/services/study-groups.service';
import { NotificationsService } from '#modules/engagement-communication/services/notifications.service';
import { AdminAnalyticsService } from '../services/admin-analytics.service';

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RoleGuard)
@Roles(Role.admin)
@Resource('admin')
@ApiBearerAuth()
export class AdminController {
  constructor(
   private readonly adminService: AdminService,
   private readonly adminSettingsService: AdminSettingsService,
   private readonly outboxProcessor: ApplicationOutboxProcessor,
   private readonly prisma: PrismaService,
   private readonly auditLogService: AuditLogService,
   private readonly questionFlagService: QuestionFlagService,
   private readonly studyGroupsService: StudyGroupsService,
   private readonly notificationsService: NotificationsService,
   private readonly adminAnalyticsService: AdminAnalyticsService,
  ) {}

  @Get('settings')
  @Action('read')
  @ApiOperation({ summary: 'Get global system settings' })
  async getSystemSettings() {
    return this.adminSettingsService.getSettings();
  }

  @Put('settings')
  @Action('update')
  @ApiOperation({ summary: 'Update global system settings' })
  async updateSystemSettings(
    @Body() settings: AdminSystemSettingsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const result = await this.adminSettingsService.updateSettings(settings);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'update_settings', resource: 'settings', success: true },
    );
    return result;
  }

  @Get('system-overview/data')
  @ApiOperation({
    summary: 'Deprecated compatibility alias for canonical system analytics',
    deprecated: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Returns system-wide analytics metrics',
  })
  async getSystemMetrics() {
    // Compatibility alias: use the canonical merged analytics summary.
    return this.adminAnalyticsService.getSystemAnalytics();
  }

  // User Management
  @Get('users')
  @Action('read')
  @ApiOperation({ summary: 'Get all users (paginated)' })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'role', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'inactive', 'suspended'] })
  async getUsers(
    @Query() pagination: PaginationDto,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
  ) {
    const requestedPage = Number(pagination.page);
    const requestedLimit = Number(pagination.limit);
    const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1;
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(100, Math.max(1, Math.floor(requestedLimit)))
      : 10;
    return this.adminService.getUsers(page, limit, { search, role, status });
  }

  @Get('users/:id')
  @Action('read')
  @ApiOperation({ summary: 'Get user by ID' })
  async getUserById(@Param('id') id: string) {
    return this.adminService.getUserById(id);
  }

  @Post('users')
  @Action('create')
  @ApiOperation({ summary: 'Create a new user' })
  @ApiResponse({
    status: 201,
    description: 'Returns the created user',
  })
  async createUser(
    @Body() createUserDto: AdminCreateUserDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const result = await this.adminService.createUser(createUserDto);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'create_user', resource: 'users', resourceId: result.id, success: true },
    );
    return result;
  }

  @Put('users/:id')
  @Action('update')
  @ApiOperation({ summary: 'Update an existing user' })
  @ApiResponse({
    status: 200,
    description: 'Returns the updated user',
  })
  async updateUser(
    @Param('id') id: string,
    @Body() updateUserDto: AdminUpdateUserDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const result = await this.adminService.updateUser(id, updateUserDto);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      {
        action: 'update_user',
        resource: 'users',
        resourceId: id,
        status: updateUserDto.status,
        roleAssigned: updateUserDto.role,
        success: true,
      },
    );
    return result;
  }

  @Delete('users/:id')
  @Action('delete')
  @ApiOperation({ summary: 'Delete a user' })
  async deleteUser(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    if (req.user.id === id) {
      throw new BadRequestException('Administrators cannot deactivate their own account.');
    }
    const result = await this.adminService.deleteUser(id);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'suspend_user', resource: 'users', resourceId: id, success: true },
    );
    return result;
  }

  // Role Management
  @Get('roles')
  @Action('read')
  @ApiOperation({ summary: 'Get all roles (paginated)' })
  async getRoles(@Query() pagination: PaginationDto) {
    const page = Math.max(1, Math.floor(pagination.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(pagination.limit ?? 10)));
    return this.adminService.getRoles(page, limit);
  }

  @Get('roles/:id')
  @Action('read')
  @ApiOperation({ summary: 'Get role by ID' })
  async getRoleById(@Param('id') id: string) {
    return this.adminService.getRoleById(id);
  }

  @Post('roles')
  @Action('create')
  @ApiOperation({ summary: 'Create a new role' })
  async createRole(@Body() roleData: CreateRoleDto) {
    return this.adminService.createRole(roleData);
  }

  @Put('roles/:id')
  @Action('update')
  @ApiOperation({ summary: 'Update an existing role' })
  async updateRole(@Param('id') id: string, @Body() roleData: UpdateRoleDto) {
    return this.adminService.updateRole(id, roleData);
  }

  @Delete('roles/:id')
  @Action('delete')
  @ApiOperation({ summary: 'Delete a role' })
  async deleteRole(@Param('id') id: string) {
    return this.adminService.deleteRole(id);
  }

  @Get('moderation/question-flags')
  @Action('read')
  async getQuestionModerationQueue(
    @Query('status') status?: string,
  ) {
    if (status && status !== 'all') {
      return this.questionFlagService.getModerationQueue(status as any);
    }
    return this.questionFlagService.getModerationQueue(undefined, status === 'all');
  }

  @Patch('moderation/question-flags/:questionId/claim')
  @Action('update')
  async claimQuestionModeration(
    @Param('questionId') questionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const result = await this.questionFlagService.claimCase(questionId, req.user.id);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'claim_moderation_case', resource: 'moderation', resourceId: questionId, success: true },
    );
    return result;
  }

  @Patch('moderation/question-flags/:questionId/decision')
  @Action('update')
  async decideQuestionModeration(
    @Param('questionId') questionId: string,
    @Body() dto: { decision: 'resolve' | 'dismiss'; resolution?: string; resolutionNote?: string },
    @Req() req: AuthenticatedRequest,
  ) {
    const result = await this.questionFlagService.decideCase(questionId, req.user.id, dto as any);
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'resolve_moderation_case', resource: 'moderation', resourceId: questionId, success: true },
    );
    return result;
  }

  @Get('community/study-groups')
  @Action('read')
  async getStudyGroups(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.prisma.studyGroup.findMany({
      skip: (Math.max(1, Number(page) || 1) - 1) * Math.min(100, Math.max(1, Number(limit) || 20)),
      take: Math.min(100, Math.max(1, Number(limit) || 20)),
      orderBy: { createdAt: 'desc' },
      include: { members: { select: { id: true, status: true, role: true } } },
    });
  }

  @Get('notifications')
  @Action('read')
  async getNotifications(
    @Query('page') page = '1',
    @Query('limit') limit = '50',
  ) {
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;
    const [data, total] = await Promise.all([
      this.prisma.notification.findMany({
        where: { throttled: false },
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { id: true, email: true } } },
      }),
      this.prisma.notification.count({ where: { throttled: false } }),
    ]);
    return { data, meta: { total, page: Number(page), limit: take, totalPages: Math.ceil(total / take) } };
  }

  @Post('notifications/announcement')
  @Action('create')
  async createAnnouncement(
    @Body() body: { title: string; message: string; role?: string; priority?: 'low' | 'medium' | 'high' | 'urgent' },
    @Req() req: AuthenticatedRequest,
  ) {
    const title = body.title?.trim();
    const message = body.message?.trim();
    if (!title || !message) {
      throw new BadRequestException('Announcement title and message are required.');
    }
    const priority = ({ low: 'low', medium: 'medium', high: 'high', urgent: 'urgent' } as const)[body.priority || 'medium'];
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        isLocked: false,
        ...(body.role
          ? { userRoles: { some: { role: { name: body.role as any } } } }
          : {}),
      },
      select: { id: true },
      take: 10000,
    });
    let created = 0;
    for (const user of users) {
      await this.notificationsService.create(
        user.id,
        message,
        'announcement',
        { title, actionUrl: '/notifications' },
        priority as any,
        true,
        `announcement:${title}:${user.id}:${req.user.id}`,
      );
      created += 1;
    }
    await this.auditLogService.log(
      securityEventTypes.suspiciousActivity,
      req.user.id,
      req.ip || 'unknown',
      req.get?.('user-agent') || 'unknown',
      { action: 'create_announcement', resource: 'notifications', recipientCount: created, success: true },
    );
    return { created, recipientCount: users.length };
  }

  @Get('materials')
  @Action('read')
  async getMaterials(
    @Query('page') page = '1',
    @Query('limit') limit = '50',
  ) {
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;
    const [data, total] = await Promise.all([
      this.prisma.file.findMany({ skip, take, orderBy: { createdAt: 'desc' } }),
      this.prisma.file.count(),
    ]);
    return { data, meta: { total, page: Number(page), limit: take, totalPages: Math.ceil(total / take) } };
  }

  @Get('assessments')
  @Action('read')
  async getAssessments() {
    const [quizzes, questions, attempts] = await Promise.all([
      this.prisma.quiz.count(),
      this.prisma.question.count(),
      this.prisma.quizAttempt.count(),
    ]);
    return { quizzes, questions, attempts };
  }

  @Get('operations/summary')
  @Action('read')
  async getOperationsSummary() {
    const [pending, failed, stale] = await Promise.all([
      this.prisma.applicationOutboxEvent.count({ where: { processedAt: null, failedAt: null } }),
      this.prisma.applicationOutboxEvent.count({ where: { failedAt: { not: null } } }),
      this.prisma.applicationOutboxEvent.count({
        where: { processedAt: null, failedAt: null, createdAt: { lt: new Date(Date.now() - 10 * 60 * 1000) } },
      }),
    ]);
    return { outbox: { pending, failed, stale } };
  }



  @Get('xapi/statements')
  @ApiOperation({ summary: 'Get recent xAPI statements' })
  async getStatements(@Query('limit') limit = '50') {
    const take = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    return this.prisma.xapiStatement.findMany({
      orderBy: { occurredAt: 'desc' },
      take,
    });
  }

  @Get('material-events')
  @ApiOperation({ summary: 'Get recent material events' })
  async getMaterialEvents(@Query('limit') limit = '50') {
    const take = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    return this.prisma.materialEvent.findMany({
      orderBy: { lastOccurredAt: 'desc' },
      take,
    });
  }

  @Get('outbox/events')
  @Action('read')
  @ApiOperation({ summary: 'Inspect application outbox events' })
  async getOutboxEvents(
    @Query('state') state: OutboxEventState = 'pending',
    @Query('limit') limit = '50',
  ) {
    const supportedStates: OutboxEventState[] = [
      'pending',
      'processed',
      'failed',
    ];
    if (!supportedStates.includes(state)) {
      throw new BadRequestException('Unsupported outbox event state');
    }
    return this.outboxProcessor.inspectEvents(
      state,
      Number.parseInt(limit, 10) || 50,
    );
  }

  @Post('outbox/events/:id/replay')
  @Action('update')
  @ApiOperation({ summary: 'Replay an application outbox event' })
  async replayOutboxEvent(@Param('id') id: string) {
    await this.outboxProcessor.replayEvent(id);
    return { id, status: 'pending' };
  }
}
