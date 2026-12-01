import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MATERIAL_FILE_STORAGE,
  IFileStorage,
} from '#infrastructure/storage/file-storage.interface';

import { createHash, randomUUID } from 'crypto';
import { Readable } from 'stream';
import {
  hashBuffer,
  hashStreamAndCollect,
} from '#infrastructure/storage/hash.util';
import * as fs from 'fs/promises';
import * as path from 'path';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { handleServiceError, getErrorMessage } from '#common/utils';
import {
  Material,
  MaterialShare,
  MaterialType,
  File,
  Prisma,
  EnrollmentStatus,
  ProgressStatus,
  RoleName,
  MemberStatus,
  StudyGroupStatus,
} from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ProgressService } from './progress.service';
import { AiAnalyticsService } from '../../../ai-analytics/services/ai-analytics.service';
import { FtsUtils } from '#common/utils/fts.utils';
import { GoogleDriveService } from '#infrastructure/storage/google-drive.service';
// Local LibreOffice conversion removed. All document conversions are
// delegated to the Gotenberg service configured via `GOTENBERG_URL`.

import { GlobalSearchSyncService } from '#infrastructure/search/services/global-search-sync.service';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';

export interface RegisterExternalResourceDto {
  title: string;
  url: string;
  type: MaterialType;
  courseId?: string;
  description?: string;
  unitId?: string;
  topicId?: string;
  userId?: string;
  category?: string;
  difficulty?: number;
  tags?: string[];
  metadata?: any;
}

@Injectable()
export class MaterialsService {
  private readonly logger = new Logger(MaterialsService.name);
  private readonly storageProvider: 'local' | 's3';
  private readonly localStoragePath: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(MATERIAL_FILE_STORAGE) private readonly fileStorage: IFileStorage,
    private readonly eventEmitter: EventEmitter2,
    private readonly aiAnalyticsService: AiAnalyticsService,
    private readonly progressService: ProgressService,
    private readonly searchSync: GlobalSearchSyncService,
    private readonly googleDrive: GoogleDriveService,
  ) {
    this.storageProvider =
      this.configService.get<string>('MATERIAL_FILE_STORAGE_PROVIDER') ===
      'local'
        ? 'local'
        : 's3';
    this.localStoragePath =
      this.configService.get<string>('LOCAL_STORAGE_PATH') || './uploads';

    this.logger.log(
      `Materials service initialized with ${this.storageProvider} storage`,
      {
        localPath:
          this.storageProvider === 'local' ? this.localStoragePath : undefined,
      },
    );
  }

  private assertLocalStorageAvailable(): void {
    const environment = this.configService.get<string>('NODE_ENV');
    if (environment !== 'development' && environment !== 'test') {
      throw new ForbiddenException(
        'Local file browsing is only available in development and test environments.',
      );
    }
    if (this.storageProvider !== 'local') {
      throw new BadRequestException(
        'Local file access is only available in local storage mode',
      );
    }
  }

  /**
   * Search for files in the local PHARMACY directory
   */
  async searchLocalFiles(query: string): Promise<
    Array<{
      path: string;
      name: string;
      size: number;
      extension: string;
      directory: string;
    }>
  > {
    this.assertLocalStorageAvailable();

    try {
      const results: Array<{
        path: string;
        name: string;
        size: number;
        extension: string;
        directory: string;
      }> = [];

      const searchInDirectory = async (dir: string): Promise<void> => {
        try {
          const entries = await fs.readdir(dir, { withFileTypes: true });

          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);

            if (entry.isDirectory()) {
              await searchInDirectory(fullPath);
            } else if (entry.isFile()) {
              const lowerName = entry.name.toLowerCase();
              const lowerQuery = query.toLowerCase();

              if (lowerName.includes(lowerQuery)) {
                const stats = await fs.stat(fullPath);
                const ext = path.extname(entry.name).substring(1).toLowerCase();

                results.push({
                  path: fullPath,
                  name: entry.name,
                  size: stats.size,
                  extension: ext,
                  directory:
                    path.relative(this.localStoragePath, dir) || 'root',
                });
              }
            }
          }
        } catch (_error) {
          // Skip directories that can't be accessed
          this.logger.warn(`Cannot access directory: ${dir}`);
        }
      };

      await searchInDirectory(this.localStoragePath);

      this.logger.log('File search completed', {
        query,
        resultsCount: results.length,
      });

      return results;
    } catch (error) {
      this.logger.error('Error searching files', {
        error: (error as any)?.message,
      });
      throw new BadRequestException('Failed to search files');
    }
  }

  /**
   * Get file content from local storage
   */
  async getLocalFile(filePath: string): Promise<{
    content: Buffer;
    mimeType: string;
    fileName: string;
  }> {
    this.assertLocalStorageAvailable();

    try {
      // Security check: ensure the file is within the allowed storage path
      const resolvedStoragePath = path.resolve(this.localStoragePath);
      const resolvedPath = path.resolve(resolvedStoragePath, filePath);
      const relativeToStorage = path.relative(
        resolvedStoragePath,
        resolvedPath,
      );

      if (!(
        relativeToStorage === '' ||
        (!relativeToStorage.startsWith('..') &&
          !path.isAbsolute(relativeToStorage))
      )) {
        throw new ForbiddenException(
          'Access to file outside storage directory is not allowed',
        );
      }

      const content = await fs.readFile(resolvedPath);
      const fileName = path.basename(resolvedPath);
      const extension = path.extname(fileName).substring(1).toLowerCase();

      // Map extensions to MIME types
      const mimeTypes: Record<string, string> = {
        pdf: 'application/pdf',
        doc: 'application/msword',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ppt: 'application/vnd.ms-powerpoint',
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        xls: 'application/vnd.ms-excel',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        txt: 'text/plain',
        md: 'text/markdown',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        gif: 'image/gif',
        mp4: 'video/mp4',
        mp3: 'audio/mpeg',
        zip: 'application/zip',
      };

      const mimeType = mimeTypes[extension] || 'application/octet-stream';

      this.logger.log('Local file accessed', {
        fileName,
        size: content.length,
        mimeType,
      });

      return {
        content,
        mimeType,
        fileName,
      };
    } catch (error) {
      this.logger.error('Error accessing local file', {
        filePath,
        error: (error as any)?.message,
      });

      if (error instanceof ForbiddenException) {
        throw error;
      }

      throw new NotFoundException('File not found or cannot be accessed');
    }
  }

  /**
   * List files in a directory
   */
  async listLocalDirectory(relativePath: string = ''): Promise<
    Array<{
      name: string;
      type: 'file' | 'directory';
      size?: number;
      extension?: string;
      path: string;
    }>
  > {
    this.assertLocalStorageAvailable();

    try {
      const dirPath = path.join(this.localStoragePath, relativePath);

      // Security check: ensure requested directory is inside storage path
      const resolvedStoragePath = path.resolve(this.localStoragePath);
      const resolvedPath = path.resolve(dirPath);
      const relativeToStorage = path.relative(
        resolvedStoragePath,
        resolvedPath,
      );

      if (!(
        relativeToStorage === '' ||
        (!relativeToStorage.startsWith('..') &&
          !path.isAbsolute(relativeToStorage))
      )) {
        throw new ForbiddenException(
          'Access outside storage directory is not allowed',
        );
      }

      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const results: Array<{
        name: string;
        type: 'file' | 'directory';
        size?: number;
        extension?: string;
        path: string;
      }> = [];

      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        const relativePath = path.relative(this.localStoragePath, fullPath);

        if (entry.isDirectory()) {
          results.push({
            name: entry.name,
            type: 'directory',
            path: relativePath,
          });
        } else if (entry.isFile()) {
          const stats = await fs.stat(fullPath);
          const ext = path.extname(entry.name).substring(1).toLowerCase();

          results.push({
            name: entry.name,
            type: 'file',
            size: stats.size,
            extension: ext,
            path: relativePath,
          });
        }
      }

      this.logger.log('Directory listed', {
        path: relativePath || 'root',
        itemCount: results.length,
      });

      return results.sort((a, b) => {
        // Directories first, then files alphabetically
        if (a.type !== b.type) {
          return a.type === 'directory' ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });
    } catch (error) {
      this.logger.error('Error listing directory', {
        relativePath,
        error: (error as any)?.message,
      });

      if (error instanceof ForbiddenException) {
        throw error;
      }

      throw new NotFoundException('Directory not found or cannot be accessed');
    }
  }

  async create(material: Partial<Material>): Promise<Material> {
    try {
      const courseId = material.courseId?.trim();
      if (!courseId) {
        throw new BadRequestException('Assign this material to a course.');
      }
      await this.validateMaterialPlacement(
        courseId,
        material.unitId ?? undefined,
        material.topicId ?? undefined,
      );
      const newMaterial = await this.prisma.material.create({
        data: {
          title: material.title || 'Untitled',
          type: material.type || MaterialType.other,
          fileId: material.fileId,
          courseId,
          unitId: material.unitId || null,
          topicId: material.topicId || null,
          userId: material.userId || '',
          content: material.content,
          category: material.category,
          difficulty: material.difficulty,
          duration: material.duration,
          version: 1,
          metadata: material.metadata || {},
        },
        include: {
          unit: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });

      // Explicitly update FTS vector (replacing DB trigger)
      await FtsUtils.updateFtsVector(this.prisma, 'materials', newMaterial.id);

      // Sync to global search index
      await this.searchSync.syncEntity('material', newMaterial.id);

      this.logger.log('Material created', { materialId: newMaterial.id });
      return newMaterial;
    } catch (error) {
      handleServiceError(error, this.logger, 'create');
    }
  }

  async update(id: string, data: Partial<Material>): Promise<Material> {
    try {
      const current = await this.prisma.material.findUnique({
        where: { id },
        select: { version: true },
      });

      if (!current) {
        throw new NotFoundException(`Material with ID ${id} not found`);
      }

      const newVersion = current.version + 1;

      // Build update data, filtering out null/undefined values that conflict with Prisma types
      const updateData: any = { version: newVersion };
      Object.keys(data).forEach((key) => {
        if (
          data[key as keyof typeof data] !== null &&
          data[key as keyof typeof data] !== undefined
        ) {
          updateData[key] = data[key as keyof typeof data];
        }
      });

      const updated = await this.prisma.material.update({
        where: { id },
        data: updateData,
        include: {
          unit: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });

      // Mark old progress as stale
      await this.prisma.progress.updateMany({
        where: {
          materialId: id,
          materialVersion: { lt: newVersion },
        },
        data: {
          isStale: true,
        },
      });

      await FtsUtils.updateFtsVector(this.prisma, 'materials', updated.id);

      // Sync to global search index
      await this.searchSync.syncEntity('material', updated.id);

      this.logger.log('Material updated with new version', {
        materialId: id,
        newVersion,
      });
      return updated;
    } catch (error) {
      handleServiceError(error, this.logger, 'update');
    }
  }

  async findAll(options?: {
    courseId?: string;
    unitId?: string;
    topicId?: string;
    type?: MaterialType;
    userId?: string;
  }): Promise<Material[]> {
    try {
      const where: Prisma.MaterialWhereInput = {
        courseId: options?.courseId,
        unitId: options?.unitId,
        topicId: options?.topicId,
        type: options?.type,
      };
      if (options?.userId) {
        const courseEnrollment = {
          enrollments: {
            some: {
              userId: options.userId,
              status: {
                in: [EnrollmentStatus.active, EnrollmentStatus.completed],
              },
            },
          },
        };
        const courseManagement = {
          OR: [
            { createdById: options.userId },
            { instructors: { some: { userId: options.userId } } },
          ],
        };
        where.AND = [
          {
            OR: [
              { userId: options.userId },
              { shares: { some: { userId: options.userId } } },
              {
                AND: [
                  { metadata: { path: ['shareWithCourse'], not: false } },
                  {
                    OR: [
                      {
                        course: {
                          is: { ...courseEnrollment, status: 'published' },
                        },
                      },
                      {
                        unit: {
                          is: {
                            isPublished: true,
                            course: {
                              is: { ...courseEnrollment, status: 'published' },
                            },
                          },
                        },
                      },
                      { course: { is: courseManagement } },
                      { unit: { is: { course: { is: courseManagement } } } },
                    ],
                  },
                ],
              },
            ],
          },
        ];
      }
      const materials = await this.prisma.material.findMany({
        where,
        include: {
          unit: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      this.logger.log('Materials fetched', {
        count: materials.length,
        ...options,
      });
      return materials;
    } catch (error) {
      handleServiceError(error, this.logger, 'findAll');
    }
  }

  async getDownloadUrl(id: string, userId: string): Promise<string> {
    try {
      const material = await this.findOne(id);
      if (!material) {
        throw new NotFoundException(`Material with ID ${id} not found`);
      }
      await this.assertCanReadMaterial(material, userId);

      const signedUrl = await this.getMaterialDownloadUrl(id);

      // Track download event
      await this.enqueueMaterialAccessEvent('material.download', {
        materialId: id,
        userId,
        timestamp: new Date(),
      });

      return signedUrl;
    } catch (error) {
      handleServiceError(error, this.logger, 'getDownloadUrl');
    }
  }

  async trackView(
    materialId: string,
    userId: string,
    page?: number,
  ): Promise<void> {
    try {
      const material = await this.findOne(materialId, userId);
      if (!material) {
        throw new NotFoundException(`Material with ID ${materialId} not found`);
      }
      await this.assertCanReadMaterial(material, userId);

      // Emit view event for tracking
      await this.enqueueMaterialAccessEvent('material.view', {
        materialId,
        userId,
        page,
        timestamp: new Date(),
      });

      this.logger.log('Material view tracked', { materialId, userId, page });
    } catch (error) {
      handleServiceError(error, this.logger, 'trackView');
    }
  }

  async getMaterialStats(materialId: string, userId: string): Promise<{
    views: number;
    downloads: number;
    uniqueViewers: number;
  }> {
    try {
      const material = await this.findOne(materialId);
      if (!material) {
        throw new NotFoundException(`Material with ID ${materialId} not found`);
      }

      if (material.userId !== userId) {
        const unit = material.courseId || !material.unitId
          ? null
          : await this.prisma.unit.findUnique({
              where: { id: material.unitId },
              select: { courseId: true },
            });
        const courseId = material.courseId ?? unit?.courseId;
        if (!courseId) {
          throw new ForbiddenException(
            'Only the material owner can view these statistics.',
          );
        }
        await this.assertCanManageCourseMaterials(courseId, userId);
      }

      const [viewSummary, downloadSummary, uniqueViewers] = await Promise.all([
        this.prisma.materialEvent.aggregate({
          where: { materialId, eventType: 'view' },
          _sum: { viewCount: true },
        }),
        this.prisma.materialEvent.aggregate({
          where: { materialId, eventType: 'download' },
          _sum: { downloadCount: true },
        }),
        this.prisma.materialEvent.count({
          where: { materialId, eventType: 'view' },
        }),
      ]);

      return {
        views: viewSummary._sum.viewCount ?? 0,
        downloads: downloadSummary._sum.downloadCount ?? 0,
        uniqueViewers,
      };
    } catch (error) {
      handleServiceError(error, this.logger, 'getMaterialStats');
    }
  }

  async getRecentlyViewedMaterials(
    userId: string,
  ): Promise<Array<Material & { lastViewedAt: Date }>> {
    try {
      const events = await this.prisma.materialEvent.findMany({
        where: { userId, eventType: 'view' },
        orderBy: { lastOccurredAt: 'desc' },
        take: 30,
        include: {
          material: {
            include: {
              unit: { include: { course: true } },
              user: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
      });

      const recent: Array<Material & { lastViewedAt: Date }> = [];
      for (const event of events) {
        try {
          await this.assertCanReadMaterial(event.material, userId);
          recent.push({
            ...event.material,
            lastViewedAt: event.lastOccurredAt,
          });
          if (recent.length === 8) break;
        } catch (error) {
          if (error instanceof ForbiddenException) continue;
          throw error;
        }
      }
      return recent;
    } catch (error) {
      handleServiceError(error, this.logger, 'getRecentlyViewedMaterials');
    }
  }

  async findOne(id: string, userId?: string): Promise<Material> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id },
        include: {
          unit: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      if (!material) {
        throw new NotFoundException(`Material with ID ${id} not found`);
      }
      if (userId) await this.assertCanReadMaterial(material, userId);
      this.logger.log('Material fetched', { materialId: id });
      return material;
    } catch (error) {
      handleServiceError(error, this.logger, 'findOne');
    }
  }

  async findMaterialsByUnitId(
    unitId: string,
    userId?: string,
  ): Promise<Material[]> {
    try {
      const materials = await this.prisma.material.findMany({
        where: userId
          ? {
              unitId,
              OR: [
                { userId },
                { shares: { some: { userId } } },
                {
                  AND: [
                    { metadata: { path: ['shareWithCourse'], not: false } },
                    {
                      unit: {
                        course: {
                          status: 'published',
                          enrollments: {
                            some: {
                              userId,
                              status: { in: ['active', 'completed'] },
                            },
                          },
                        },
                        isPublished: true,
                      },
                    },
                  ],
                },
                {
                  unit: {
                    course: {
                      OR: [
                        { createdById: userId },
                        { instructors: { some: { userId } } },
                      ],
                    },
                  },
                },
              ],
            }
          : { unitId },
        include: {
          unit: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      this.logger.log('Materials fetched by unitId', {
        unitId,
        count: materials.length,
      });
      return materials;
    } catch (error) {
      handleServiceError(error, this.logger, 'findMaterialsByUnitId');
    }
  }

  async remove(id: string, userId: string): Promise<void> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id },
        select: { userId: true, fileId: true, metadata: true },
      });

      if (!material) {
        throw new NotFoundException(`Material with ID ${id} not found`);
      }

      if (material.userId !== userId) {
        // In a real app, also check for an 'ADMIN' role here
        throw new ForbiddenException(
          'You are not authorized to delete this material.',
        );
      }
      if (material.fileId && material.userId !== userId) {
        throw new ForbiddenException(
          'Only the material owner or an authorized administrator can delete this file.',
        );
      }

      const metadata =
        material.metadata &&
        typeof material.metadata === 'object' &&
        !Array.isArray(material.metadata)
          ? (material.metadata as Record<string, unknown>)
          : {};
      if (
        metadata.sourceProvider === 'google-drive' &&
        metadata.driveManagedByApp === true
      ) {
        const driveFileId =
          typeof metadata.driveFileId === 'string' ? metadata.driveFileId : '';
        const driveOwnerId =
          typeof metadata.driveAuthUserId === 'string'
            ? metadata.driveAuthUserId
            : userId;
        const otherReferences = driveFileId
          ? await this.prisma.material.count({
              where: {
                id: { not: id },
                metadata: { path: ['driveFileId'], equals: driveFileId },
              },
            })
          : 0;
        if (driveFileId && otherReferences === 0) {
          await this.googleDrive.deletePersonalMaterial(driveOwnerId, driveFileId);
        }
        if (typeof metadata.drivePreviewFileId === 'string') {
          await this.googleDrive.deletePersonalMaterial(
            driveOwnerId,
            metadata.drivePreviewFileId,
          );
        }
      }

      await this.prisma.material.delete({ where: { id } });
      this.logger.log('Material deleted', { materialId: id, userId });
    } catch (error) {
      handleServiceError(error, this.logger, 'remove');
    }
  }

  async uploadFile(
    file: Express.Multer.File,
    userId: string,
    courseId?: string,
    unitId?: string,
    topicId?: string,
    title?: string,
    description?: string,
    type?: MaterialType,
    category?: string,
    difficulty?: number,
    tags?: string[],
    shareWithCourse = false,
    storageProvider: 'app' | 'google-drive' = 'app',
  ): Promise<Material> {
    try {
      courseId = courseId?.trim();
      unitId = unitId?.trim();
      topicId = topicId?.trim();
      if (!file) {
        throw new BadRequestException('No file uploaded');
      }

      const allowedMimeTypes = [
        'application/pdf',
        'application/msword', // doc
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // docx
        'application/vnd.ms-powerpoint', // ppt
        'application/vnd.openxmlformats-officedocument.presentationml.presentation', // pptx
        'video/mp4',
        'video/mpeg',
        'video/quicktime',
        'video/x-msvideo',
        'video/webm',
      ];
      const extensionMimeTypes: Record<string, string> = {
        pdf: 'application/pdf',
        doc: 'application/msword',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ppt: 'application/vnd.ms-powerpoint',
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        mp4: 'video/mp4',
        mpg: 'video/mpeg',
        mpeg: 'video/mpeg',
        mov: 'video/quicktime',
        avi: 'video/x-msvideo',
        webm: 'video/webm',
      };
      const detectedMimeType = (file.mimetype || '').toLowerCase();
      const extension = file.originalname?.split('.').pop()?.toLowerCase();
      const resolvedMimeType =
        detectedMimeType ||
        (extension ? extensionMimeTypes[extension] || '' : '');

      if (!allowedMimeTypes.includes(resolvedMimeType)) {
        throw new BadRequestException(
          `Invalid file type. Allowed: PDF, Office Documents, and Video files.`,
        );
      }

      const maxSize = 50 * 1024 * 1024; // 50MB
      if (file.size > maxSize) {
        throw new BadRequestException('File too large. Maximum size is 50MB.');
      }

      if (courseId) {
        await this.validateMaterialPlacement(courseId, unitId, topicId);
        await this.assertCanManageCourseMaterials(courseId, userId);
      } else if (unitId || topicId) {
        throw new BadRequestException(
          'A unit or topic requires an academic course placement.',
        );
      }
      if (shareWithCourse && !courseId) {
        throw new BadRequestException(
          'Assign a course before sharing this material with a class.',
        );
      }

      // Calculate file hash for deduplication (streaming-friendly)
      let fileHash: string;
      let uploadBuffer: Buffer | Uint8Array = file.buffer;

      if ((file as any).stream && !(file.buffer && file.buffer.length > 0)) {
        const result = await hashStreamAndCollect(
          (file as any).stream as Readable,
        );
        fileHash = result.hash;
        uploadBuffer = result.buffer;
      } else if (file.buffer) {
        fileHash = await hashBuffer(file.buffer);
      } else {
        fileHash = createHash('sha256').update(Buffer.from('')).digest('hex');
      }

      if (storageProvider === 'google-drive') {
        if (!(await this.googleDrive.isUserConnected(userId))) {
          throw new BadRequestException(
            'Connect Google Drive before uploading this course material.',
          );
        }
        return await this.createDriveBackedMaterial({
          file,
          content: Buffer.from(uploadBuffer),
          mimeType: resolvedMimeType,
          userId,
          courseId,
          unitId,
          topicId,
          title,
          description,
          type,
          category,
          difficulty,
          tags,
          shareWithCourse,
        });
      }

      // Check if file already exists
      const existingFile = await this.prisma.file.findFirst({
        where: { hash: fileHash },
      });

      let fileRecord;

      if (existingFile) {
        this.logger.warn('Duplicate file detected, reusing existing file', {
          hash: fileHash,
          existingFileId: existingFile.id,
        });
        fileRecord = existingFile;
      } else {
        const sanitizedFilename = file.originalname.replace(/[^\w\s.-]/g, '');
        const fileKey = `materials/${fileHash}-${sanitizedFilename}`;

        const metadata: Record<string, string> = {
          'original-filename': sanitizedFilename,
          'upload-date': new Date().toISOString(),
          'user-id': userId,
          hash: fileHash,
        };

        await this.fileStorage.uploadBuffer(
          fileKey,
          uploadBuffer,
          file.mimetype,
          metadata,
        );

        this.logger.log('File uploaded to storage provider', {
          fileKey,
          userId,
          unitId,
        });

        fileRecord = await this.prisma.file.create({
          data: {
            filename: file.originalname,
            mimetype: file.mimetype,
            size: file.size,
            hash: fileHash,
            key: fileKey,
            uploadedById: userId,
          },
        });
      }

      let previewFileRecord = null;
      // Convert Office documents to PDF via Gotenberg
      const officeMimeTypes = [
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ];

      if (officeMimeTypes.includes(file.mimetype)) {
        this.logger.log('Sending document to Gotenberg for PDF conversion...');
        try {
          const formData = new FormData();
          formData.append(
            'files',
            new Blob([uploadBuffer as any]),
            file.originalname,
          );

          const gotenbergUrl = this.configService.get<string>('GOTENBERG_URL');
          const response = await fetch(
            `${gotenbergUrl}/forms/libreoffice/convert`,
            {
              method: 'POST',
              body: formData,
            },
          );

          if (!response.ok) {
            this.logger.error(
              `Gotenberg conversion failed: ${response.status} ${response.statusText}`,
            );
          } else {
            const pdfArrayBuffer = await response.arrayBuffer();
            const pdfBuffer = Buffer.from(pdfArrayBuffer);
            const pdfHash = await hashBuffer(pdfBuffer);

            // Check if preview already exists
            const existingPreview = await this.prisma.file.findFirst({
              where: { hash: pdfHash },
            });

            if (existingPreview) {
              previewFileRecord = existingPreview;
            } else {
              const previewFilename =
                file.originalname.replace(/\.[^/.]+$/, '') + '.pdf';
              const sanitizedPreviewName = previewFilename.replace(
                /[^\w\s.-]/g,
                '',
              );
              const previewKey = `materials/previews/${pdfHash}-${sanitizedPreviewName}`;

              await this.fileStorage.uploadBuffer(
                previewKey,
                pdfBuffer,
                'application/pdf',
                {
                  'original-filename': sanitizedPreviewName,
                  'upload-date': new Date().toISOString(),
                  'user-id': userId,
                  hash: pdfHash,
                },
              );

              previewFileRecord = await this.prisma.file.create({
                data: {
                  filename: previewFilename,
                  mimetype: 'application/pdf',
                  size: pdfBuffer.length,
                  hash: pdfHash,
                  key: previewKey,
                  uploadedById: userId,
                },
              });
              this.logger.log(
                'Gotenberg conversion successful, saved preview file.',
              );
            }
          }
        } catch (convertErr) {
          this.logger.error('Error connecting to Gotenberg', {
            error: (convertErr as Error).message,
          });
        }
      }

      const eventId = randomUUID();
      const timestamp = new Date();
      const material = await this.prisma.$transaction(async (transaction) => {
        const createdMaterial = await transaction.material.create({
          data: {
            title: title || file.originalname,
            description,
            type: type || MaterialType.other,
            fileId: fileRecord.id,
            previewFileId: previewFileRecord?.id || null,
            courseId: courseId || null,
            unitId: unitId || null,
            topicId: topicId || null,
            userId,
            category,
            difficulty: difficulty || 0.5,
            metadata: { ...(tags ? { tags } : {}), shareWithCourse },
          },
          include: {
            file: true,
            previewFile: true,
            unit: true,
            user: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        await writeApplicationOutboxEvent(transaction, {
          eventType: 'material.upload',
          aggregateId: createdMaterial.id,
          dedupeKey: `material-upload:${createdMaterial.id}`,
          payload: {
            materialId: createdMaterial.id,
            userId,
            eventId,
            timestamp: timestamp.toISOString(),
          },
        });
        return createdMaterial;
      });

      // Explicitly update FTS vector (replacing DB trigger)
      await FtsUtils.updateFtsVector(this.prisma, 'materials', material.id);

      // Sync to global search index
      await this.searchSync.syncEntity('material', material.id);

      this.logger.log('Material created', { materialId: material.id, userId });
      return material;
    } catch (error) {
      handleServiceError(error, this.logger, 'uploadFile');
    }
  }

  private async createDriveBackedMaterial(input: {
    file: Express.Multer.File;
    content: Buffer;
    mimeType: string;
    userId: string;
    courseId?: string;
    unitId?: string;
    topicId?: string;
    title?: string;
    description?: string;
    type?: MaterialType;
    category?: string;
    difficulty?: number;
    tags?: string[];
    shareWithCourse: boolean;
  }): Promise<Material> {
    const driveFile = await this.googleDrive.uploadPersonalMaterial(
      input.userId,
      input.file.originalname,
      input.mimeType,
      input.content,
    );
    if (!driveFile.id || !driveFile.mimeType) {
      throw new BadRequestException(
        'Google Drive did not return the uploaded file details.',
      );
    }

    const driveType =
      input.type ??
      (input.mimeType === 'application/pdf' ||
      input.mimeType.startsWith('application/vnd.google-apps.')
        ? MaterialType.pdf
        : input.mimeType.startsWith('video/')
          ? MaterialType.video
          : input.mimeType.includes('powerpoint') ||
              input.mimeType.includes('presentation')
            ? MaterialType.slide
            : MaterialType.other);
    const metadata = {
      ...(input.tags ? { tags: input.tags } : {}),
      shareWithCourse: input.shareWithCourse,
      sourceProvider: 'google-drive',
      driveFileId: driveFile.id,
      driveFileName: driveFile.name || input.file.originalname,
      driveMimeType: driveFile.mimeType,
      driveAuthUserId: input.userId,
      driveManagedByApp: true,
    };
    const eventId = randomUUID();
    const timestamp = new Date();
    let material: Material;

    try {
      material = await this.prisma.$transaction(async (transaction) => {
        const createdMaterial = await transaction.material.create({
          data: {
            title: input.title || input.file.originalname,
            description: input.description,
            type: driveType,
            courseId: input.courseId,
            unitId: input.unitId || null,
            topicId: input.topicId || null,
            userId: input.userId,
            category: input.category,
            difficulty: input.difficulty || 0.5,
            metadata,
          },
          include: {
            file: true,
            previewFile: true,
            unit: true,
            user: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        await writeApplicationOutboxEvent(transaction, {
          eventType: 'material.upload',
          aggregateId: createdMaterial.id,
          dedupeKey: `material-upload:${createdMaterial.id}`,
          payload: {
            materialId: createdMaterial.id,
            userId: input.userId,
            eventId,
            timestamp: timestamp.toISOString(),
          },
        });
        return createdMaterial;
      });
    } catch (error) {
      try {
        await this.googleDrive.deletePersonalMaterial(input.userId, driveFile.id);
      } catch (cleanupError) {
        this.logger.error(
          'Failed to remove a Drive upload after its material record could not be created',
          cleanupError,
        );
      }
      throw error;
    }

    await FtsUtils.updateFtsVector(this.prisma, 'materials', material.id);
    await this.searchSync.syncEntity('material', material.id);
    this.logger.log('Drive-backed course material created', {
      materialId: material.id,
      userId: input.userId,
      driveFileId: driveFile.id,
    });
    return material;
  }

  /**
   * Attach an already-uploaded R2 file as a new Material record on a different
   * topic/unit/course — zero bytes re-uploaded, just a new DB row pointing at
   * the same fileId.
   */
  async attachExistingMaterial(dto: {
    sourceMaterialId: string;
    title: string;
    topicId?: string;
    unitId?: string;
    courseId?: string;
    folderId?: string;
    userId: string;
    description?: string;
    type?: MaterialType;
    shareWithCourse?: boolean;
  }): Promise<Material> {
    const courseId = dto.courseId?.trim();
    const unitId = dto.unitId?.trim();
    const topicId = dto.topicId?.trim();
    if (!courseId) {
      throw new BadRequestException('Assign this material to a course.');
    }
    await this.assertCanUploadToPlatformLibrary(dto.userId);
    const source = await this.prisma.material.findUnique({
      where: { id: dto.sourceMaterialId },
      include: { file: true },
    });
    if (!source) {
      throw new NotFoundException(
        `Source material ${dto.sourceMaterialId} not found`,
      );
    }
    if (!source.fileId) {
      throw new BadRequestException(
        'Source material has no associated file in R2 storage',
      );
    }

    await this.validateMaterialPlacement(courseId, unitId, topicId);
    await this.assertCanManageCourseMaterials(courseId, dto.userId);

    const material = await this.prisma.material.create({
      data: {
        title: dto.title || source.title,
        description: dto.description ?? source.description,
        type: dto.type ?? source.type,
        fileId: source.fileId,
        previewFileId: source.previewFileId ?? null,
        courseId,
        unitId: unitId ?? null,
        topicId: topicId ?? null,
        userId: dto.userId,
        category: source.category,
        difficulty: source.difficulty,
        metadata: {
          ...((source.metadata as Record<string, unknown> | null) ?? {}),
          ...(dto.shareWithCourse === undefined
            ? {}
            : { shareWithCourse: dto.shareWithCourse }),
        },
      },
      include: {
        file: true,
        unit: true,
        user: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    await FtsUtils.updateFtsVector(this.prisma, 'materials', material.id);
    await this.searchSync.syncEntity('material', material.id);

    this.eventEmitter.emit('material.attach', {
      materialId: material.id,
      sourceMaterialId: dto.sourceMaterialId,
      fileId: source.fileId,
      topicId: dto.topicId,
      unitId: dto.unitId,
      courseId: dto.courseId,
      userId: dto.userId,
      timestamp: new Date(),
    });

    this.logger.log('Material attached from existing R2 library', {
      newMaterialId: material.id,
      sourceMaterialId: dto.sourceMaterialId,
    });
    return material;
  }

  async registerGoogleDriveMaterial(dto: {
    url: string;
    title: string;
    description?: string;
    courseId?: string;
    unitId?: string;
    topicId?: string;
    userId: string;
    shareWithCourse?: boolean;
  }): Promise<Material> {
    const courseId = dto.courseId?.trim();
    const unitId = dto.unitId?.trim() || undefined;
    const topicId = dto.topicId?.trim() || undefined;
    if (courseId) {
      await this.validateMaterialPlacement(courseId, unitId, topicId);
      if (dto.shareWithCourse) {
        await this.assertCanUploadToPlatformLibrary(dto.userId);
        await this.assertCanManageCourseMaterials(courseId, dto.userId);
      } else {
        await this.assertCanAssignPrivateDriveMaterial(courseId, dto.userId);
      }
    } else if (unitId || topicId) {
      throw new BadRequestException(
        'A unit or topic requires an academic course placement.',
      );
    } else if (dto.shareWithCourse) {
      throw new BadRequestException(
        'Assign a course before sharing this material with a class.',
      );
    }
    const driveFile = await this.googleDrive.getSharedDriveFile(
      dto.url,
      dto.userId,
    );
    const mimeType = driveFile.mimeType || '';
    const supportedGoogleDocs = new Set([
      'application/vnd.google-apps.document',
      'application/vnd.google-apps.spreadsheet',
      'application/vnd.google-apps.presentation',
    ]);
    if (mimeType !== 'application/pdf' && !supportedGoogleDocs.has(mimeType)) {
      throw new BadRequestException(
        'Drive materials currently support PDF, Google Docs, Sheets, and Slides files.',
      );
    }

    const personalDriveConnection = await this.googleDrive.isUserConnected(
      dto.userId,
    );
    const material = await this.prisma.material.create({
      data: {
        title: dto.title.trim() || driveFile.name || 'Drive material',
        description: dto.description,
        type: MaterialType.pdf,
        courseId,
        unitId,
        topicId,
        userId: dto.userId,
        category: 'Course Material',
        content: null,
        metadata: {
          sourceProvider: 'google-drive',
          driveFileId: driveFile.id,
          driveId: driveFile.driveId ?? null,
          driveMimeType: mimeType,
          ...(personalDriveConnection ? { driveAuthUserId: dto.userId } : {}),
          isExternal: true,
          shareWithCourse: dto.shareWithCourse === true,
        },
      },
    });

    await FtsUtils.updateFtsVector(this.prisma, 'materials', material.id);
    await this.searchSync.syncEntity('material', material.id);
    return material;
  }

  async previewGoogleDriveFolder(folderUrl: string, userId: string) {
    return this.googleDrive.listSharedDriveFolder(folderUrl, userId);
  }

  getGoogleDriveConnectionStatus(userId: string) {
    return this.googleDrive.getConnectionStatus(userId);
  }

  getGoogleDriveAuthorizationUrl(userId: string) {
    return this.googleDrive.getAuthorizationUrl(userId);
  }

  completeGoogleDriveAuthorization(code: string, state: string) {
    return this.googleDrive.completeAuthorization(code, state);
  }

  disconnectGoogleDrive(userId: string) {
    return this.googleDrive.disconnectUser(userId);
  }

  async linkGoogleDriveFolderFiles(
    items: Array<{
      fileId: string;
      title: string;
      description?: string;
      courseId: string;
      unitId?: string;
      topicId?: string;
      shareWithCourse?: boolean;
    }>,
    userId: string,
  ) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException(
        'Select at least one supported Drive file to link.',
      );
    }
    if (items.length > 200) {
      throw new BadRequestException('Link no more than 200 files at a time.');
    }

    const seenFileIds = new Set<string>();
    const results: Array<{
      fileId: string;
      title: string;
      status: 'linked' | 'already-linked' | 'failed';
      materialId?: string;
      error?: string;
    }> = [];

    for (const item of items) {
      if (
        !item.fileId ||
        !item.title?.trim() ||
        !item.courseId?.trim() ||
        (item.unitId && !item.courseId) ||
        (item.topicId && !item.unitId) ||
        (item.shareWithCourse && !item.courseId) ||
        seenFileIds.has(item.fileId)
      ) {
        results.push({
          fileId: item.fileId || '',
          title: item.title || '',
          status: 'failed',
          error:
            'Each file needs a unique ID, title, and course; unit/topic placement must follow the course hierarchy.',
        });
        continue;
      }
      seenFileIds.add(item.fileId);

      try {
        const existing = await this.prisma.material.findFirst({
          where: {
            userId,
            metadata: { path: ['driveFileId'], equals: item.fileId },
          },
          select: { id: true, title: true },
        });
        if (existing) {
          results.push({
            fileId: item.fileId,
            title: existing.title,
            status: 'already-linked',
            materialId: existing.id,
          });
          continue;
        }

        const material = await this.registerGoogleDriveMaterial({
          url: `https://drive.google.com/file/d/${encodeURIComponent(item.fileId)}/view`,
          title: item.title.trim(),
          description: item.description,
          courseId: item.courseId,
          unitId: item.unitId,
          topicId: item.topicId,
          shareWithCourse: item.shareWithCourse === true,
          userId,
        });
        results.push({
          fileId: item.fileId,
          title: material.title,
          status: 'linked',
          materialId: material.id,
        });
      } catch (error) {
        this.logger.warn('Drive folder item link failed', {
          fileId: item.fileId,
          userId,
          error: getErrorMessage(error),
        });
        results.push({
          fileId: item.fileId,
          title: item.title,
          status: 'failed',
          error: getErrorMessage(error),
        });
      }
    }

    return {
      linked: results.filter(({ status }) => status === 'linked').length,
      alreadyLinked: results.filter(({ status }) => status === 'already-linked')
        .length,
      failed: results.filter(({ status }) => status === 'failed').length,
      results,
    };
  }

  async setCourseSharing(
    materialId: string,
    userId: string,
    shared: boolean,
  ): Promise<Material> {
    await this.assertCanUploadToPlatformLibrary(userId);
    const material = await this.prisma.material.findUnique({
      where: { id: materialId },
    });
    if (!material) throw new NotFoundException('Material not found.');

    const courseId =
      material.courseId ||
      (material.unitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: material.unitId },
              select: { courseId: true },
            })
          )?.courseId
        : undefined);
    if (!courseId) {
      throw new BadRequestException(
        'Assign this material to a course before sharing it with a class.',
      );
    }
    await this.validateMaterialPlacement(
      courseId,
      material.unitId ?? undefined,
      material.topicId ?? undefined,
    );

    await this.assertCanManageCourseMaterials(courseId, userId);

    const currentMetadata =
      material.metadata &&
      typeof material.metadata === 'object' &&
      !Array.isArray(material.metadata)
        ? (material.metadata as Record<string, unknown>)
        : {};
    const updatedMaterial = await this.prisma.material.update({
      where: { id: materialId },
      data: {
        metadata: { ...currentMetadata, shareWithCourse: shared },
      },
    });
    await this.searchSync.syncEntity('material', updatedMaterial.id);
    return updatedMaterial;
  }

  private async validateMaterialPlacement(
    courseId?: string,
    unitId?: string,
    topicId?: string,
  ): Promise<void> {
    const assignedCourseId = courseId?.trim();
    const assignedUnitId = unitId?.trim();
    const assignedTopicId = topicId?.trim();
    if (!assignedCourseId)
      throw new BadRequestException('Assign this material to a course.');

    const course = await this.prisma.course.findUnique({
      where: { id: assignedCourseId },
      select: { id: true },
    });
    if (!course) throw new NotFoundException('Course not found');
    if (!assignedUnitId) {
      if (assignedTopicId) {
        throw new BadRequestException(
          'Choose a unit before assigning a topic.',
        );
      }
      return;
    }

    const unit = await this.prisma.unit.findUnique({
      where: { id: assignedUnitId },
      select: { id: true, courseId: true },
    });
    if (!unit) {
      throw new NotFoundException('Unit not found');
    }
    if (unit.courseId !== assignedCourseId) {
      throw new BadRequestException(
        'The selected unit does not belong to the selected course.',
      );
    }

    if (!assignedTopicId) return;
    const topic = await this.prisma.topic.findUnique({
      where: { id: assignedTopicId },
      select: { unitId: true },
    });
    if (!topic) {
      throw new NotFoundException('Topic not found');
    }
    if (topic.unitId !== unit.id) {
      throw new BadRequestException(
        'The selected topic does not belong to the selected unit.',
      );
    }
  }

  private async assertCanUploadToPlatformLibrary(
    userId: string,
  ): Promise<void> {
    const roles = await this.prisma.userRole.findMany({
      where: { userId },
      select: { role: { select: { name: true } } },
    });
    if (
      !roles.some(
        ({ role }) =>
          role.name === RoleName.instructor || role.name === RoleName.admin,
      )
    ) {
      throw new ForbiddenException(
        'Only instructors can add or manage materials in the MedTrack library. Link personal files from Google Drive instead.',
      );
    }
  }

  private async assertCanManageCourseMaterials(
    courseId: string,
    userId: string,
  ): Promise<void> {
    const [course, instructorAssignment, roles] = await Promise.all([
      this.prisma.course.findUnique({
        where: { id: courseId },
        select: { createdById: true },
      }),
      this.prisma.courseInstructor.findUnique({
        where: { courseId_userId: { courseId, userId } },
        select: { id: true },
      }),
      this.prisma.userRole.findMany({
        where: { userId },
        select: { role: { select: { name: true } } },
      }),
    ]);
    if (!course) throw new NotFoundException('Course not found.');

    const isAdmin = roles.some(
      (userRole) => userRole.role.name === RoleName.admin,
    );
    if (course.createdById !== userId && !instructorAssignment && !isAdmin) {
      throw new ForbiddenException(
        'Only this course’s instructors can manage its materials.',
      );
    }
  }

  private async assertCanAssignPrivateDriveMaterial(
    courseId: string,
    userId: string,
  ): Promise<void> {
    const [course, instructorAssignment, enrollment, roles] = await Promise.all(
      [
        this.prisma.course.findUnique({
          where: { id: courseId },
          select: { createdById: true },
        }),
        this.prisma.courseInstructor.findUnique({
          where: { courseId_userId: { courseId, userId } },
          select: { id: true },
        }),
        this.prisma.courseEnrollment.findUnique({
          where: { userId_courseId: { userId, courseId } },
          select: { status: true },
        }),
        this.prisma.userRole.findMany({
          where: { userId },
          select: { role: { select: { name: true } } },
        }),
      ],
    );
    if (!course) throw new NotFoundException('Course not found.');

    const canManageCourse =
      course.createdById === userId ||
      Boolean(instructorAssignment) ||
      roles.some(({ role }) => role.name === RoleName.admin);
    const isEnrolled =
      enrollment?.status === 'active' || enrollment?.status === 'completed';
    if (!canManageCourse && !isEnrolled) {
      throw new ForbiddenException(
        'Enroll in this course before privately assigning your Google Drive material to it.',
      );
    }
  }

  private async assertCanReadDriveMaterial(
    material: Material,
    userId: string,
  ): Promise<void> {
    const topicUnit =
      !material.unitId && material.topicId
        ? await this.prisma.topic.findUnique({
            where: { id: material.topicId },
            select: { unitId: true },
          })
        : null;
    const placementUnitId = material.unitId || topicUnit?.unitId;
    const courseId =
      material.courseId ||
      (placementUnitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: placementUnitId },
              select: { courseId: true },
            })
          )?.courseId
        : undefined);
    if (!courseId)
      throw new ForbiddenException(
        'This Drive material is not attached to a course.',
      );

    const [
      course,
      unit,
      instructorAssignment,
      enrollment,
      groupMemberships,
      roles,
    ] = await Promise.all([
      this.prisma.course.findUnique({
        where: { id: courseId },
        select: { createdById: true, status: true },
      }),
      placementUnitId
        ? this.prisma.unit.findUnique({
            where: { id: placementUnitId },
            select: { isPublished: true },
          })
        : Promise.resolve(null),
      this.prisma.courseInstructor.findUnique({
        where: { courseId_userId: { courseId, userId } },
        select: { id: true },
      }),
      this.prisma.courseEnrollment.findUnique({
        where: { userId_courseId: { userId, courseId } },
        select: { status: true },
      }),
      this.prisma.studyGroupMember.findMany({
        where: {
          userId,
          status: MemberStatus.active,
          studyGroup: { is: { status: StudyGroupStatus.active } },
        },
        select: { studyGroup: { select: { metadata: true } } },
      }),
      this.prisma.userRole.findMany({
        where: { userId },
        select: { role: { select: { name: true } } },
      }),
    ]);
    const isAdmin = roles.some(
      (userRole) => userRole.role.name === RoleName.admin,
    );
    const isInstructor =
      course?.createdById === userId || Boolean(instructorAssignment);
    const isEnrolled =
      enrollment?.status === 'active' || enrollment?.status === 'completed';
    const metadata =
      material.metadata &&
      typeof material.metadata === 'object' &&
      !Array.isArray(material.metadata)
        ? (material.metadata as Record<string, unknown>)
        : {};
    const sharedWithCourse = metadata.shareWithCourse !== false;
    const isCourseGroupMember = groupMemberships.some(({ studyGroup }) => {
      const metadata = studyGroup.metadata;
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
        return false;
      return (metadata as Record<string, unknown>).courseId === courseId;
    });
    if (
      !isAdmin &&
      !isInstructor &&
      (course?.status !== 'published' || (unit && !unit.isPublished))
    ) {
      throw new ForbiddenException('This course content is not published.');
    }
    if (
      !isAdmin &&
      !isInstructor &&
      !(sharedWithCourse && (isEnrolled || isCourseGroupMember))
    ) {
      throw new ForbiddenException(
        'Enroll in this course to view its Drive materials.',
      );
    }
  }

  private async assertCanReadMaterial(
    material: Material,
    userId: string,
  ): Promise<void> {
    if (material.userId === userId) return;

    const directShare = await this.prisma.materialShare.findUnique({
      where: { materialId_userId: { materialId: material.id, userId } },
      select: { id: true },
    });
    if (directShare) return;

    const metadata =
      material.metadata &&
      typeof material.metadata === 'object' &&
      !Array.isArray(material.metadata)
        ? (material.metadata as Record<string, unknown>)
        : {};
    if (metadata.shareWithCourse !== false) {
      await this.assertCanReadDriveMaterial(material, userId);
      return;
    }
    throw new ForbiddenException('This material has not been shared with you.');
  }

  async findAllPaginated(options: {
    page: number;
    limit: number;
    search?: string;
    type?: string;
    scope?: 'all' | 'enrolled' | 'recommended' | 'owned' | 'shared';
    userId: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    unitId?: string;
    courseId?: string;
    topicId?: string;
    topicIds?: string[];
    unitIds?: string[];
    folderId?: string;
  }) {
    try {
      const {
        page = 1,
        limit = 20,
        search,
        type,
        scope = 'owned',
        userId,
        sortBy = 'createdAt',
        sortOrder = 'desc',
        unitId,
        courseId,
        topicId,
        topicIds,
        unitIds,
        folderId,
      } = options;

      const skip = (page - 1) * limit;
      const where: any = {};
      if (folderId !== undefined) {
        where.folderId = folderId || null;
      }
      const enrolledCourse = {
        enrollments: {
          some: {
            userId,
            status: { in: ['active', 'completed'] },
          },
        },
      };
      const sharedCoursePlacement = {
        AND: [
          { metadata: { path: ['shareWithCourse'], not: false } },
          {
            OR: [
              {
                course: {
                  status: 'published',
                  enrollments: enrolledCourse.enrollments,
                },
              },
              {
                unit: {
                  isPublished: true,
                  course: {
                    status: 'published',
                    enrollments: enrolledCourse.enrollments,
                  },
                },
              },
            ],
          },
        ],
      };
      const directlyShared = { shares: { some: { userId } } };

      // 1. Scope Logic
      if (scope === 'owned') {
        where.userId = userId;
      } else if (scope === 'enrolled') {
        where.OR = [{ userId }, sharedCoursePlacement];
      } else if (scope === 'shared') {
        where.AND = [
          { OR: [{ userId: null }, { userId: { not: userId } }] },
          { OR: [directlyShared, sharedCoursePlacement] },
        ];
      } else if (scope === 'recommended') {
        where.OR = [{ userId }, directlyShared, sharedCoursePlacement];
      } else if (scope === 'all') {
        where.OR = [{ userId }, directlyShared, sharedCoursePlacement];
      }

      // 2. Filters
      if (search?.trim()) {
        const term = search.trim();
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [
              { title: { contains: term, mode: 'insensitive' } },
              { description: { contains: term, mode: 'insensitive' } },
              { content: { contains: term, mode: 'insensitive' } },
              { category: { contains: term, mode: 'insensitive' } },
              {
                course: {
                  is: {
                    OR: [
                      { title: { contains: term, mode: 'insensitive' } },
                      { name: { contains: term, mode: 'insensitive' } },
                    ],
                  },
                },
              },
              {
                unit: {
                  is: {
                    OR: [
                      { title: { contains: term, mode: 'insensitive' } },
                      { name: { contains: term, mode: 'insensitive' } },
                    ],
                  },
                },
              },
              {
                topic: {
                  is: {
                    name: { contains: term, mode: 'insensitive' },
                  },
                },
              },
            ],
          },
        ];
      }

      if (unitId) {
        where.unitId = unitId;
      }

      if (topicId) {
        where.topicId = topicId;
      }
      if (topicIds?.length) {
        where.topicId = { in: topicIds };
      }
      if (unitIds?.length) {
        where.unitId = { in: unitIds };
      }

      if (courseId) {
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [{ courseId }, { unit: { courseId } }],
          },
        ];
      }

      if (type) {
        // Check if type matches enum
        if (Object.values(MaterialType).includes(type as MaterialType)) {
          where.type = type as MaterialType;
        } else {
          // It might be an 'intent' filter (category)
          where.category = { contains: type, mode: 'insensitive' };
        }
      }

      // 3. Execute Query
      const [items, total] = await Promise.all([
        this.prisma.material.findMany({
          where,
          skip,
          take: limit,
          orderBy: {
            [sortBy]: sortOrder,
          },
          include: {
            course: {
              select: {
                id: true,
                name: true,
                title: true,
              },
            },
            unit: {
              select: {
                id: true,
                name: true,
                title: true,
                order: true,
                course: {
                  select: {
                    id: true,
                    name: true,
                    title: true,
                  },
                },
              },
            },
            topic: {
              select: {
                id: true,
                name: true,
                order: true,
              },
            },
            user: { select: { id: true, firstName: true, lastName: true } },
            file: true,
          },
        }),
        this.prisma.material.count({ where }),
      ]);

      // Add fileUrl to each material. For local files, return local serve URL; for S3/R2 files, generate presigned download URLs.
      const itemsWithUrls = await Promise.all(
        items.map(async (material) => {
          let fileUrl: string | undefined;

          let previewFileUrl: string | undefined;

          if (material.file) {
            if (material.file.key?.startsWith('local:')) {
              const fileHash = material.file.hash;
              if (fileHash) {
                fileUrl = `/api/materials/local/serve/${fileHash}`;
              }
            } else if (material.file.key) {
              try {
                // Use existing helper to generate a presigned URL
                fileUrl = await this.getMaterialDownloadUrl(material.id);
              } catch (err) {
                this.logger.warn(
                  'Failed to generate presigned URL for material',
                  {
                    materialId: material.id,
                    error: (err as any)?.message,
                  },
                );
                // Fallback to returning the storage key so callers can decide
                fileUrl = material.file.key;
              }
            }
          }

          if (material.previewFileId) {
            try {
              previewFileUrl = await this.getMaterialPreviewUrl(material.id);
            } catch (err) {
              this.logger.warn(
                'Failed to generate presigned preview URL for material',
                {
                  materialId: material.id,
                  error: (err as any)?.message,
                },
              );
            }
          }

          return {
            ...material,
            fileUrl,
            previewFileUrl,
          };
        }),
      );

      return {
        items: itemsWithUrls,
        total,
        page,
        pageSize: limit,
        totalPages: Math.ceil(total / limit),
      };
    } catch (error) {
      handleServiceError(error, this.logger, 'findAllPaginated');
    }
  }

  async convertToPdf(
    file: Express.Multer.File,
    userId: string,
    courseId: string,
  ) {
    try {
      await this.assertCanUploadToPlatformLibrary(userId);
      const assignedCourseId = courseId?.trim();
      await this.validateMaterialPlacement(assignedCourseId);
      await this.assertCanManageCourseMaterials(assignedCourseId, userId);
      const ext = file.originalname.split('.').pop() || '';
      if (!['ppt', 'pptx', 'odp'].includes(ext.toLowerCase())) {
        throw new BadRequestException(
          'Unsupported slide format for conversion',
        );
      }

      // Compute hash and reuse if exists
      const fileHash = createHash('sha256').update(file.buffer).digest('hex');
      // Convert via Gotenberg (remote LibreOffice service)
      let pdfBuf: Buffer | undefined;
      try {
        const formData = new FormData();
        formData.append(
          'files',
          new Blob([file.buffer as any]),
          file.originalname,
        );

        const gotenbergUrl = this.configService.get<string>('GOTENBERG_URL')!;
        const response = await fetch(
          `${gotenbergUrl}/forms/libreoffice/convert`,
          {
            method: 'POST',
            body: formData,
          },
        );

        if (!response.ok) {
          this.logger.error(
            `Gotenberg conversion failed: ${response.status} ${response.statusText}`,
          );
          throw new BadRequestException('Gotenberg conversion failed');
        }

        const pdfArrayBuffer = await response.arrayBuffer();
        pdfBuf = Buffer.from(pdfArrayBuffer);
      } catch (err) {
        this.logger.error('Conversion failed via Gotenberg', {
          error: (err as any)?.message,
        });
        throw new BadRequestException('Conversion failed');
      }

      // Store PDF to S3 and create file + material record
      const sanitizedFilename = `${path.basename(file.originalname, path.extname(file.originalname))}.pdf`;
      const fileKey = `materials/${fileHash}-${sanitizedFilename}`;

      await this.fileStorage.uploadBuffer(fileKey, pdfBuf, 'application/pdf', {
        convertedFrom: file.originalname,
      });

      // Create file record
      const fileRecord = await this.prisma.file.create({
        data: {
          filename: sanitizedFilename,
          mimetype: 'application/pdf',
          size: pdfBuf.length,
          hash: fileHash,
          key: fileKey,
          uploadedById: userId,
        },
      });

      const material = await this.prisma.material.create({
        data: {
          title: sanitizedFilename,
          description: `Converted from ${file.originalname}`,
          type: MaterialType.pdf,
          fileId: fileRecord.id,
          userId,
          courseId: assignedCourseId,
        },
      });

      // Sync to global search index
      await this.searchSync.syncEntity('material', material.id);

      return { material, fileRecord };
    } catch (error) {
      handleServiceError(error, this.logger, 'convertToPdf');
    }
  }

  /**
   * Create a material linked to an external URL (e.g. YouTube, Wikipedia)
   */
  async createExternalResource(dto: RegisterExternalResourceDto) {
    try {
      const {
        title,
        url,
        type,
        description,
        courseId,
        unitId,
        topicId,
        userId,
        category,
        difficulty,
        tags,
        metadata,
      } = dto;
      await this.validateMaterialPlacement(courseId, unitId, topicId);

      const material = await this.prisma.material.create({
        data: {
          title,
          content: url, // Store URL in content
          type,
          description,
          courseId,
          unitId,
          topicId,
          userId,
          category,
          difficulty,
          metadata: {
            ...metadata,
            externalUrl: url,
            isExternal: true,
            tags: tags || [],
          },
        },
      });

      this.logger.log(`Created external resource: ${title} (${url})`);
      return material;
    } catch (error) {
      handleServiceError(error, this.logger, 'createExternalResource');
    }
  }

  /** Hash-aware material registration (no duplicate files) */
  async registerLocalMaterial(opts: {
    hash: string;
    filename: string;
    mimetype: string;
    size?: number;
    courseId?: string;
    unitId?: string;
    topicId?: string;
    userId?: string;
  }) {
    try {
      const {
        hash,
        filename,
        mimetype,
        size,
        courseId,
        unitId,
        topicId,
        userId,
      } = opts;
      let assignedCourseId = courseId?.trim();
      if (!assignedCourseId && unitId) {
        const unit = await this.prisma.unit.findUnique({
          where: { id: unitId },
          select: { courseId: true },
        });
        if (!unit) {
          throw new NotFoundException('Unit not found');
        }
        assignedCourseId = unit.courseId;
      }
      await this.validateMaterialPlacement(assignedCourseId, unitId, topicId);
      const existing = await this.prisma.file.findFirst({ where: { hash } });
      let fileRecord = existing;
      if (!existing) {
        // Store a placeholder file record with key set to local:<hash>
        fileRecord = await this.prisma.file.create({
          data: {
            filename,
            mimetype,
            size: size || 0,
            hash,
            key: `local:${hash}`,
            uploadedById: userId,
          },
        });
      }

      // Create material pointing to fileRecord and unit if provided
      const material = await this.prisma.material.create({
        data: {
          title: filename,
          type:
            mimetype === 'application/pdf'
              ? MaterialType.pdf
              : mimetype.startsWith('video/')
                ? MaterialType.video
                : mimetype.includes('presentation') ||
                    mimetype.includes('powerpoint')
                  ? MaterialType.slide
                  : MaterialType.notes,
          fileId: fileRecord!.id,
          courseId: assignedCourseId,
          unitId: unitId || null,
          topicId: topicId || null,
          userId: userId || undefined,
        },
      });

      // Sync to global search index
      await this.searchSync.syncEntity('material', material.id);

      return { material, fileRecord };
    } catch (error) {
      handleServiceError(error, this.logger, 'registerLocalMaterial');
    }
  }

  async registerLocalProgress(opts: {
    hash?: string;
    materialId?: string;
    percent: number;
    timeSpentSeconds?: number;
    lastPage?: number;
    unitId?: string;
    userId?: string;
    clientTimestamp: number;
    idempotencyKey: string;
    expectedRevision: number;
  }) {
    try {
      const {
        hash,
        materialId: providedMaterialId,
        percent,
        timeSpentSeconds,
        lastPage,
        unitId,
        userId,
        clientTimestamp,
        idempotencyKey,
        expectedRevision,
      } = opts;
      if (!userId) {
        throw new BadRequestException('userId is required');
      }
      if (
        !Number.isSafeInteger(clientTimestamp) ||
        !Number.isFinite(new Date(clientTimestamp).getTime())
      ) {
        throw new BadRequestException(
          'A valid client timestamp is required for local material progress.',
        );
      }
      if (!idempotencyKey || idempotencyKey.length > 200) {
        throw new BadRequestException(
          'A valid idempotency key is required for local material progress.',
        );
      }
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new BadRequestException(
          'A non-negative expectedRevision is required for local material progress.',
        );
      }
      let materialId = providedMaterialId;
      // Try to resolve by hash if materialId not provided
      if (!materialId && hash) {
        const file = await this.prisma.file.findFirst({ where: { hash } });
        if (file) {
          const material = await this.prisma.material.findFirst({
            where: { fileId: file.id, unitId: unitId || undefined },
          });
          if (material) {
            materialId = material.id;
          }
        }
      }

      const elapsedMinutes = Math.max(
        0,
        Math.round((timeSpentSeconds || 0) / 60),
      );

      if (!materialId) {
        throw new NotFoundException(
          'Material not found for provided hash or id',
        );
      }

      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
        select: {
          id: true,
          courseId: true,
          unitId: true,
          topicId: true,
          unit: { select: { courseId: true } },
        },
      });
      if (!material) {
        throw new NotFoundException('Material not found');
      }
      if (unitId && material.unitId !== unitId) {
        throw new BadRequestException(
          'The supplied unit does not contain this material.',
        );
      }

      const occurredAt = BigInt(clientTimestamp);
      if (percent >= 100) {
        await this.progressService.markMaterialAsRead(
          userId,
          materialId,
          occurredAt,
          idempotencyKey,
          expectedRevision,
        );
      } else {
        await this.progressService.updateUnitMaterialTopicProgress(userId, {
          courseId: material.courseId ?? material.unit?.courseId ?? undefined,
          materialId,
          unitId: material.unitId ?? undefined,
          topicId: material.topicId ?? undefined,
          status: ProgressStatus.inProgress,
          progressPercentage: Math.max(0, Math.min(100, percent)),
          timeSpent: elapsedMinutes,
          clientTimestamp,
          idempotencyKey,
          expectedRevision,
        });
      }

      // Emit view event for analytics (lastPage if provided)
      if (materialId) {
        await this.enqueueMaterialAccessEvent('material.view', {
          materialId,
          userId,
          page: lastPage,
          timestamp: new Date(clientTimestamp),
        });
      }

      this.logger.log('Local material progress registered', {
        materialId,
        userId,
        percent,
        elapsedMinutes,
      });
      return { success: true };
    } catch (error) {
      handleServiceError(error, this.logger, 'registerLocalProgress');
    }
  }

  private async enqueueMaterialAccessEvent(
    eventType: 'material.view' | 'material.download',
    event: {
      materialId: string;
      userId: string;
      page?: number;
      timestamp: Date;
    },
  ): Promise<void> {
    const eventId = randomUUID();
    await this.prisma.$transaction((transaction) =>
      writeApplicationOutboxEvent(transaction, {
        eventType,
        aggregateId: event.materialId,
        dedupeKey: `${eventType}:${eventId}`,
        payload: {
          ...event,
          eventId,
          timestamp: event.timestamp.toISOString(),
        },
      }),
    );
  }

  async getFileMetadata(fileId: string, userId: string): Promise<File> {
    try {
      const file = await this.prisma.file.findUnique({
        where: { id: fileId },
      });
      if (!file) {
        throw new NotFoundException(`File with ID ${fileId} not found`);
      }

      const materials = await this.prisma.material.findMany({
        where: { fileId },
        include: { unit: true },
      });
      if (materials.length === 0) {
        await this.assertCanUploadToPlatformLibrary(userId);
      } else {
        let canRead = false;
        for (const material of materials) {
          try {
            await this.assertCanReadMaterial(material, userId);
            canRead = true;
            break;
          } catch (error) {
            if (!(error instanceof ForbiddenException)) throw error;
          }
        }
        if (!canRead) {
          throw new NotFoundException(`File with ID ${fileId} not found`);
        }
      }
      return file;
    } catch (error) {
      handleServiceError(error, this.logger, 'getFileMetadata');
    }
  }

  async deleteFile(fileId: string, userId: string): Promise<File> {
    try {
      const file = await this.prisma.file.findUnique({
        where: { id: fileId },
        include: { materials: { select: { userId: true } } },
      });

      if (!file) {
        throw new NotFoundException(`File with ID ${fileId} not found`);
      }
      const ownedByUser =
        file.uploadedById === userId ||
        file.materials.some((material) => material.userId === userId);
      if (!ownedByUser) {
        const roles = await this.prisma.userRole.findMany({
          where: { userId },
          select: { role: { select: { name: true } } },
        });
        if (!roles.some(({ role }) => role.name === RoleName.admin)) {
          throw new ForbiddenException(
            'Only the file owner or an administrator can delete this file.',
          );
        }
      }

      // Delete from S3 if exists
      if (file.key) {
        await this.fileStorage.deleteObject(file.key);
      }

      return await this.prisma.file.delete({
        where: { id: fileId },
      });
    } catch (error) {
      handleServiceError(error, this.logger, 'deleteFile');
    }
  }

  async updateFileMetadata(
    fileId: string,
    metadata: Partial<File>,
  ): Promise<File> {
    try {
      const file = await this.prisma.file.findUnique({
        where: { id: fileId },
      });

      if (!file) {
        throw new NotFoundException(`File with ID ${fileId} not found`);
      }

      return await this.prisma.file.update({
        where: { id: fileId },
        data: metadata,
      });
    } catch (error) {
      handleServiceError(error, this.logger, 'updateFileMetadata');
    }
  }

  async getMaterialDownloadUrl(materialId: string): Promise<string> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
      });

      if (!material || !material.fileId) {
        throw new NotFoundException('Material or file not found');
      }

      const file = await this.prisma.file.findUnique({
        where: { id: material.fileId },
      });

      if (!file || !file.key) {
        throw new NotFoundException('File or file key not found');
      }

      // Ask storage infra for a presigned download URL that is readable in the browser
      return await this.fileStorage.getPresignedDownloadUrl(file.key, {
        filename: file.filename || file.key.split('/').pop(),
        contentType: file.mimetype || 'application/octet-stream',
        inline: true,
      });
    } catch (error) {
      handleServiceError(error, this.logger, 'getMaterialDownloadUrl');
    }
  }

  async listMaterialFolders(userId: string, parentId?: string) {
    const parentFilter =
      parentId === undefined ? { parentId: null } : { parentId };
    return this.prisma.materialFolder.findMany({
      where: {
        OR: [
          { ownerId: userId, ...parentFilter },
          {
            ...parentFilter,
            shares: { some: { userId } },
          },
        ],
      },
      include: {
        _count: { select: { materials: true, children: true } },
        shares: {
          where: { userId },
          select: { permission: true },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createMaterialFolder(userId: string, name: string, parentId?: string) {
    const normalizedName = name.trim();
    if (!normalizedName) throw new BadRequestException('Folder name is required');
    if (normalizedName.length > 255) {
      throw new BadRequestException('Folder name is too long');
    }
    if (parentId) {
      const parent = await this.prisma.materialFolder.findUnique({
        where: { id: parentId },
        select: { id: true, ownerId: true, shares: { where: { userId }, select: { permission: true } } },
      });
      if (!parent) throw new NotFoundException('Parent folder not found');
      const canEdit =
        parent.ownerId === userId ||
        parent.shares.some((share) => share.permission === 'edit');
      if (!canEdit) throw new ForbiddenException('You cannot add folders here');
    }
    return this.prisma.materialFolder.create({
      data: { name: normalizedName, ownerId: userId, parentId: parentId ?? null },
      include: { _count: { select: { materials: true, children: true } } },
    });
  }

  async updateMaterialFolder(
    folderId: string,
    userId: string,
    data: { name?: string; parentId?: string | null },
  ) {
    const folder = await this.prisma.materialFolder.findUnique({
      where: { id: folderId },
      include: { shares: { where: { userId }, select: { permission: true } } },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    const canEdit =
      folder.ownerId === userId ||
      folder.shares.some((share) => share.permission === 'edit');
    if (!canEdit) throw new ForbiddenException('You cannot modify this folder');

    if (data.parentId !== undefined && data.parentId !== null) {
      if (data.parentId === folderId) {
        throw new BadRequestException('A folder cannot contain itself');
      }
      const parent = await this.prisma.materialFolder.findUnique({
        where: { id: data.parentId },
        include: { shares: { where: { userId }, select: { permission: true } } },
      });
      if (!parent) throw new NotFoundException('Destination folder not found');
      if (
        parent.ownerId !== userId &&
        !parent.shares.some((share) => share.permission === 'edit')
      ) {
        throw new ForbiddenException('You cannot move folders into this destination');
      }
    }
    return this.prisma.materialFolder.update({
      where: { id: folderId },
      data: {
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.parentId !== undefined ? { parentId: data.parentId } : {}),
      },
    });
  }

  async setMaterialStarred(materialId: string, userId: string, starred: boolean) {
    const material = await this.prisma.material.findUnique({
      where: { id: materialId },
      select: { id: true, userId: true, metadata: true },
    });
    if (!material) throw new NotFoundException('Material not found');
    if (material.userId !== userId) {
      throw new ForbiddenException('Only the material owner can star this file');
    }
    const current =
      material.metadata && typeof material.metadata === 'object'
        ? (material.metadata as Record<string, unknown>)
        : {};
    return this.prisma.material.update({
      where: { id: materialId },
      data: { metadata: { ...current, starred } },
    });
  }

  async moveMaterialToFolder(materialId: string, folderId: string | null, userId: string) {
    const material = await this.prisma.material.findUnique({
      where: { id: materialId },
      select: { id: true, userId: true },
    });
    if (!material) throw new NotFoundException('Material not found');
    if (material.userId !== userId) {
      throw new ForbiddenException('Only the material owner can move this file');
    }
    if (folderId) {
      const folder = await this.prisma.materialFolder.findUnique({
        where: { id: folderId },
        include: { shares: { where: { userId }, select: { permission: true } } },
      });
      if (!folder) throw new NotFoundException('Folder not found');
      if (
        folder.ownerId !== userId &&
        !folder.shares.some((share) => share.permission === 'edit')
      ) {
        throw new ForbiddenException('You cannot place files in this folder');
      }
    }
    return this.prisma.material.update({
      where: { id: materialId },
      data: { folderId },
    });
  }

  async deleteMaterialFolder(folderId: string, userId: string) {
    const folder = await this.prisma.materialFolder.findUnique({
      where: { id: folderId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (folder.ownerId !== userId) {
      throw new ForbiddenException('Only the folder owner can delete this folder');
    }
    await this.prisma.$transaction([
      this.prisma.material.updateMany({
        where: { folderId },
        data: { folderId: null },
      }),
      this.prisma.materialFolder.delete({ where: { id: folderId } }),
    ]);
  }

  async shareMaterialFolder(
    folderId: string,
    ownerId: string,
    sharedWithUserId: string,
    permission: 'view' | 'edit' = 'view',
  ) {
    const folder = await this.prisma.materialFolder.findUnique({
      where: { id: folderId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (folder.ownerId !== ownerId) {
      throw new ForbiddenException('Only the folder owner can share this folder');
    }
    return this.prisma.materialFolderShare.upsert({
      where: { folderId_userId: { folderId, userId: sharedWithUserId } },
      create: { folderId, userId: sharedWithUserId, permission },
      update: { permission },
    });
  }

  async revokeMaterialFolderShare(
    folderId: string,
    ownerId: string,
    sharedWithUserId: string,
  ) {
    const folder = await this.prisma.materialFolder.findUnique({
      where: { id: folderId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (folder.ownerId !== ownerId) {
      throw new ForbiddenException('Only the folder owner can revoke folder sharing');
    }
    await this.prisma.materialFolderShare.deleteMany({
      where: { folderId, userId: sharedWithUserId },
    });
  }

  async revokeMaterialShare(
    materialId: string,
    ownerId: string,
    sharedWithUserId: string,
  ): Promise<void> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
      });
      if (!material) {
        throw new NotFoundException('Material not found');
      }
      if (material.userId !== ownerId) {
        throw new ForbiddenException(
          'Only the material owner can revoke a direct share.',
        );
      }

      const result = await this.prisma.materialShare.deleteMany({
        where: { materialId, userId: sharedWithUserId },
      });
      if (result.count > 0) {
        await this.searchSync.syncEntity('material', materialId);
      }
      this.logger.log('Material share revoked', {
        materialId,
        sharedWithUserId,
      });
    } catch (error) {
      handleServiceError(error, this.logger, 'revokeMaterialShare');
    }
  }

  async shareMaterial(
    materialId: string,
    ownerId: string,
    sharedWithUserId: string,
  ): Promise<MaterialShare> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
      });
      if (!material) {
        throw new NotFoundException('Material not found');
      }
      if (material.userId !== ownerId) {
        throw new ForbiddenException(
          'Only the material owner can share it directly.',
        );
      }

      const sharedWithUser = await this.prisma.user.findUnique({
        where: { id: sharedWithUserId },
      });
      if (!sharedWithUser) {
        throw new NotFoundException('Shared with user not found');
      }

      const share = await this.prisma.materialShare.upsert({
        where: {
          materialId_userId: { materialId, userId: sharedWithUserId },
        },
        create: {
          materialId,
          userId: sharedWithUserId,
        },
        update: {},
        include: {
          material: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });

      await this.searchSync.syncEntity('material', materialId);
      this.logger.log('Material shared', { materialId, sharedWithUserId });
      return share;
    } catch (error) {
      handleServiceError(error, this.logger, 'shareMaterial');
    }
  }

  async findSharedMaterials(
    userId: string,
    requesterId: string,
  ): Promise<MaterialShare[]> {
    try {
      if (userId !== requesterId) {
        const requesterRoles = await this.prisma.userRole.findMany({
          where: { userId: requesterId },
          select: { role: { select: { name: true } } },
        });
        if (!requesterRoles.some(({ role }) => role.name === RoleName.admin)) {
          throw new NotFoundException('Shared materials not found');
        }
      }

      const shares = await this.prisma.materialShare.findMany({
        where: { userId }, // userId represents the user with whom materials are shared
        include: {
          material: {
            include: {
              user: { select: { id: true, firstName: true, lastName: true } }, // Include the uploader from Material
            },
          },
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      this.logger.log('Shared materials fetched', {
        userId,
        count: shares.length,
      });
      return shares;
    } catch (error) {
      handleServiceError(error, this.logger, 'findSharedMaterials');
    }
  }

  /**
   * Get recommended materials for a user using AI Analytics
   * Falls back to recent materials if recommendations unavailable
   */
  async getRecommendedMaterialsForUser(userId: string, limit = 6) {
    const progress = await this.prisma.progress.findMany({
      where: {
        userId,
        topicId: { not: null },
        quizScores: { not: Prisma.JsonNull },
      },
      include: {
        topic: {
          select: {
            id: true,
            name: true,
            unitId: true,
          },
        },
      },
      orderBy: { lastAccessedAt: 'desc' },
    });

    const topicScores = new Map<
      string,
      { title: string; unitId: string; scores: number[] }
    >();
    for (const record of progress) {
      const topic = record.topic;
      if (!topic) continue;

      const rawScores = record.quizScores;
      const entries = Array.isArray(rawScores)
        ? rawScores
        : rawScores && typeof rawScores === 'object'
          ? [rawScores]
          : [];
      const scores = entries.flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
          return [];
        const data = entry as Record<string, unknown>;
        const value =
          typeof data.score === 'number'
            ? data.score
            : typeof data.bestScore === 'number'
              ? data.bestScore
              : typeof data.lastScore === 'number'
                ? data.lastScore
                : undefined;
        if (value === undefined || value < 0) return [];
        return [value <= 1 ? value * 100 : value];
      });
      if (scores.length === 0) continue;

      const current = topicScores.get(topic.id) ?? {
        title: topic.name,
        unitId: topic.unitId,
        scores: [],
      };
      current.scores.push(...scores);
      topicScores.set(topic.id, current);
    }

    const weakTopics = Array.from(topicScores.entries())
      .map(([id, topic]) => ({
        id,
        ...topic,
        average:
          topic.scores.reduce((sum, score) => sum + score, 0) /
          topic.scores.length,
      }))
      .filter((topic) => topic.average < 70)
      .sort((a, b) => a.average - b.average)
      .slice(0, limit);

    if (weakTopics.length === 0) return [];

    const accessibleMaterials = await this.findAllPaginated({
      page: 1,
      limit: Math.max(limit * 5, 20),
      scope: 'recommended',
      userId,
      topicIds: weakTopics.map((topic) => topic.id),
      unitIds: Array.from(new Set(weakTopics.map((topic) => topic.unitId))),
    });
    const weakTopicById = new Map(weakTopics.map((topic) => [topic.id, topic]));
    const weakTopicsByUnitId = new Map<string, typeof weakTopics>();
    for (const topic of weakTopics) {
      const topicsInUnit = weakTopicsByUnitId.get(topic.unitId) ?? [];
      topicsInUnit.push(topic);
      weakTopicsByUnitId.set(topic.unitId, topicsInUnit);
    }
    const usedTopicIds = new Set<string>();

    return accessibleMaterials.items.flatMap((material) => {
      const topicId = material.topicId;
      const topic =
        (topicId ? weakTopicById.get(topicId) : undefined) ??
        (material.unitId
          ? weakTopicsByUnitId.get(material.unitId)?.[0]
          : undefined);
      if (!topic || usedTopicIds.has(topic.id)) return [];
      usedTopicIds.add(topic.id);

      const roundedScore = Math.round(topic.average);
      return [
        {
          id: material.id,
          title: material.title,
          description:
            material.description ||
            `Review ${topic.title} using this class resource.`,
          type: roundedScore < 50 ? 'Focused review' : 'Practice',
          link: `/study-planner/materials/${material.id}`,
          priority: roundedScore < 50 ? 'High' : 'Medium',
          rationale: `Your quiz average for ${topic.title} is ${roundedScore}% across ${topic.scores.length} recorded result${topic.scores.length === 1 ? '' : 's'}.`,
          relatedTopics: [topic.title],
          estimatedTime: material.duration
            ? `${material.duration} minutes`
            : 'Review at your pace',
        },
      ];
    });
  }

  /**
   * Serve local PDF file by hash from seed-data
   */
  async serveLocalPdfByHash(fileHash: string, userId: string) {
    try {
      const file = await this.prisma.file.findFirst({
        where: { hash: fileHash, key: { startsWith: 'local:' } },
        include: { materials: true, previewMaterials: true },
      });

      if (!file) {
        throw new NotFoundException(
          `File with hash ${fileHash} not found or is not a local file`,
        );
      }

      const associatedMaterials = [
        ...(file.materials ?? []),
        ...(file.previewMaterials ?? []),
      ];
      let canRead = false;
      for (const material of associatedMaterials) {
        try {
          await this.assertCanReadMaterial(material, userId);
          canRead = true;
          break;
        } catch (error) {
          if (
            !(error instanceof ForbiddenException) &&
            !(error instanceof NotFoundException)
          ) {
            throw error;
          }
        }
      }
      if (!canRead) {
        throw new NotFoundException(
          `File with hash ${fileHash} not found or is not available`,
        );
      }

      return await this.readLocalPdfFile(file.filename, fileHash);
    } catch (error) {
      handleServiceError(error, this.logger, 'serveLocalPdfByHash');
    }
  }

  private async readLocalPdfFile(fileName: string, fileHash: string) {
    const seedDataPath = path.resolve(
      __dirname,
      '../../..',
      'seed-data',
      'pdfs',
    );

    let fileBuffer: Buffer;
    try {
      fileBuffer = await fs.readFile(path.resolve(seedDataPath, fileName));
    } catch {
      const parentPath = path.resolve(__dirname, '../../..', '..', fileName);
      try {
        fileBuffer = await fs.readFile(parentPath);
      } catch {
        throw new NotFoundException(`PDF file not found: ${fileName}`);
      }
    }

    this.logger.log('Serving local PDF', {
      filename: fileName,
      hash: fileHash,
    });

    return {
      content: fileBuffer,
      mimeType: 'application/pdf',
      fileName,
    };
  }

  async getMaterialPreviewUrl(materialId: string): Promise<string | undefined> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
      });

      if (!material || !material.previewFileId) {
        return undefined;
      }

      const file = await this.prisma.file.findUnique({
        where: { id: material.previewFileId },
      });

      if (!file || !file.key) {
        return undefined;
      }

      if (file.key.startsWith('local:')) {
        if (file.hash) {
          return `/api/materials/local/serve/${file.hash}`;
        }
        return undefined;
      }

      return await this.fileStorage.getPresignedDownloadUrl(file.key, {
        filename: file.filename || file.key.split('/').pop(),
        contentType: file.mimetype || 'application/pdf',
        inline: true,
      });
    } catch (error) {
      this.logger.warn(
        `Could not generate preview URL for material ${materialId}`,
        error,
      );
      return undefined;
    }
  }

  async getMaterialPreviewContent(
    materialId: string,
    userId: string,
  ): Promise<{
    content: Buffer;
    mimeType: string;
    fileName: string;
  }> {
    try {
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
      });
      if (!material) {
        throw new NotFoundException(`Material with ID ${materialId} not found`);
      }
      await this.assertCanReadMaterial(material, userId);

      const metadata =
        material.metadata &&
        typeof material.metadata === 'object' &&
        !Array.isArray(material.metadata)
          ? (material.metadata as Record<string, unknown>)
          : {};
      if (metadata.sourceProvider === 'google-drive') {
        const driveAuthUserId = await this.resolveDriveAuthUserId(
          metadata,
          material.userId,
        );
        const previewFileId =
          typeof metadata.drivePreviewFileId === 'string'
            ? metadata.drivePreviewFileId
            : '';
        const driveFileId = previewFileId ||
          (typeof metadata.driveFileId === 'string' ? metadata.driveFileId : '');
        const driveMimeType = previewFileId
          ? 'application/pdf'
          : typeof metadata.driveMimeType === 'string'
            ? metadata.driveMimeType
            : '';
        if (!driveFileId || !driveMimeType) {
          throw new NotFoundException('Drive material metadata is incomplete.');
        }
        const content = await this.googleDrive.downloadFile(
          driveFileId,
          driveMimeType,
          driveAuthUserId,
        );
        const officeMimeTypes = new Set([
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ]);
        if (officeMimeTypes.has(driveMimeType)) {
          const pdfContent = await this.convertDocumentToPdf(
            content,
            typeof metadata.driveFileName === 'string'
              ? metadata.driveFileName
              : material.title,
          );
          return {
            content: pdfContent,
            mimeType: 'application/pdf',
            fileName: `${material.title.replace(/\.[^.]+$/, '')}.pdf`,
          };
        }
        if (
          !previewFileId &&
          ![
            'application/pdf',
            'application/vnd.google-apps.document',
            'application/vnd.google-apps.spreadsheet',
            'application/vnd.google-apps.presentation',
          ].includes(driveMimeType)
        ) {
          throw new BadRequestException(
            'This material type does not have a PDF preview. Download the original file instead.',
          );
        }
        const sourceName = material.title.replace(/\.[^.]+$/, '');
        return {
          content,
          mimeType: 'application/pdf',
          fileName: `${sourceName}.pdf`,
        };
      }

      const fileId = material.previewFileId || material.fileId;
      if (!fileId) {
        throw new NotFoundException('Material preview file not found');
      }

      const file = await this.prisma.file.findUnique({ where: { id: fileId } });
      if (!file?.key) {
        throw new NotFoundException('Material preview file not found');
      }

      if (file.key.startsWith('local:')) {
        return this.readLocalPdfFile(
          file.filename,
          file.key.slice('local:'.length),
        );
      }

      const fileName =
        file.filename || file.key.split('/').pop() || 'preview.pdf';
      const mimeType = file.mimetype || 'application/pdf';
      const content =
        this.storageProvider === 'local'
          ? await this.fileStorage.downloadBuffer(file.key)
          : await this.fetchStoredFile(file.key, fileName, mimeType);

      return { content, mimeType, fileName };
    } catch (error) {
      handleServiceError(error, this.logger, 'getMaterialPreviewContent');
    }
  }

  private async resolveDriveAuthUserId(
    metadata: Record<string, unknown>,
    materialOwnerId: string | null,
  ): Promise<string | undefined> {
    if (
      typeof metadata.driveAuthUserId === 'string' &&
      metadata.driveAuthUserId
    ) {
      return metadata.driveAuthUserId;
    }

    if (!materialOwnerId) {
      return undefined;
    }

    return (await this.googleDrive.isUserConnected(materialOwnerId))
      ? materialOwnerId
      : undefined;
  }

  async getMaterialFileContent(
    materialId: string,
    userId: string,
  ): Promise<{ content: Buffer; mimeType: string; fileName: string }> {
    const material = await this.findOne(materialId, userId);
    if (!material) {
      throw new NotFoundException(`Material with ID ${materialId} not found`);
    }
    await this.assertCanReadMaterial(material, userId);
    const metadata =
      material.metadata &&
      typeof material.metadata === 'object' &&
      !Array.isArray(material.metadata)
        ? (material.metadata as Record<string, unknown>)
        : {};
    if (metadata.sourceProvider !== 'google-drive') {
      throw new BadRequestException(
        'Direct content download is only available for Google Drive materials.',
      );
    }

    const driveFileId =
      typeof metadata.driveFileId === 'string' ? metadata.driveFileId : '';
    const driveMimeType =
      typeof metadata.driveMimeType === 'string'
        ? metadata.driveMimeType
        : '';
    const driveFileName =
      typeof metadata.driveFileName === 'string'
        ? metadata.driveFileName
        : material.title;
    if (!driveFileId || !driveMimeType) {
      throw new NotFoundException('Drive material metadata is incomplete.');
    }
    const driveAuthUserId = await this.resolveDriveAuthUserId(
      metadata,
      material.userId,
    );

    const content = await this.googleDrive.downloadFile(
      driveFileId,
      driveMimeType,
      driveAuthUserId,
    );
    const isGoogleDocument = driveMimeType.startsWith('application/vnd.google-apps.');
    return {
      content,
      mimeType: isGoogleDocument ? 'application/pdf' : driveMimeType,
      fileName: isGoogleDocument
        ? `${driveFileName.replace(/\.[^.]+$/, '')}.pdf`
        : driveFileName,
    };
  }

  private async convertDocumentToPdf(
    content: Buffer,
    fileName: string,
  ): Promise<Buffer> {
    const gotenbergUrl = this.configService.get<string>('GOTENBERG_URL');
    if (!gotenbergUrl) {
      throw new BadRequestException(
        'Document preview is unavailable because document conversion is not configured.',
      );
    }
    const formData = new FormData();
    formData.append('files', new Blob([new Uint8Array(content)]), fileName);
    const response = await fetch(
      `${gotenbergUrl}/forms/libreoffice/convert`,
      { method: 'POST', body: formData },
    );
    if (!response.ok) {
      this.logger.error(
        `Document preview conversion failed: ${response.status} ${response.statusText}`,
      );
      throw new BadRequestException(
        'This document could not be converted for preview. Download the original file instead.',
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private async fetchStoredFile(
    key: string,
    fileName: string,
    mimeType: string,
  ): Promise<Buffer> {
    const url = await this.fileStorage.getPresignedDownloadUrl(key, {
      filename: fileName,
      contentType: mimeType,
      inline: true,
    });
    const response = await fetch(url);
    if (!response.ok) {
      throw new BadRequestException(
        'Unable to retrieve preview file from storage',
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  /**
   * Get material with file content URL for frontend
   */
  async getMaterialWithFileUrl(
    materialId: string,
    userId: string,
  ): Promise<
    Material & {
      fileUrl?: string;
      previewFileUrl?: string;
      canPreviewDriveFile?: boolean;
    }
  > {
    try {
      const material = await this.findOne(materialId, userId);
      if (!material) {
        throw new NotFoundException(`Material with ID ${materialId} not found`);
      }

      const metadata =
        material.metadata &&
        typeof material.metadata === 'object' &&
        !Array.isArray(material.metadata)
          ? (material.metadata as Record<string, unknown>)
          : {};
      if (metadata.sourceProvider === 'google-drive') {
        const driveAuthUserId = await this.resolveDriveAuthUserId(
          metadata,
          material.userId,
        );
        const canPreviewDriveFile =
          Boolean(driveAuthUserId) ||
          (Boolean(this.configService.get<string>('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON')) &&
            Boolean(this.configService.get<string>('GOOGLE_DRIVE_SHARED_DRIVE_ID')) &&
            typeof metadata.driveId === 'string');
        return { ...material, canPreviewDriveFile };
      }

      // If file is local (key starts with 'local:'), construct a URL to fetch it
      const file = await this.prisma.file.findUnique({
        where: { id: material.fileId || '' },
      });

      let fileUrl: string | undefined;
      if (file && file.key?.startsWith('local:')) {
        // Construct URL for local file retrieval
        // Format: /api/materials/local/serve/{fileHash}
        const fileHash = file.hash;
        if (fileHash) {
          fileUrl = `/api/materials/local/serve/${fileHash}`;
        }
      } else if (file && file.key) {
        // For S3 files, generate signed URL
        try {
          fileUrl = await this.getMaterialDownloadUrl(materialId);
        } catch (_err) {
          this.logger.warn(
            `Could not generate S3 URL for material ${materialId}`,
          );
        }
      }

      let previewFileUrl: string | undefined;
      if (material.previewFileId) {
        previewFileUrl = await this.getMaterialPreviewUrl(materialId);
      }

      return { ...material, fileUrl, previewFileUrl };
    } catch (error) {
      handleServiceError(error, this.logger, 'getMaterialWithFileUrl');
    }
  }

  /**
   * Get materials by difficulty level based on user profile
   */
  async getMaterialsByDifficultyForUser(
    userId: string,
    limit: number = 10,
  ): Promise<Material[]> {
    try {
      // Get user's performance profile from AI Analytics
      const profile =
        await this.aiAnalyticsService.getUserPerformanceProfile(userId);

      // Determine difficulty range based on user's overall ability (0-1 scale)
      let difficultyMin = 0.3;
      let difficultyMax = 0.7;

      if (profile && profile.overallAbility > 0.8) {
        // High performer - advanced materials
        difficultyMin = 0.7;
        difficultyMax = 1.0;
      } else if (profile && profile.overallAbility < 0.5) {
        // Lower performer - easier materials
        difficultyMin = 0.0;
        difficultyMax = 0.4;
      }

      const materials = await this.prisma.material.findMany({
        where: {
          difficulty: {
            gte: difficultyMin,
            lte: difficultyMax,
          },
        },
        take: limit,
        orderBy: { createdAt: 'desc' },
      });

      this.logger.log(
        `Found ${materials.length} materials with difficulty ${difficultyMin}-${difficultyMax} for user ${userId}`,
      );
      return materials;
    } catch (error: any) {
      this.logger.error(
        `Error getting materials by difficulty for user ${userId}:`,
        {
          error: getErrorMessage(error),
        },
      );
      // Fallback to all materials
      return this.prisma.material.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
      });
    }
  }
}
