import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Delete,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  HttpCode,
  Query,
  Headers,
  BadRequestException,
  Res,
  StreamableFile,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { MaterialsService } from '../services/materials.service';
import { MaterialStudyAiService } from '../services/material-study-ai.service';
import { MaterialType, User as PrismaUser, File } from '@prisma/client';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { RequireRole } from '#modules/auth/decorators/require-role.decorator';
import { Role } from '#modules/auth/constants/role.constants';
import { GetUser } from '#common/decorators/get-user.decorator';
import { Public } from '#common/decorators/public.decorator';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UseRoleRateLimitCategory } from '#common/decorators/role-rate-limit-category.decorator';

@ApiTags('Materials')
@Controller('materials')
@UseGuards(JwtAuthGuard)
@UseRoleRateLimitCategory('medical')
@ApiBearerAuth()
export class MaterialsController {
  private readonly logger = new Logger(MaterialsController.name);

  constructor(
    private readonly materialsService: MaterialsService,
    private readonly configService: ConfigService,
    private readonly materialStudyAi: MaterialStudyAiService,
  ) {}

  @Post('upload')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB max
      fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = new Set([
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'video/mp4',
          'video/mpeg',
          'video/quicktime',
          'video/x-msvideo',
          'video/webm',
        ]);
        const extension =
          file.originalname.split('.').pop()?.toLowerCase() ?? '';
        const normalizedMimeType = (file.mimetype || '').toLowerCase();
        const allowedExtensions = new Set([
          'pdf',
          'doc',
          'docx',
          'ppt',
          'pptx',
          'mp4',
          'mpg',
          'mpeg',
          'mov',
          'avi',
          'webm',
        ]);

        if (
          allowedMimeTypes.has(normalizedMimeType) ||
          allowedExtensions.has(extension)
        ) {
          callback(null, true);
          return;
        }

        callback(
          new BadRequestException(
            'Invalid file type. Allowed: PDF, Office Documents, and Video files.',
          ),
          false,
        );
      },
    }),
  )
  @ApiOperation({ summary: 'Upload a course material' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        courseId: {
          type: 'string',
          description:
            'Optional academic placement. Omit for a personal-file upload.',
        },
        unitId: {
          type: 'string',
          description: 'Optional unit placement within the selected course.',
        },
        topicId: {
          type: 'string',
          description: 'Optional topic within the selected unit.',
        },
        title: {
          type: 'string',
          description: 'Title of the material',
        },
        description: {
          type: 'string',
          description: 'Optional description of the material',
        },
        type: {
          type: 'string',
          enum: Object.values(MaterialType),
          description: 'Type of material (PDF, WORD, etc)',
        },
        category: {
          type: 'string',
          description: 'Category or Intent (e.g., Lecture Notes, Clinical)',
        },
        difficulty: {
          type: 'number',
          description: 'Difficulty level (0-1)',
        },
        tags: {
          type: 'string',
          description: 'Comma separated tags',
        },
        shareWithCourse: {
          type: 'boolean',
          description:
            'Share this material with enrolled students in its course. Defaults to false.',
        },
        storageProvider: {
          type: 'string',
          enum: ['app', 'google-drive'],
          description:
            'Choose app storage or the signed-in instructor’s connected Google Drive.',
        },
      },
      required: ['file', 'title'],
    },
  })
  async uploadFile(
    @UploadedFile() file: Express.Multer.File,
    @Body('courseId') courseId?: string,
    @Body('unitId') unitId?: string,
    @Body('topicId') topicId?: string,
    @Body('title') title?: string,
    @GetUser() user?: PrismaUser,
    @Body('description') description?: string,
    @Body('type') type?: MaterialType,
    @Body('category') category?: string,
    @Body('difficulty') difficulty?: number,
    @Body('tags') tags?: string,
    @Body('shareWithCourse') shareWithCourse?: string,
    @Body('storageProvider') storageProvider?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    if (storageProvider && !['app', 'google-drive'].includes(storageProvider)) {
      throw new BadRequestException('Unsupported material storage provider.');
    }
    const tagsArray = tags ? tags.split(',').map((t) => t.trim()) : undefined;

    return this.materialsService.uploadFile(
      file,
      user?.id || '',
      courseId,
      unitId,
      topicId,
      title || file.originalname,
      description,
      type,
      category,
      difficulty ? Number(difficulty) : undefined,
      tagsArray,
      shareWithCourse === 'true',
      storageProvider === 'google-drive' ? 'google-drive' : 'app',
    );
  }

  @Post('drive')
  @ApiOperation({
    summary:
      'Link a material from Google Drive to the signed-in user’s library',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        courseId: { type: 'string', description: 'Optional academic course placement.' },
        unitId: {
          type: 'string',
          description: 'Optional unit within the course.',
        },
        topicId: {
          type: 'string',
          description: 'Optional topic within the selected unit.',
        },
        shareWithCourse: { type: 'boolean' },
      },
      required: ['url', 'title'],
    },
  })
  async registerDriveMaterial(
    @Body()
    dto: {
      url: string;
      title: string;
      description?: string;
      courseId?: string;
      unitId?: string;
      topicId?: string;
      shareWithCourse?: boolean;
    },
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.registerGoogleDriveMaterial({
      ...dto,
      userId: user.id,
    });
  }

  @Get('drive/connection')
  @ApiOperation({
    summary: 'Check whether the signed-in user connected Google Drive',
  })
  async getDriveConnection(@GetUser() user: PrismaUser) {
    return this.materialsService.getGoogleDriveConnectionStatus(user.id);
  }

  @Get('drive/oauth-url')
  @ApiOperation({
    summary: 'Connect Google Drive for reading and saving course materials',
  })
  getDriveAuthorizationUrl(@GetUser() user: PrismaUser) {
    return {
      authorizationUrl: this.materialsService.getGoogleDriveAuthorizationUrl(
        user.id,
      ),
    };
  }

  @Delete('drive/connection')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Disconnect Google Drive from the signed-in account',
  })
  async disconnectDrive(@GetUser() user: PrismaUser): Promise<void> {
    await this.materialsService.disconnectGoogleDrive(user.id);
  }

  @Get('drive/oauth/callback')
  @Public()
  @ApiOperation({ summary: 'Complete Google Drive authorization' })
  async completeDriveAuthorization(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') oauthError: string,
    @Res() response: Response,
  ): Promise<void> {
    try {
      if (oauthError || !code || !state) {
        throw new BadRequestException(
          'Google Drive authorization was not completed.',
        );
      }
      await this.materialsService.completeGoogleDriveAuthorization(code, state);
      this.redirectAfterDriveAuthorization(response, true);
    } catch {
      this.logger.warn('Google Drive authorization failed.');
      this.redirectAfterDriveAuthorization(response, false);
    }
  }

  @Post('drive/folder-preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Preview supported files in a folder the signed-in Google account can access',
  })
  async previewDriveFolder(
    @Body('folderUrl') folderUrl: string,
    @GetUser() user: PrismaUser,
  ) {
    if (!folderUrl?.trim()) {
      throw new BadRequestException('Enter a Google Drive folder URL.');
    }
    return this.materialsService.previewGoogleDriveFolder(folderUrl, user.id);
  }

  @Post('drive/folder-link')
  @ApiOperation({
    summary:
      'Link selected Drive files to a course with optional unit/topic placement',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              fileId: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              courseId: {
                type: 'string',
                description: 'Required course placement.',
              },
              unitId: {
                type: 'string',
                description: 'Optional unit within the course.',
              },
              topicId: {
                type: 'string',
                description: 'Optional topic within the selected unit.',
              },
              shareWithCourse: { type: 'boolean' },
            },
            required: ['fileId', 'title', 'courseId'],
          },
        },
      },
      required: ['items'],
    },
  })
  async importDriveFolder(
    @Body('items')
    items: Array<{
      fileId: string;
      title: string;
      description?: string;
      courseId: string;
      unitId?: string;
      topicId?: string;
      shareWithCourse?: boolean;
    }>,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.linkGoogleDriveFolderFiles(items, user.id);
  }

  private redirectAfterDriveAuthorization(
    response: Response,
    connected: boolean,
  ): void {
    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    if (!frontendUrl) {
      response
        .status(500)
        .send(
          'Google Drive authorization completed, but FRONTEND_URL is not configured.',
        );
      return;
    }
    const redirectUrl = new URL('/study-planner/materials/upload', frontendUrl);
    redirectUrl.searchParams.set(
      connected ? 'driveConnected' : 'driveError',
      connected ? '1' : 'authorization_failed',
    );
    response.redirect(redirectUrl.toString());
  }

  @Post('attach')
  @RequireRole([Role.instructor, Role.admin])
  @ApiOperation({
    summary:
      'Attach an existing R2 library material to a new topic/unit/course (zero re-upload)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        sourceMaterialId: {
          type: 'string',
          description: 'ID of the existing material whose file to reuse',
        },
        title: { type: 'string' },
        description: { type: 'string' },
        topicId: {
          type: 'string',
          description: 'Optional topic within the selected unit.',
        },
        unitId: {
          type: 'string',
          description: 'Optional unit placement within the course.',
        },
        courseId: { type: 'string', description: 'Required course placement.' },
        type: { type: 'string' },
        shareWithCourse: { type: 'boolean' },
      },
      required: ['sourceMaterialId', 'title', 'courseId'],
    },
  })
  async attachExisting(
    @Body('sourceMaterialId') sourceMaterialId: string,
    @Body('title') title: string,
    @Body('topicId') topicId?: string,
    @Body('unitId') unitId?: string,
    @Body('courseId') courseId?: string,
    @Body('description') description?: string,
    @Body('type') type?: MaterialType,
    @Body('shareWithCourse') shareWithCourse?: boolean,
    @GetUser() user?: PrismaUser,
  ) {
    if (!sourceMaterialId) {
      throw new BadRequestException('sourceMaterialId is required');
    }
    return this.materialsService.attachExistingMaterial({
      sourceMaterialId,
      title: title || '',
      topicId,
      unitId,
      courseId,
      description,
      type,
      shareWithCourse,
      userId: user?.id || '',
    });
  }

  @Post('external')
  @ApiOperation({ summary: 'Register an external resource (link, video, etc)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        url: { type: 'string' },
        type: { type: 'string', enum: Object.values(MaterialType) },
        courseId: { type: 'string', description: 'Required course placement.' },
        unitId: {
          type: 'string',
          description: 'Optional unit within the course.',
        },
        topicId: {
          type: 'string',
          description: 'Optional topic within the selected unit.',
        },
        description: { type: 'string' },
      },
      required: ['title', 'url', 'type', 'courseId'],
    },
  })
  async registerExternalResource(
    @Body()
    dto: {
      title: string;
      url: string;
      type: MaterialType;
      courseId: string;
      unitId?: string;
      topicId?: string;
      description?: string;
    },
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.createExternalResource({
      ...dto,
      userId: user.id,
    });
  }

  @Get('recommended')
  @ApiOperation({
    summary:
      'Get material recommendations based on the authenticated user’s quiz performance',
  })
  async getRecommendedMaterials(@GetUser() user: PrismaUser) {
    return this.materialsService.getRecommendedMaterialsForUser(user.id);
  }

  @Get('paginated')
  @ApiOperation({ summary: 'Get paginated materials with scoping' })
  async getPaginated(
    @GetUser() user: PrismaUser,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 20,
    @Query('search') search?: string,
    @Query('type') type?: string,
    @Query('scope')
    scope?: 'all' | 'enrolled' | 'recommended' | 'owned' | 'shared' | 'starred',
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: 'asc' | 'desc',
    @Query('unitId') unitId?: string,
    @Query('courseId') courseId?: string,
    @Query('folderId') folderId?: string,
  ) {
    return this.materialsService.findAllPaginated({
      page: Number(page),
      limit: Number(limit),
      search,
      type,
      scope,
      userId: user.id,
      sortBy,
      sortOrder,
      unitId,
      courseId,
      folderId,
    });
  }

  @Get()
  @ApiOperation({ summary: 'Get all materials with optional filters' })
  @ApiQuery({ name: 'courseId', required: false })
  @ApiQuery({ name: 'unitId', required: false })
  @ApiQuery({ name: 'topicId', required: false })
  @ApiQuery({ name: 'type', required: false })
  async findAll(
    @GetUser() user: PrismaUser,
    @Query('courseId') courseId?: string,
    @Query('unitId') unitId?: string,
    @Query('topicId') topicId?: string,
    @Query('type') type?: MaterialType,
  ) {
    return this.materialsService.findAll({
      courseId,
      unitId,
      topicId,
      type,
      userId: user.id,
    });
  }

  // Moving static and prefixed routes before parameterized routes to avoid conflicts
  @Get('shared/:userId')
  @ApiOperation({ summary: 'Get materials shared with user' })
  async findSharedMaterials(
    @Param('userId') userId: string,
    @GetUser() requester: PrismaUser,
  ) {
    return this.materialsService.findSharedMaterials(userId, requester.id);
  }

  @Get('unit/:unitId')
  @ApiOperation({ summary: 'Get all materials for a unit' })
  async findMaterialsByUnitId(
    @Param('unitId') unitId: string,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.findMaterialsByUnitId(unitId, user.id);
  }

  @Get('files/:fileId/metadata')
  @ApiOperation({ summary: 'Get file metadata' })
  async getFileMetadata(
    @Param('fileId') fileId: string,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.getFileMetadata(fileId, user.id);
  }

  @Get('local/search')
  @ApiOperation({
    summary: 'Search files in local PHARMACY directory (dev mode only)',
  })
  @ApiQuery({ name: 'query', required: true, description: 'Search query' })
  async searchLocalFiles(@Query('query') query: string) {
    if (!query) {
      throw new BadRequestException('Search query is required');
    }
    return this.materialsService.searchLocalFiles(query);
  }

  @Get('local/browse')
  @ApiOperation({ summary: 'Browse local directory (dev mode only)' })
  @ApiQuery({
    name: 'path',
    required: false,
    description: 'Relative path to browse',
  })
  async listLocalDirectory(@Query('path') relativePath?: string) {
    return this.materialsService.listLocalDirectory(relativePath || '');
  }

  @Get('local/file')
  @ApiOperation({ summary: 'Get file from local storage (dev mode only)' })
  @ApiQuery({ name: 'path', required: true, description: 'File path' })
  async getLocalFile(
    @Query('path') filePath: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!filePath) {
      throw new BadRequestException('File path is required');
    }

    const { content, mimeType, fileName } =
      await this.materialsService.getLocalFile(filePath);

    response.set({
      'Content-Type': mimeType,
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Content-Length': content.length,
    });

    return new StreamableFile(content);
  }

  @Get('local/download')
  @ApiOperation({ summary: 'Download file from local storage (dev mode only)' })
  @ApiQuery({ name: 'path', required: true, description: 'File path' })
  async downloadLocalFile(
    @Query('path') filePath: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!filePath) {
      throw new BadRequestException('File path is required');
    }

    const { content, mimeType, fileName } =
      await this.materialsService.getLocalFile(filePath);

    response.set({
      'Content-Type': mimeType,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': content.length,
    });

    return new StreamableFile(content);
  }

  @Get('local/serve/:fileHash')
  @ApiOperation({ summary: 'Serve a local PDF file by hash' })
  async serveLocalPdf(
    @Param('fileHash') fileHash: string,
    @GetUser() user: PrismaUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!fileHash) {
      throw new BadRequestException('File hash is required');
    }

    const { content, mimeType, fileName } =
      await this.materialsService.serveLocalPdfByHash(fileHash, user.id);

    response.set({
      'Content-Type': mimeType,
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Content-Length': content.length,
      'Cache-Control': 'private, no-store',
    });

    return new StreamableFile(content);
  }

  @Get('folders')
  async listFolders(
    @GetUser() user: PrismaUser,
    @Query('parentId') parentId?: string,
  ) {
    return this.materialsService.listMaterialFolders(user.id, parentId);
  }

  @Post('folders')
  async createFolder(
    @GetUser() user: PrismaUser,
    @Body('name') name: string,
    @Body('parentId') parentId?: string,
  ) {
    return this.materialsService.createMaterialFolder(user.id, name, parentId);
  }

  @Patch('folders/:folderId')
  async updateFolder(
    @Param('folderId') folderId: string,
    @GetUser() user: PrismaUser,
    @Body() body: { name?: string; parentId?: string | null },
  ) {
    return this.materialsService.updateMaterialFolder(folderId, user.id, body);
  }

  @Post('folders/:folderId/share')
  async shareFolder(
    @Param('folderId') folderId: string,
    @GetUser() user: PrismaUser,
    @Body('userId') sharedWithUserId: string,
    @Body('permission') permission: 'view' | 'edit' = 'view',
  ) {
    return this.materialsService.shareMaterialFolder(
      folderId,
      user.id,
      sharedWithUserId,
      permission,
    );
  }

  @Delete('folders/:folderId/share')
  async revokeFolderShare(
    @Param('folderId') folderId: string,
    @GetUser() user: PrismaUser,
    @Body('userId') sharedWithUserId: string,
  ) {
    await this.materialsService.revokeMaterialFolderShare(
      folderId,
      user.id,
      sharedWithUserId,
    );
    return { success: true };
  }

  @Delete('folders/:folderId')
  async deleteFolder(
    @Param('folderId') folderId: string,
    @GetUser() user: PrismaUser,
  ) {
    await this.materialsService.deleteMaterialFolder(folderId, user.id);
    return { success: true };
  }

  @Patch(':id/folder')
  async moveToFolder(
    @Param('id') materialId: string,
    @GetUser() user: PrismaUser,
    @Body('folderId') folderId: string | null,
  ) {
    return this.materialsService.moveMaterialToFolder(
      materialId,
      folderId,
      user.id,
    );
  }

  @Patch(':id/star')
  async setStarred(
    @Param('id') materialId: string,
    @GetUser() user: PrismaUser,
    @Body('starred') starred: boolean,
  ) {
    return this.materialsService.setMaterialStarred(
      materialId,
      user.id,
      starred === true,
    );
  }

  @Get('recent')
  @ApiOperation({ summary: 'Get recently viewed materials for the current user' })
  async getRecentlyViewedMaterials(@GetUser() user: PrismaUser) {
    return this.materialsService.getRecentlyViewedMaterials(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get material by ID' })
  async findOne(@Param('id') id: string, @GetUser() user: PrismaUser) {
    return this.materialsService.findOne(id, user.id);
  }

  @Post(':id/study/index')
  @ApiOperation({ summary: 'Index extracted PDF pages for study tools' })
  async indexStudyPdf(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Body('pages') pages: string[],
  ) {
    return this.materialStudyAi.indexPdf(id, user.id, pages);
  }

  @Get(':id/study/search')
  @ApiOperation({ summary: 'Search indexed PDF study notes' })
  async searchStudyPdf(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Query('q') query: string,
  ) {
    return this.materialStudyAi.search(id, user.id, query);
  }

  @Post(':id/study/ask')
  @ApiOperation({ summary: 'Ask a cited question about an indexed PDF' })
  async askStudyPdf(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Body('question') question: string,
  ) {
    return this.materialStudyAi.ask(id, user.id, question);
  }

  @Post(':id/study/quiz')
  @ApiOperation({ summary: 'Generate a practice quiz from an indexed PDF' })
  async generateStudyQuiz(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Body('count') count?: number,
  ) {
    return this.materialStudyAi.generateQuiz(id, user.id, count ?? 5);
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Get material download URL' })
  async getDownloadUrl(@Param('id') id: string, @GetUser() user: PrismaUser) {
    return this.materialsService.getDownloadUrl(id, user.id);
  }

  @Get(':id/preview')
  @ApiOperation({ summary: 'Get material preview content' })
  async getPreviewContent(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { content, mimeType, fileName } =
      await this.materialsService.getMaterialPreviewContent(id, user.id);
    const safeFileName = fileName.replace(/["\r\n]/g, '_');

    response.set({
      'Content-Type': mimeType,
      'Content-Disposition': `inline; filename="${safeFileName}"`,
      'Content-Length': content.length,
      'Cache-Control': 'private, no-store',
    });

    return new StreamableFile(content);
  }

  @Get(':id/content')
  @ApiOperation({ summary: 'Download a Drive-backed material through MedTrack' })
  async getMaterialContent(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { content, mimeType, fileName } =
      await this.materialsService.getMaterialFileContent(id, user.id);
    const safeFileName = fileName.replace(/["\r\n]/g, '_');
    response.set({
      'Content-Type': mimeType,
      'Content-Disposition': `attachment; filename="${safeFileName}"`,
      'Content-Length': content.length,
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(content);
  }

  @Post(':id/track/view')
  @HttpCode(200)
  @ApiOperation({ summary: 'Track material view with optional page number' })
  async trackView(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
    @Body('page') page?: number,
  ) {
    await this.materialsService.trackView(id, user.id, page);
    return { success: true };
  }

  @Get(':id/with-url')
  @ApiOperation({ summary: 'Get material with file URL for frontend' })
  async getMaterialWithFileUrl(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.getMaterialWithFileUrl(id, user.id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: 'Get material statistics' })
  async getMaterialStats(
    @Param('id') id: string,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.getMaterialStats(id, user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete material' })
  async remove(@Param('id') id: string, @GetUser() user: PrismaUser) {
    await this.materialsService.remove(id, user.id);
    return { success: true };
  }

  @Patch(':id/share-with-course')
  @ApiOperation({
    summary: 'Share or unshare a material with enrolled course students',
  })
  async setCourseSharing(
    @Param('id') materialId: string,
    @Body('shared') shared: boolean,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.setCourseSharing(materialId, user.id, shared);
  }

  @Post(':id/share')
  @ApiOperation({ summary: 'Share material with another user' })
  async shareMaterial(
    @Param('id') materialId: string,
    @Body('userId') sharedWithUserId: string,
    @GetUser() user: PrismaUser,
  ) {
    return this.materialsService.shareMaterial(
      materialId,
      user.id,
      sharedWithUserId,
    );
  }

  @Delete(':id/share')
  @ApiOperation({ summary: 'Revoke a direct material share' })
  async revokeMaterialShare(
    @Param('id') materialId: string,
    @Body('userId') sharedWithUserId: string,
    @GetUser() user: PrismaUser,
  ) {
    await this.materialsService.revokeMaterialShare(
      materialId,
      user.id,
      sharedWithUserId,
    );
    return { success: true };
  }

  @Delete('files/:fileId')
  @ApiOperation({ summary: 'Delete a file' })
  async deleteFile(
    @Param('fileId') fileId: string,
    @GetUser() user: PrismaUser,
  ) {
    await this.materialsService.deleteFile(fileId, user.id);
    return { success: true };
  }

  @Post('convert')
  @RequireRole([Role.instructor, Role.admin])
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Convert a PPTX/slide file to PDF (async or sync)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        courseId: { type: 'string', description: 'Required course placement.' },
      },
      required: ['file', 'courseId'],
    },
  })
  async convertToPdf(
    @UploadedFile() file: Express.Multer.File,
    @Body('courseId') courseId: string,
    @GetUser() user: PrismaUser,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    if (!courseId?.trim()) {
      throw new BadRequestException(
        'Assign the converted material to a course.',
      );
    }
    return this.materialsService.convertToPdf(file, user.id, courseId);
  }

  @Post('local/register')
  @ApiOperation({
    summary: 'Register a local file material (for mapping and tracking)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        hash: { type: 'string' },
        filename: { type: 'string' },
        mimetype: { type: 'string' },
        size: { type: 'number' },
        courseId: { type: 'string', description: 'Required course placement.' },
        unitId: {
          type: 'string',
          description: 'Optional unit within the course.',
        },
      },
      required: ['hash', 'filename', 'mimetype', 'courseId'],
    },
  })
  async registerLocalMaterial(
    @Body('hash') hash: string,
    @Body('filename') filename: string,
    @Body('mimetype') mimetype: string,
    @Body('size') size: number,
    @Body('courseId') courseId: string,
    @Body('unitId') unitId?: string,
    @GetUser() user?: PrismaUser,
  ) {
    if (!hash || !filename || !mimetype || !courseId?.trim()) {
      throw new BadRequestException(
        'hash, filename, mimetype, and courseId are required',
      );
    }
    return this.materialsService.registerLocalMaterial({
      hash,
      filename,
      mimetype,
      size,
      courseId,
      unitId,
      userId: user?.id,
    });
  }

  @Post('local/progress')
  @ApiOperation({
    summary: 'Register progress for a local (client-side) material',
  })
  async registerLocalProgress(
    @Body('hash') hash: string | undefined,
    @Body('materialId') materialId: string | undefined,
    @Body('percent') percent: number,
    @Body('timeSpentSeconds') timeSpentSeconds?: number,
    @Body('lastPage') lastPage?: number,
    @Body('unitId') unitId?: string,
    @Body('expectedRevision') expectedRevision?: number,
    @Headers('X-Client-Timestamp') clientTimestampHeader?: string,
    @Headers('X-Idempotency-Key') idempotencyKey?: string,
    @GetUser() user?: PrismaUser,
  ) {
    if (!hash && !materialId) {
      throw new BadRequestException('hash or materialId is required');
    }
    const clientTimestamp =
      typeof clientTimestampHeader === 'string' &&
      /^\d+$/.test(clientTimestampHeader)
        ? Number(clientTimestampHeader)
        : NaN;
    if (!Number.isSafeInteger(clientTimestamp)) {
      throw new BadRequestException(
        'X-Client-Timestamp is required and must be epoch milliseconds.',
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
    if (
      typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      throw new BadRequestException(
        'expectedRevision is required and must be a non-negative safe integer.',
      );
    }
    // Normalize inputs
    const payload = {
      hash,
      materialId,
      percent,
      timeSpentSeconds: timeSpentSeconds || 0,
      lastPage,
      unitId,
      userId: user?.id,
      clientTimestamp,
      idempotencyKey,
      expectedRevision,
    };
    return this.materialsService.registerLocalProgress(payload);
  }

  @Post('files/:fileId/metadata')
  @ApiOperation({ summary: 'Update file metadata' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        mimetype: { type: 'string' },
        size: { type: 'number' },
        hash: { type: 'string' },
      },
    },
  })
  async updateFileMetadata(
    @Param('fileId') fileId: string,
    @Body() metadata: Partial<File>,
  ) {
    return this.materialsService.updateFileMetadata(fileId, metadata);
  }

  // ========================================
  // LOCAL FILE SYSTEM ENDPOINTS (DEV MODE)
  // ========================================
}
