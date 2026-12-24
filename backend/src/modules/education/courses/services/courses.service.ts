import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Inject,
  forwardRef,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { getErrorMessage } from '#common/utils/error.utils';
import { RedisService } from '#infrastructure/redis/redis.service';
import { AiAnalyticsService } from '../../../ai-analytics/services/ai-analytics.service';
import {
  Course,
  CourseEnrollment,
  EnrollmentStatus,
  Prisma,
  CourseStatus,
  ProgressStatus,
  PrerequisiteType,
  UserActivityType,
} from '@prisma/client';
import {
  CreateCourseDto,
  CourseSearchDto,
  UpdateCourseDto,
  ExtendedCourse,
} from '#common/dto/course.dto';
import { PaginationDto } from '#common/dto/pagination.dto';
import { Role } from '#modules/auth/constants/role.constants';
import { UsersService } from '../../../auth/services/users.service';
import { FtsUtils } from '#common/utils/fts.utils';
import { WorkloadService } from './workload.service';
import { calculateLearningStreaks } from '../utils/learning-streak';

import { GlobalSearchSyncService } from '../../../../infrastructure/search/services/global-search-sync.service';

@Injectable()
export class CoursesService {
  private readonly logger = new Logger(CoursesService.name);
  private readonly CACHE_PREFIX = 'course';
  private readonly CACHE_TTL = 3600; // seconds

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    @Inject(forwardRef(() => UsersService))
    private readonly usersService: UsersService,
    @Inject(forwardRef(() => AiAnalyticsService))
    private readonly aiAnalyticsService: AiAnalyticsService,
    private readonly workloadService: WorkloadService,
    private readonly searchSync: GlobalSearchSyncService,
  ) {}

  private generateKey(field: string, value: string): string {
    return `${this.CACHE_PREFIX}:${field}:${value}`;
  }

  private isValidCache(cached: string | null): cached is string {
    return !!cached && typeof cached === 'string';
  }

  private async getRoleNames(userId: string): Promise<string[]> {
    const userRoles = await this.prisma.userRole.findMany({
      where: { userId },
      include: { role: { select: { name: true } } },
    });
    return userRoles.map(({ role }) => role.name);
  }

  private async canManageCourse(
    userId: string | undefined,
    courseId: string,
    courseOwnerId: string | null,
  ): Promise<boolean> {
    if (!userId) return false;
    const roles = await this.getRoleNames(userId);
    if (roles.includes(Role.admin)) return true;
    if (!roles.includes(Role.instructor)) return false;
    if (courseOwnerId === userId) return true;
    const assignment = await this.prisma.courseInstructor.findUnique({
      where: { courseId_userId: { courseId, userId } },
      select: { id: true },
    });
    return Boolean(assignment);
  }

  private async filterMaterialCollections(
    collections: any[][],
    userId: string | undefined,
    isEnrolled: boolean,
  ): Promise<any[][]> {
    if (!userId) return collections.map(() => []);
    const materialIds = [
      ...new Set(collections.flat().map((material) => material.id)),
    ];
    if (materialIds.length === 0) return collections;

    const shares = await this.prisma.materialShare.findMany({
      where: { userId, materialId: { in: materialIds } },
      select: { materialId: true },
    });
    const sharedMaterialIds = new Set(shares.map(({ materialId }) => materialId));
    const canRead = (material: any) => {
      const metadata =
        material.metadata &&
        typeof material.metadata === 'object' &&
        !Array.isArray(material.metadata)
          ? material.metadata
          : {};
      return (
        material.userId === userId ||
        sharedMaterialIds.has(material.id) ||
        (isEnrolled && metadata.shareWithCourse !== false)
      );
    };
    return collections.map((materials) =>
      materials.filter(canRead).map((material) => {
        const { userId: _userId, metadata: _metadata, ...visibleMaterial } =
          material;
        return visibleMaterial;
      }),
    );
  }

  async create(
    createCourseDto: CreateCourseDto,
    creatorId: string,
  ): Promise<Course> {
    const logContext = { code: createCourseDto.code, creatorId };

    try {
      const creatorRoles = await this.getRoleNames(creatorId);
      if (
        !creatorRoles.includes(Role.instructor) &&
        !creatorRoles.includes(Role.admin)
      ) {
        throw new ForbiddenException(
          'Only instructors or administrators can create courses',
        );
      }
      const creator = await this.prisma.user.findUnique({
        where: { id: creatorId },
        select: { institutionId: true },
      });
      if (!creator) throw new NotFoundException('Course creator not found');

      // Check if course code already exists
      if (createCourseDto.code) {
        const existingCourse = await this.prisma.course.findUnique({
          where: { code: createCourseDto.code },
        });
        if (existingCourse) {
          this.logger.warn(
            'Course creation failed: Code already exists',
            logContext,
          );
          throw new BadRequestException('Course code already exists');
        }
      }

      // Validate category if provided
      if (createCourseDto.categoryId) {
        const category = await this.prisma.courseCategory.findUnique({
          where: { id: createCourseDto.categoryId },
        });
        if (!category) {
          this.logger.warn('Course creation failed: Category not found', {
            ...logContext,
            categoryId: createCourseDto.categoryId,
          });
          throw new NotFoundException('Category not found');
        }
      }

      // Validate prerequisites
      if (createCourseDto.prerequisiteCourseIds?.length) {
        const prerequisiteIds = createCourseDto.prerequisiteCourseIds.map(
          (item) => (typeof item === 'string' ? item : item.courseId),
        );
        const prerequisites = await this.prisma.course.findMany({
          where: { id: { in: prerequisiteIds } },
        });
        if (prerequisites.length !== prerequisiteIds.length) {
          this.logger.warn('Invalid prerequisites', { ...logContext });
          throw new NotFoundException(
            'One or more prerequisite courses not found',
          );
        }
      }

      const course = await this.prisma.course.create({
        data: {
          ...createCourseDto,
          institutionId: creator.institutionId,
          createdById: creatorId,
          status: createCourseDto.status || CourseStatus.draft,
          enrollmentCount: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
          prerequisites: createCourseDto.prerequisiteCourseIds
            ? {
                create: createCourseDto.prerequisiteCourseIds.map((item) => {
                  const prerequisiteId =
                    typeof item === 'string' ? item : item.courseId;
                  const type =
                    typeof item === 'string'
                      ? PrerequisiteType.required
                      : item.type;
                  return {
                    type,
                    prerequisite: { connect: { id: prerequisiteId } },
                  };
                }),
              }
            : undefined,
        },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          prerequisites: {
            select: {
              type: true,
              prerequisite: { select: { id: true, title: true } },
            },
          },
        },
      });

      await this.setCache(course);

      // Explicitly update FTS vector (replacing DB trigger)
      await FtsUtils.updateFtsVector(this.prisma, 'courses', course.id);

      // Sync to global search index
      await this.searchSync.syncEntity('course', course.id);

      this.logger.log('Course created successfully', {
        ...logContext,
        courseId: course.id,
      });
      return course;
    } catch (error) {
      this.logger.error('Error creating course', {
        ...logContext,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async findAll(
    searchDto: CourseSearchDto,
    pagination: PaginationDto,
    userId?: string,
  ): Promise<{
    data: Course[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    const {
      search,
      categoryId,
      difficulty,
      status,
      isFeatured,
      instructorId,
      tags,
      page = 1,
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'DESC',
      minRating,
      maxPrice,
    } = searchDto;
    const skip = (page - 1) * limit;

    const roleNames = userId ? await this.getRoleNames(userId) : [];
    const isAdmin = roleNames.includes(Role.admin);
    const canManageDrafts =
      isAdmin || roleNames.includes(Role.instructor);
    const effectiveStatus =
      status !== CourseStatus.published && !canManageDrafts
        ? CourseStatus.published
        : status || CourseStatus.published;
    const canUsePublicCache =
      !userId && effectiveStatus === CourseStatus.published;
    const cacheKey = this.generateKey(
      'search',
      JSON.stringify({ searchDto, pagination }),
    );
    if (canUsePublicCache) {
      try {
        const cached = await this.redisService.get(cacheKey);
        if (this.isValidCache(cached)) {
          this.logger.log('Courses fetched from cache', { cacheKey });
          return JSON.parse(cached);
        }
      } catch (error) {
        this.logger.warn('Redis get failed in findAll:', error);
      }
    }

    try {
      // Use FTS (full-text search) if search term is provided (faster & ranked)
      if (
        search &&
        search.trim().length > 2 &&
        !(canManageDrafts && effectiveStatus !== CourseStatus.published)
      ) {
        return await this.findAllWithFts(
          search,
          { ...searchDto, status: effectiveStatus },
          pagination,
          userId,
        );
      }

      const whereConditions: Prisma.CourseWhereInput[] = [];

      if (search?.trim()) {
        const term = search.trim();
        whereConditions.push({
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { name: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
            { code: { contains: term, mode: 'insensitive' } },
          ],
        });
      }

      if (categoryId) {
        whereConditions.push({ categoryId });
      }

      if (difficulty) {
        whereConditions.push({ difficulty });
      }

      whereConditions.push({ status: effectiveStatus });
      if (
        canManageDrafts &&
        !isAdmin &&
        effectiveStatus !== CourseStatus.published &&
        userId
      ) {
        whereConditions.push({
          OR: [
            { createdById: userId },
            { instructors: { some: { userId } } },
          ],
        });
      }


      if (isFeatured !== undefined) {
        whereConditions.push({ isFeatured });
      }

      if (instructorId) {
        whereConditions.push({ createdById: instructorId });
      }

      if (tags && tags.length > 0) {
        whereConditions.push({ tags: { hasSome: tags } });
      }

      if (minRating) {
        whereConditions.push({ rating: { gte: minRating } });
      }

      if (maxPrice !== undefined) {
        whereConditions.push({
          OR: [{ price: null }, { price: { lte: maxPrice } }],
        });
      }

      const where: Prisma.CourseWhereInput =
        whereConditions.length > 0 ? { AND: whereConditions } : {};

      const [courses, total] = await Promise.all([
        this.prisma.course.findMany({
          where,
          skip,
          take: limit,
          include: {
            category: { select: { id: true, name: true, slug: true } },
            createdBy: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
          orderBy: { [sortBy]: sortOrder.toLowerCase() as 'asc' | 'desc' },
        }),
        this.prisma.course.count({ where }),
      ]);

      const result = {
        data: courses,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1,
        },
      };

      if (canUsePublicCache) {
        try {
          await this.redisService.set(
            cacheKey,
            JSON.stringify(result, (_key, value) =>
              typeof value === 'bigint' ? value.toString() : value,
            ),
            this.CACHE_TTL,
          );
        } catch (error) {
          this.logger.warn('Redis set failed in findAll:', error);
        }
      }

      // Add enrollment status if userId is provided (after caching result without user-specific data)
      if (userId && result.data.length > 0) {
        const enrollments = await this.prisma.courseEnrollment.findMany({
          where: {
            userId,
            courseId: { in: result.data.map((c) => c.id) },
          },
          select: { courseId: true },
        });
        const enrolledCourseIds = new Set(enrollments.map((e) => e.courseId));
        result.data.forEach((c: any) => {
          c.isEnrolled = enrolledCourseIds.has(c.id);
        });
      }

      this.logger.log('Courses fetched from database', { page, limit, total });
      return result;
    } catch (error) {
      this.logger.error('Error fetching courses', {
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async findManageable(
    searchDto: CourseSearchDto,
    pagination: PaginationDto,
    userId: string,
  ) {
    const roleNames = await this.getRoleNames(userId);
    const isAdmin = roleNames.includes(Role.admin);
    if (!isAdmin && !roleNames.includes(Role.instructor)) {
      throw new ForbiddenException('Only instructors or administrators can manage courses');
    }

    const whereConditions: Prisma.CourseWhereInput[] = [];
    if (!isAdmin) {
      whereConditions.push({
        OR: [
          { createdById: userId },
          { instructors: { some: { userId } } },
        ],
      });
    }
    if (searchDto.search?.trim()) {
      const term = searchDto.search.trim();
      whereConditions.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { name: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { code: { contains: term, mode: 'insensitive' } },
        ],
      });
    }
    if (searchDto.categoryId) whereConditions.push({ categoryId: searchDto.categoryId });
    if (searchDto.status) whereConditions.push({ status: searchDto.status });
    if (searchDto.difficulty) whereConditions.push({ difficulty: searchDto.difficulty });
    if (searchDto.isFeatured !== undefined) whereConditions.push({ isFeatured: searchDto.isFeatured });
    if (searchDto.tags?.length) whereConditions.push({ tags: { hasSome: searchDto.tags } });

    const where: Prisma.CourseWhereInput = whereConditions.length
      ? { AND: whereConditions }
      : {};
    const { page = 1, limit = 20 } = pagination;
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        skip,
        take: limit,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          instructors: {
            include: {
              user: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.course.count({ where }),
    ]);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }

  /**
   * Find courses using PostgreSQL full-text search (FTS) for better ranking & performance
   * @param search - Search term
   * @param searchDto - Search filters (category, difficulty, etc.)
   * @param pagination - Pagination params
   */
  private async findAllWithFts(
    search: string,
    searchDto: CourseSearchDto,
    pagination: PaginationDto,
    userId?: string,
  ): Promise<{
    data: Course[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    const { page = 1, limit = 20 } = pagination;
    const {
      categoryId,
      difficulty,
      status = CourseStatus.published,
      isFeatured,
      instructorId,
      tags,
      minRating,
      maxPrice,
    } = searchDto;
    const skip = (page - 1) * limit;

    try {
      // Build WHERE conditions with proper parameterization
      const params: unknown[] = [search]; // $1 = search term
      const filterConditions: string[] = [];
      let paramIndex = 2;

      if (status) {
        params.push(status);
        filterConditions.push(`c.status = $${paramIndex}`);
        paramIndex++;
      }
      if (categoryId) {
        params.push(categoryId);
        filterConditions.push(`c."categoryId" = $${paramIndex}`);
        paramIndex++;
      }
      if (difficulty) {
        params.push(difficulty);
        filterConditions.push(`c.difficulty = $${paramIndex}`);
        paramIndex++;
      }
      if (isFeatured !== undefined) {
        params.push(isFeatured);
        filterConditions.push(`c."isFeatured" = $${paramIndex}`);
        paramIndex++;
      }
      if (instructorId) {
        params.push(instructorId);
        filterConditions.push(`c."createdById" = $${paramIndex}`);
        paramIndex++;
      }
      if (minRating) {
        params.push(minRating);
        filterConditions.push(`c.rating >= $${paramIndex}`);
        paramIndex++;
      }
      if (maxPrice !== undefined) {
        params.push(maxPrice);
        filterConditions.push(`(c.price IS NULL OR c.price <= $${paramIndex})`);
        paramIndex++;
      }
      if (tags && tags.length > 0) {
        params.push(tags);
        filterConditions.push(`c.tags && $${paramIndex}`);
        paramIndex++;
      }

      const whereClause =
        filterConditions.length > 0
          ? ` AND ${filterConditions.join(' AND ')}`
          : '';

      // Add pagination parameters at the end
      const limitParamIdx = paramIndex;
      const offsetParamIdx = paramIndex + 1;
      params.push(limit, skip);

      // Count total results with FTS + filters
      const countResult = await this.prisma.$queryRawUnsafe<
        Array<{ total: number }>
      >(
        `SELECT COUNT(*)::int as total FROM "courses" c
         WHERE c.fts @@ plainto_tsquery('english', $1)${whereClause}`,
        ...params.slice(0, paramIndex), // exclude limit/offset for count
      );
      const total = countResult[0]?.total || 0;

      // Get paginated ranked results
      const courses = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT c.*, 
                ts_rank(c.fts, plainto_tsquery('english', $1))::float as relevance
         FROM "courses" c
         WHERE c.fts @@ plainto_tsquery('english', $1)${whereClause}
         ORDER BY relevance DESC, c."createdAt" DESC
         LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
        ...params,
      );

      const result = {
        data: courses,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1,
        },
      };

      // Add enrollment status if userId is provided
      if (userId && result.data.length > 0) {
        const enrollments = await this.prisma.courseEnrollment.findMany({
          where: {
            userId,
            courseId: { in: result.data.map((c: any) => c.id) },
          },
          select: { courseId: true },
        });
        const enrolledCourseIds = new Set(enrollments.map((e) => e.courseId));
        result.data.forEach((c: any) => {
          c.isEnrolled = enrolledCourseIds.has(c.id);
        });
      }

      this.logger.log('Courses fetched via FTS', {
        search,
        page,
        limit,
        total,
        resultCount: courses.length,
      });
      return result;
    } catch (error) {
      this.logger.warn('FTS query failed, falling back to basic search', {
        search,
        error: getErrorMessage(error),
      });
      // Fall back to basic search if FTS fails
      return this.findAllWithContains(search, searchDto, pagination, userId);
    }
  }

  private async findAllWithContains(
    search: string,
    searchDto: CourseSearchDto,
    pagination: PaginationDto,
    userId?: string,
  ) {
    const {
      categoryId,
      difficulty,
      status = CourseStatus.published,
      isFeatured,
      instructorId,
      tags,
      minRating,
      maxPrice,
      sortBy = 'createdAt',
      sortOrder = 'DESC',
    } = searchDto;
    const page = pagination.page || 1;
    const limit = pagination.limit || 20;
    const term = search.trim();
    const where: Prisma.CourseWhereInput = {
      AND: [
        {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { name: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
            { code: { contains: term, mode: 'insensitive' } },
          ],
        },
        { status },
        ...(categoryId ? [{ categoryId }] : []),
        ...(difficulty ? [{ difficulty }] : []),
        ...(isFeatured !== undefined ? [{ isFeatured }] : []),
        ...(instructorId ? [{ createdById: instructorId }] : []),
        ...(tags?.length ? [{ tags: { hasSome: tags } }] : []),
        ...(minRating ? [{ rating: { gte: minRating } }] : []),
        ...(maxPrice !== undefined
          ? [{ OR: [{ price: null }, { price: { lte: maxPrice } }] }]
          : []),
      ],
    };
    const [courses, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { [sortBy]: sortOrder.toLowerCase() as 'asc' | 'desc' },
      }),
      this.prisma.course.count({ where }),
    ]);
    const enrolledIds = userId
      ? new Set((await this.prisma.courseEnrollment.findMany({
          where: { userId, courseId: { in: courses.map((course) => course.id) } },
          select: { courseId: true },
        })).map((enrollment) => enrollment.courseId))
      : new Set<string>();

    return {
      data: courses.map((course) => ({
        ...course,
        ...(userId ? { isEnrolled: enrolledIds.has(course.id) } : {}),
      })) as Course[],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }

  async findOne(id: string, userId?: string): Promise<ExtendedCourse> {
    try {
      const course = await this.prisma.course.findUnique({
        where: { id },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          materials: true,
          units: {
            include: { 
              materials: true,
              topics: {
                include: { materials: true },
                orderBy: { order: 'asc' },
              }
            },
            orderBy: { order: 'asc' },
          },
          createdBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              specialization: true,
            },
          },
          prerequisites: {
            select: {
              type: true,
              prerequisite: {
                select: { id: true, title: true, status: true },
              },
            },
          },
          enrollments: { select: { id: true } },
        },
      });

      if (!course) {
        this.logger.warn('Course not found', { courseId: id });
        throw new NotFoundException(`Course with ID ${id} not found`);
      }

      const canManage = await this.canManageCourse(
        userId,
        course.id,
        course.createdById,
      );
      if (!canManage && course.status !== CourseStatus.published) {
        throw new NotFoundException(`Course with ID ${id} not found`);
      }

      let isEnrolled = false;
      let userProgress: {
        progressPercentage: number | null;
        lastAccessedAt: Date | null;
      } | null = null;

      if (userId) {
        const enrollment = await this.prisma.courseEnrollment.findUnique({
          where: { userId_courseId: { userId, courseId: id } },
        });
        isEnrolled =
          enrollment?.status === EnrollmentStatus.active ||
          enrollment?.status === EnrollmentStatus.completed;

        if (isEnrolled && enrollment) {
          if (
            enrollment.progressPercentage !== null ||
            enrollment.lastAccessed !== null
          ) {
            userProgress = {
              progressPercentage: enrollment.progressPercentage,
              lastAccessedAt: enrollment.lastAccessed,
            };
          }
        }
      }

      let visibleCourse = course;
      if (!canManage) {
        const visibleUnits = course.units.filter((unit) => unit.isPublished);
        const collections = [
          course.materials,
          ...visibleUnits.flatMap((unit) => [
            unit.materials,
            ...unit.topics.map((topic) => topic.materials),
          ]),
        ];
        const filteredCollections = await this.filterMaterialCollections(
          collections,
          userId,
          isEnrolled,
        );
        let collectionIndex = 0;
        const materials = filteredCollections[collectionIndex++];
        const units = visibleUnits.map((unit) => {
          const unitMaterials = filteredCollections[collectionIndex++];
          const topics = unit.topics.map((topic) => ({
            ...topic,
            materials: filteredCollections[collectionIndex++],
          }));
          return { ...unit, materials: unitMaterials, topics };
        });
        visibleCourse = { ...course, materials, units };
      }

      const visiblePrerequisites = canManage
        ? course.prerequisites || []
        : (course.prerequisites || []).filter(
            (p) => p.prerequisite.status === CourseStatus.published,
          );
      const normalizedPrereqs = visiblePrerequisites.map((p) => ({
        prerequisite: {
          id: p.prerequisite.id,
          title: p.prerequisite.title ?? '',
        },
        type: p.type,
      }));

      const normalizedCategory = course.category
        ? {
            id: course.category.id,
            name: course.category.name,
            slug: course.category.slug,
            parentCategory: (course.category as any).parentCategory
              ? {
                  id: (course.category as any).parentCategory.id,
                  name: (course.category as any).parentCategory.name,
                }
              : undefined,
          }
        : undefined;

      const normalizedCreatedBy = course.createdBy
        ? {
            id: course.createdBy.id,
            firstName: course.createdBy.firstName ?? '',
            lastName: course.createdBy.lastName ?? '',
            expertise: (course.createdBy as any).expertise || [],
            rating: (course.createdBy as any).rating ?? undefined,
          }
        : undefined;

      const result: ExtendedCourse = {
        ...visibleCourse,
        isEnrolled,
        userProgress,
        prerequisites: normalizedPrereqs,
        category: normalizedCategory,
        createdBy: normalizedCreatedBy,
      };

      this.logger.log('Course fetched from database', { courseId: id });
      return result;
    } catch (error) {
      this.logger.error('Error fetching course', {
        courseId: id,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async update(
    id: string,
    updateCourseDto: UpdateCourseDto,
    userId: string,
  ): Promise<Course> {
    try {
      const existingCourse = await this.prisma.course.findUnique({
        where: { id },
        include: { createdBy: true },
      });

      if (!existingCourse) {
        this.logger.warn('Course not found for update', { courseId: id });
        throw new NotFoundException(`Course with ID ${id} not found`);
      }

      if (!(await this.canManageCourse(userId, id, existingCourse.createdById))) {
        this.logger.warn('Unauthorized course update attempt', {
          courseId: id,
          userId,
        });
        throw new ForbiddenException(
          'Only an assigned course instructor or an admin can update this course',
        );
      }

      if (updateCourseDto.categoryId) {
        const category = await this.prisma.courseCategory.findUnique({
          where: { id: updateCourseDto.categoryId },
        });
        if (!category) {
          this.logger.warn('Category not found for update', {
            courseId: id,
            categoryId: updateCourseDto.categoryId,
          });
          throw new NotFoundException('Category not found');
        }
      }

      if (updateCourseDto.prerequisiteCourseIds?.length) {
        const prerequisiteIds = updateCourseDto.prerequisiteCourseIds.map(
          (item) => (typeof item === 'string' ? item : item.courseId),
        );
        const prerequisites = await this.prisma.course.findMany({
          where: { id: { in: prerequisiteIds } },
        });
        if (prerequisites.length !== prerequisiteIds.length) {
          this.logger.warn('Invalid prerequisites for update', {
            courseId: id,
          });
          throw new NotFoundException(
            'One or more prerequisite courses not found',
          );
        }
      }

      const updatedCourse = await this.prisma.course.update({
        where: { id },
        data: {
          ...updateCourseDto,
          updatedAt: new Date(),
          prerequisites: updateCourseDto.prerequisiteCourseIds
            ? {
                deleteMany: {},
                create: updateCourseDto.prerequisiteCourseIds.map((item) => {
                  const prerequisiteId =
                    typeof item === 'string' ? item : item.courseId;
                  const type =
                    typeof item === 'string'
                      ? PrerequisiteType.required
                      : item.type;
                  return {
                    type,
                    prerequisite: { connect: { id: prerequisiteId } },
                  };
                }),
              }
            : undefined,
        },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          units: { select: { id: true, name: true, order: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          prerequisites: {
            select: {
              type: true,
              prerequisite: { select: { id: true, title: true } },
            },
          },
        },
      });

      await this.clearCache(existingCourse);
      await this.setCache(updatedCourse);

      // Explicitly update FTS vector (replacing DB trigger)
      await FtsUtils.updateFtsVector(this.prisma, 'courses', updatedCourse.id);

      // Sync to global search index
      await this.searchSync.syncEntity('course', updatedCourse.id);

      this.logger.log('Course updated successfully', { courseId: id, userId });
      return updatedCourse;
    } catch (error) {
      this.logger.error('Error updating course', {
        courseId: id,
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async remove(id: string, userId: string): Promise<{ message: string }> {
    try {
      const existingCourse = await this.prisma.course.findUnique({
        where: { id },
        include: { createdBy: true },
      });

      if (!existingCourse) {
        this.logger.warn('Course not found for deletion', { courseId: id });
        throw new NotFoundException(`Course with ID ${id} not found`);
      }

      if (!(await this.canManageCourse(userId, id, existingCourse.createdById))) {
        this.logger.warn('Unauthorized course deletion attempt', {
          courseId: id,
          userId,
        });
        throw new ForbiddenException(
          'Only an assigned course instructor or an admin can delete this course',
        );
      }

      if (existingCourse.status === CourseStatus.published) {
        throw new BadRequestException(
          'Published courses cannot be hard-deleted. Archive the course first.',
        );
      }

      // Integrity Guard: Check if this course is referenced in any learning paths
      const referencingModules = await this.prisma.learningPathModule.findMany({
        where: { courseId: id },
        include: {
          phase: {
            include: {
              learningPath: {
                select: { id: true, title: true },
              },
            },
          },
        },
      });

      if (referencingModules.length > 0) {
        const pathTitles = Array.from(
          new Set(
            referencingModules
              .map((m) => m.phase?.learningPath?.title)
              .filter(Boolean),
          ),
        );
        this.logger.warn('Course deletion blocked by learning path constraint', {
          courseId: id,
          pathTitles,
        });
        throw new BadRequestException(
          `Cannot delete course: it is currently required in curriculum: ${pathTitles.join(', ')}. Please remove it from the learning path(s) first.`,
        );
      }

      const [
        enrollmentCount,
        progressCount,
        curriculumCourseCount,
        questionCount,
        questionTopicCount,
      ] =
        await Promise.all([
          this.prisma.courseEnrollment.count({ where: { courseId: id } }),
          this.prisma.progress.count({ where: { courseId: id } }),
          this.prisma.curriculumCourse.count({ where: { courseId: id } }),
          this.prisma.question.count({
            where: {
              OR: [
                { courseId: id },
                { unit: { is: { courseId: id } } },
              ],
            },
          }),
          this.prisma.questionTopic.count({
            where: {
              topic: {
                is: { unit: { is: { courseId: id } } },
              },
            },
          }),
        ]);
      if (
        enrollmentCount > 0 ||
        progressCount > 0 ||
        curriculumCourseCount > 0 ||
        questionCount > 0 ||
        questionTopicCount > 0
      ) {
        throw new BadRequestException(
          'Cannot delete a course with student history, curriculum references, or questions linked to its topics. Archive it or create a new curriculum version instead.',
        );
      }

      await this.prisma.course.delete({ where: { id } });
      await this.searchSync.syncEntity('course', id);
      await this.clearCache(existingCourse);
      this.logger.log('Course deleted successfully', { courseId: id, userId });
      return { message: 'Course deleted successfully' };
    } catch (error) {
      this.logger.error('Error deleting course', {
        courseId: id,
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async enrollUser(
    courseId: string,
    userId: string,
  ): Promise<CourseEnrollment> {
    try {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId, status: CourseStatus.published },
        include: {
          units: true,
          prerequisites: {
            include: { prerequisite: { select: { id: true } } },
          },
        },
      });

      if (!course) {
        this.logger.warn('Course not found or not published', {
          courseId,
          userId,
        });
        throw new NotFoundException(
          'Course not found or not available for enrollment',
        );
      }

      const existingEnrollment = await this.prisma.courseEnrollment.findUnique({
        where: { userId_courseId: { userId, courseId } },
      });

      if (
        existingEnrollment &&
        (existingEnrollment.status === EnrollmentStatus.completed ||
          existingEnrollment.status === EnrollmentStatus.dropped)
      ) {
        throw new BadRequestException(
          'A completed or withdrawn course enrollment cannot be reactivated',
        );
      }
      if (existingEnrollment?.status === EnrollmentStatus.active) {
        throw new BadRequestException('User already enrolled in this course');
      }

      // Check workload capacity
      await this.workloadService.validateWorkload(userId, courseId);

      // Check prerequisites
      await this.checkPrerequisites(course, userId);

      const enrollment = existingEnrollment
        ? await this.prisma.courseEnrollment.update({
            where: { userId_courseId: { userId, courseId } },
            data: {
              status: EnrollmentStatus.active,
              enrolledAt: new Date(),
              completedAt: null,
              totalUnits: course.units?.length || 0,
            },
          })
        : await this.prisma.courseEnrollment.create({
            data: {
              userId,
              courseId,
              totalUnits: course.units?.length || 0,
              status: EnrollmentStatus.active,
              enrolledAt: new Date(),
              progressPercentage: 0,
            },
          });

      // Initialize progress tracking in the unified Progress table
      const courseProgress = await this.prisma.progress.findFirst({
        where: {
          userId,
          topicId: null,
          materialId: null,
          unitId: null,
          courseId,
        },
        select: { id: true },
      });
      if (!courseProgress) {
        await this.prisma.progress.create({
          data: {
            userId,
            topicId: null as any,
            materialId: null as any,
            unitId: null as any,
            courseId,
            status: ProgressStatus.notStarted,
            progressPercentage: 0,
            timeSpent: 0,
            lastAccessedAt: new Date(),
          },
        });
      }

      // Update enrollment count
      await this.prisma.course.update({
        where: { id: courseId },
        data: { enrollmentCount: { increment: 1 } },
      });

      await this.clearCache(course);
      this.logger.log('User enrolled successfully', { courseId, userId });
      return enrollment;
    } catch (error) {
      this.logger.error('Error enrolling user', {
        courseId,
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async unenroll(courseId: string, userId: string): Promise<void> {
    try {
      const enrollment = await this.prisma.courseEnrollment.findUnique({
        where: { userId_courseId: { userId, courseId } },
      });

      if (!enrollment) {
        this.logger.warn('Enrollment not found', { courseId, userId });
        throw new NotFoundException('Enrollment not found');
      }

      await this.prisma.courseEnrollment.update({
        where: { userId_courseId: { userId, courseId } },
        data: { status: EnrollmentStatus.dropped },
      });

      await this.prisma.progress.updateMany({
        where: {
          userId,
          courseId,
          unitId: { not: null },
          topicId: null,
          materialId: null,
          status: { in: [ProgressStatus.inProgress, ProgressStatus.completed] },
        },
        data: { status: ProgressStatus.dropped },
      });

      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
      });
      if (
        course &&
        (enrollment.status === EnrollmentStatus.active ||
          enrollment.status === EnrollmentStatus.completed)
      ) {
        await this.prisma.course.update({
          where: { id: courseId },
          data: { enrollmentCount: { decrement: 1 } },
        });
        await this.clearCache(course);
      }

      this.logger.log('User unenrolled successfully', { courseId, userId });
    } catch (error) {
      this.logger.error('Error unenrolling user', {
        courseId,
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getPrerequisites(courseId: string, userId?: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: {
        prerequisites: {
          include: {
            prerequisite: {
              select: { id: true, title: true, code: true, status: true },
            },
          },
        },
      },
    });

    if (!course) {
      throw new NotFoundException('Course not found');
    }

    const canManage = await this.canManageCourse(
      userId,
      course.id,
      course.createdById,
    );
    if (!canManage && course.status !== CourseStatus.published) {
      throw new NotFoundException('Course not found');
    }
    const prerequisites = canManage
      ? course.prerequisites
      : course.prerequisites.filter(
          ({ prerequisite }) =>
            prerequisite.status === CourseStatus.published,
        );

    return {
      courseIds: prerequisites.map((p) => p.prerequisite.id),
      prerequisiteCourses: prerequisites.map((p) => ({
        id: p.prerequisite.id,
        title: p.prerequisite.title || 'Untitled Course',
        code: p.prerequisite.code || '',
        type: p.type,
      })),
      skills: [], // TODO: Add skill prerequisites when supported by schema
      description: prerequisites.some(
        (p) => p.type === PrerequisiteType.required,
      )
        ? 'You must complete the following mandatory courses before enrolling:'
        : prerequisites.length > 0
          ? 'We recommend completing the following courses for a better experience:'
          : 'No prerequisites required.',
    };
  }

  async updateProgress(
    courseId: string,
    userId: string,
    unitId: string,
  ): Promise<void> {
    try {
      const enrollment = await this.prisma.courseEnrollment.findUnique({
        where: { userId_courseId: { userId, courseId } },
      });

      if (!enrollment) {
        this.logger.warn('Enrollment not found for progress update', {
          courseId,
          userId,
          unitId,
        });
        throw new NotFoundException('Enrollment not found');
      }

      const totalUnits = await this.prisma.unit.count({ where: { courseId } });
      const progress = await this.prisma.progress.findFirst({
        where: { userId, courseId, topicId: null, materialId: null },
      });

      if (!progress) {
        this.logger.warn('Progress not found', { courseId, userId });
        throw new NotFoundException('Progress not found');
      }

      // Calculate completed units via materials in the Progress table
      const units = await this.prisma.unit.findMany({
        where: { courseId },
        include: { materials: true },
      });
      let completedUnits = 0;
      for (const unit of units) {
        const materialCount = unit.materials.length;
        if (materialCount === 0) {
          continue;
        }
        const completedMaterials = await this.prisma.progress.count({
          where: { userId, material: { unitId: unit.id }, isCompleted: true },
        });
        if (completedMaterials === materialCount) {
          completedUnits++;
        }
      }
      const progressPercentage =
        totalUnits > 0 ? (completedUnits / totalUnits) * 100 : 0;

      if (progress) {
        await this.prisma.progress.update({
          where: { id: progress.id },
          data: {
            progressPercentage: Math.round(progressPercentage),
            lastAccessedAt: new Date(),
          },
        });
      }

      await this.prisma.courseEnrollment.update({
        where: { userId_courseId: { userId, courseId } },
        data: {
          completedUnits,
          progressPercentage,
          lastAccessed: new Date(),
          ...(progressPercentage >= 100 && {
            status: EnrollmentStatus.completed,
            completedAt: new Date(),
          }),
        },
      });

      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
      });
      if (course) {
        await this.clearCache(course);
      }

      this.logger.log('Progress updated successfully', {
        courseId,
        userId,
        unitId,
      });
    } catch (error) {
      this.logger.error('Error updating progress', {
        courseId,
        userId,
        unitId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getEnrollments(
    userId: string,
    status?: EnrollmentStatus,
    page = 1,
    limit = 20,
  ): Promise<{ items: CourseEnrollment[]; total: number; page: number; pageSize: number }> {
    try {
      const skip = (page - 1) * limit;
      const where: Prisma.CourseEnrollmentWhereInput = { userId };
      if (status) {
        where.status = status;
      }

      const [enrollments, total] = await Promise.all([
        this.prisma.courseEnrollment.findMany({
          where,
          skip,
          take: limit,
          include: {
            course: {
              include: {
                category: { select: { id: true, name: true, slug: true } },
                createdBy: {
                  select: { id: true, firstName: true, lastName: true },
                },
              },
            },
          },
          orderBy: { enrolledAt: 'desc' },
        }),
        this.prisma.courseEnrollment.count({ where }),
      ]);

      this.logger.log('Enrollments fetched successfully', { userId, status, total });
      return {
        items: enrollments,
        total,
        page,
        pageSize: limit,
      };
    } catch (error) {
      this.logger.error('Error fetching enrollments', {
        userId,
        status,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getFeaturedCourses(limit = 10, userId?: string): Promise<Course[]> {
    const cacheKey = this.generateKey('featured', `limit:${limit}`);
    try {
      const cached = await this.redisService.get(cacheKey);
      if (this.isValidCache(cached)) {
        this.logger.log('Featured courses fetched from cache', { limit });
        const courses = JSON.parse(cached) as Course[];
        
        if (userId && courses.length > 0) {
          const enrollments = await this.prisma.courseEnrollment.findMany({
            where: {
              userId,
              courseId: { in: courses.map((c: any) => c.id) },
            },
            select: { courseId: true },
          });
          const enrolledCourseIds = new Set(enrollments.map(e => e.courseId));
          courses.forEach((c: any) => {
            c.isEnrolled = enrolledCourseIds.has(c.id);
          });
        }
        
        return courses;
      }
    } catch (error) {
      this.logger.warn('Redis get failed in getFeaturedCourses:', error);
    }

    try {
      const courses = await this.prisma.course.findMany({
        where: { status: CourseStatus.published, isFeatured: true },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ rating: 'desc' }, { enrollmentCount: 'desc' }],
        take: limit,
      });

      try {
        await this.redisService.set(
          cacheKey,
          JSON.stringify(courses, (_key, value) =>
            typeof value === 'bigint' ? value.toString() : value,
          ),
          this.CACHE_TTL,
        );
      } catch (error) {
        this.logger.warn('Redis set failed in getFeaturedCourses:', error);
      }

      if (userId && courses.length > 0) {
        const enrollments = await this.prisma.courseEnrollment.findMany({
          where: {
            userId,
            courseId: { in: courses.map((c) => c.id) },
          },
          select: { courseId: true },
        });
        const enrolledCourseIds = new Set(enrollments.map((e) => e.courseId));
        courses.forEach((c: any) => {
          c.isEnrolled = enrolledCourseIds.has(c.id);
        });
      }

      this.logger.log('Featured courses fetched from database', { limit });
      return courses;
    } catch (error) {
      this.logger.error('Error fetching featured courses', {
        limit,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  /**
   * Recommends courses related to the learner's current classes.
   * If there is no matching history, starts with popular published courses.
   */
  async getRecommendedCourses(userId: string, limit = 10): Promise<Course[]> {
    const cacheKey = this.generateKey(
      'recommended-v2',
      `user:${userId}:limit:${limit}`,
    );

    try {
      const cached = await this.redisService.get(cacheKey);
      if (this.isValidCache(cached)) {
        return JSON.parse(cached) as Course[];
      }
    } catch (error) {
      this.logger.warn('Redis get failed in getRecommendedCourses:', error);
    }

    try {
      const userEnrollments = await this.prisma.courseEnrollment.findMany({
        where: {
          userId,
          status: { in: [EnrollmentStatus.active, EnrollmentStatus.completed] },
        },
        include: { course: { include: { category: true } } },
      });

      const enrolledCategoryIds = userEnrollments
        .map((e): string | undefined => e.course.category?.id)
        .filter((id): id is string => !!id);
      const enrolledCourseIds = userEnrollments.map((enrollment) => enrollment.courseId);

      const where: Prisma.CourseWhereInput = {
        status: CourseStatus.published,
        ...(enrolledCourseIds.length > 0 && {
          id: { notIn: enrolledCourseIds },
        }),
      };

      if (enrolledCategoryIds.length > 0) {
        where.categoryId = { in: enrolledCategoryIds };
      }

      let courses = await this.prisma.course.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ rating: 'desc' }, { enrollmentCount: 'desc' }],
        take: limit,
      });

      let usingFeaturedFallback = false;
      if (courses.length === 0) {
        usingFeaturedFallback = true;
        courses = await this.prisma.course.findMany({
          where: {
            isFeatured: true,
            status: CourseStatus.published,
            ...(enrolledCourseIds.length > 0 && {
              id: { notIn: enrolledCourseIds },
            }),
          },
          include: {
            category: { select: { id: true, name: true, slug: true } },
            createdBy: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
          take: limit,
          orderBy: { createdAt: 'desc' },
        });
      }

      const recommendations = courses.map((course) => ({
        ...course,
        recommendationReason:
          usingFeaturedFallback
            ? 'Featured course selected because there were no available matches in your class subjects.'
            : enrolledCategoryIds.length === 0
              ? 'Popular among learners and highly rated; you have no class-subject history yet.'
              : `Related to ${course.category?.name ?? 'a subject'} from your current or completed classes.`,
      })) as Course[];

      await this.cacheRecommended(cacheKey, recommendations);
      return recommendations;
    } catch (error) {
      this.logger.error('Error in getRecommendedCourses', {
        userId,
        limit,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  private async cacheRecommended(key: string, courses: Course[]) {
    try {
      await this.redisService.set(
        key,
        JSON.stringify(courses, (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
        this.CACHE_TTL,
      );
    } catch (error) {
      this.logger.warn('Redis set failed in cacheRecommended:', error);
    }
  }

  private async checkPrerequisites(
    course: Course & {
      prerequisites: { type: PrerequisiteType; prerequisite: { id: string } }[];
    },
    userId: string,
  ): Promise<void> {
    try {
      if (!course.prerequisites || course.prerequisites.length === 0) {
        return;
      }

      const completedEnrollments = await this.prisma.courseEnrollment.findMany({
        where: { userId, status: EnrollmentStatus.completed },
        select: { courseId: true },
      });

      const completedCourseIds = completedEnrollments.map((e) => e.courseId);
      const missingPrerequisites = course.prerequisites.filter(
        (prereq) =>
          prereq.type === PrerequisiteType.required &&
          !completedCourseIds.includes(prereq.prerequisite.id),
      );

      if (missingPrerequisites.length > 0) {
        const prerequisiteCourses = await this.prisma.course.findMany({
          where: {
            id: { in: missingPrerequisites.map((p) => p.prerequisite.id) },
          },
          select: { id: true, title: true },
        });

        this.logger.warn('Prerequisites not met', {
          courseId: course.id,
          userId,
          missingPrerequisites: missingPrerequisites.map(
            (p) => p.prerequisite.id,
          ),
        });
        throw new BadRequestException(
          `Prerequisites not met. Please complete: ${prerequisiteCourses.map((c) => c.title).join(', ')}`,
        );
      }
    } catch (error) {
      this.logger.error('Error checking prerequisites', {
        courseId: course.id,
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  private async setCache(course: Course | ExtendedCourse): Promise<void> {
    try {
      const courseString = JSON.stringify(course, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value,
      );
      const keys = [
        this.generateKey('id', course.id),
        ...(course.code ? [this.generateKey('code', course.code)] : []),
      ];
      await Promise.all(
        keys.map((k) => this.redisService.set(k, courseString, this.CACHE_TTL)),
      );
      this.logger.debug('Course cached', { courseId: course.id });
    } catch (error) {
      this.logger.error('Error setting cache', {
        courseId: course.id,
        error: getErrorMessage(error),
      });
    }
  }

  private async clearCache(course: Course): Promise<void> {
    try {
      if (!course) {
        return;
      }
      const keys = [
        this.generateKey('id', course.id),
        ...(course.code ? [this.generateKey('code', course.code)] : []),
      ];
      await Promise.all(keys.map((k) => this.redisService.del(k)));
      await this.redisService.delPattern(`${this.CACHE_PREFIX}:search:*`);
      await this.redisService.delPattern(`${this.CACHE_PREFIX}:featured:*`);
      await this.redisService.delPattern(`${this.CACHE_PREFIX}:recommended:*`);
      await this.redisService.delPattern(
        `${this.CACHE_PREFIX}:recommended-v2:*`,
      );
      await Promise.all([
        this.redisService.delPattern('unit:*:questions:v3:*'),
        this.redisService.delPattern('topic:*:questions:v3:*'),
        this.redisService.delPattern('quizzes:*'),
        this.redisService.delPattern('quiz:*'),
      ]);
      this.logger.debug('Course cache cleared', { courseId: course.id });
    } catch (error) {
      this.logger.error('Error clearing cache', {
        courseId: course?.id,
        error: getErrorMessage(error),
      });
    }
  }

  async assignInstructor(
    courseId: string,
    instructorId: string,
    actorId: string,
  ): Promise<void> {
    const logContext = { courseId, instructorId, actorId };
    this.logger.log('Attempting to assign instructor to course', logContext);

    try {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
      });
      if (!course) {
        this.logger.warn(
          'Assign instructor failed: Course not found',
          logContext,
        );
        throw new NotFoundException(`Course with ID ${courseId} not found`);
      }

      if (
        !(await this.canManageCourse(actorId, course.id, course.createdById))
      ) {
        throw new ForbiddenException(
          'Only this course’s instructor or an administrator can assign instructors',
        );
      }

      const instructor = await this.prisma.user.findUnique({
        where: { id: instructorId },
        include: { userRoles: { include: { role: true } } },
      });
      if (!instructor) {
        this.logger.warn(
          'Assign instructor failed: Instructor not found',
          logContext,
        );
        throw new NotFoundException(`User with ID ${instructorId} not found`);
      }

      const isInstructor = instructor.userRoles.some(
        (userRole) =>
          userRole.role.name === 'instructor' || userRole.role.name === 'admin',
      );

      if (!isInstructor) {
        this.logger.warn('User is not an instructor or admin', logContext);
        throw new ForbiddenException(
          'The specified user is not an instructor or admin.',
        );
      }

      const existingAssignment = await this.prisma.courseInstructor.findUnique({
        where: { courseId_userId: { courseId, userId: instructorId } },
      });

      if (existingAssignment) {
        this.logger.warn(
          'Instructor already assigned to this course',
          logContext,
        );
        throw new BadRequestException(
          'This instructor is already assigned to the course.',
        );
      }

      await this.prisma.courseInstructor.create({
        data: {
          courseId,
          userId: instructorId,
          assignedAt: new Date(),
        },
      });

      await this.prisma.notification.create({
        data: {
          userId: instructorId,
          message: `You have been assigned as an instructor to the course: "${course.name}"`,
          type: 'course_assignment',
          priority: 'medium',
        },
      });

      await this.clearCache(course);
      this.logger.log('Successfully assigned instructor to course', logContext);
    } catch (error) {
      this.logger.error('Error assigning instructor to course', {
        ...logContext,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getUserCourseStats(userId: string): Promise<{
    totalEnrolled: number;
    completed: number;
    inProgress: number;
    avgScore: number | null;
    hoursSpent: number;
    streak: number;
  }> {
    try {
      if (
        typeof this.prisma.courseEnrollment?.findMany === 'function' &&
        typeof this.prisma.studySession?.aggregate === 'function'
      ) {
        const [enrollments, studyMinutes, assessmentScores, learningActivities] =
          await Promise.all([
            this.prisma.courseEnrollment.findMany({
            where: {
              userId,
              status: { in: [EnrollmentStatus.active, EnrollmentStatus.completed] },
            },
            select: { status: true },
            }),
            this.prisma.studySession.aggregate({
            where: {
              userId,
              isValid: true,
              endTime: { not: null },
              duration: { gte: 0 },
            },
            _sum: { duration: true },
            }),
            typeof this.prisma.quizAttempt?.aggregate === 'function'
              ? this.prisma.quizAttempt.aggregate({
                  where: { userId, completedAt: { not: null } },
                  _avg: { percentage: true },
                })
              : Promise.resolve({ _avg: { percentage: null } }),
            typeof this.prisma.userActivity?.findMany === 'function'
              ? this.prisma.userActivity.findMany({
                  where: {
                    userId,
                    type: {
                      in: [
                        UserActivityType.LEARNING,
                        UserActivityType.QUIZ_ATTEMPT,
                        UserActivityType.STUDY_SESSION,
                        UserActivityType.FLASHCARD_REVIEW,
                        UserActivityType.FLASHCARD_SESSION,
                      ],
                    },
                  },
                  select: { createdAt: true },
                })
              : Promise.resolve([]),
          ]);
        const completed = enrollments.filter(
          (enrollment) => enrollment.status === EnrollmentStatus.completed,
        ).length;
        const totalEnrolled = enrollments.length;
        const hoursSpent =
          Math.round(((studyMinutes._sum.duration ?? 0) / 60) * 10) / 10;
        const averageScore = assessmentScores._avg.percentage;
        const streak = calculateLearningStreaks(
          learningActivities.map((activity) => activity.createdAt),
        );
        return {
          totalEnrolled,
          completed,
          inProgress: Math.max(0, totalEnrolled - completed),
          avgScore:
            typeof averageScore === 'number'
              ? Math.round(averageScore * 10) / 10
              : null,
          hoursSpent,
          streak: streak.currentStreak,
        };
      }
      const stats = await this.aiAnalyticsService.getUserCourseStats(userId);

      this.logger.log('Course stats retrieved successfully', {
        userId,
        totalEnrolled: stats.totalEnrolled,
        completed: stats.completed,
      });

      return {
        totalEnrolled: stats.totalEnrolled,
        completed: stats.completed,
        inProgress: stats.inProgress,
        avgScore: stats.averageScore,
        hoursSpent: stats.hoursSpent,
        streak: stats.streak,
      };
    } catch (error) {
      this.logger.error('Error getting user course stats', {
        userId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getTopic(
    courseId: string,
    unitId: string,
    topicId: string,
    userId?: string,
  ) {
    try {
      this.logger.log(
        `getTopic called with courseId=${courseId}, unitId=${unitId}, topicId=${topicId}`,
      );

      // Verify the course exists
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true, status: true, createdById: true },
      });

      if (!course) {
        throw new NotFoundException(`Course with ID ${courseId} not found`);
      }
      const canManage = await this.canManageCourse(
        userId,
        course.id,
        course.createdById,
      );

      // Verify the unit exists and belongs to the course
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { id: true, courseId: true, isPublished: true },
      });

      if (!unit) {
        throw new NotFoundException(`Unit with ID ${unitId} not found`);
      }

      if (unit.courseId !== courseId) {
        throw new NotFoundException(
          `Unit ${unitId} does not belong to course ${courseId}`,
        );
      }
      if (
        !canManage &&
        (course.status !== CourseStatus.published || !unit.isPublished)
      ) {
        throw new NotFoundException(
          `Topic ${topicId} is not available`,
        );
      }

      // Check if topic exists in unit
      const topicsInUnit = await this.prisma.topic.findMany({
        where: { unitId },
        select: { id: true, name: true },
      });
      this.logger.log(
        `Topics in unit ${unitId}: ${topicsInUnit.map((t) => `${t.name}(${t.id})`).join(', ')}`,
      );

      // Fetch the topic with its materials
      const topic = await this.prisma.topic.findUnique({
        where: { id: topicId },
        include: {
          materials: {
            select: {
              id: true,
              title: true,
              type: true,
              fileId: true,
              content: true,
              description: true,
              duration: true,
              createdAt: true,
              userId: true,
              metadata: true,
            },
            orderBy: { createdAt: 'asc' },
          },
          quizzes: {
            where: canManage ? undefined : { isPublished: true },
            select: {
              id: true,
              title: true,
              description: true,
              questionCount: true,
              timeLimit: true,
            },
          },
          unit: {
            select: { id: true, name: true, title: true },
          },
        },
      });

      if (!topic) {
        throw new NotFoundException(`Topic with ID ${topicId} not found`);
      }

      if (topic.unitId !== unitId) {
        throw new NotFoundException(
          `Topic ${topicId} does not belong to unit ${unitId}`,
        );
      }

      if (!canManage) {
        const enrollment = userId
          ? await this.prisma.courseEnrollment.findUnique({
              where: { userId_courseId: { userId, courseId } },
              select: { status: true },
            })
          : null;
        const isEnrolled =
          enrollment?.status === EnrollmentStatus.active ||
          enrollment?.status === EnrollmentStatus.completed;
        const [visibleMaterials] = await this.filterMaterialCollections(
          [topic.materials],
          userId,
          isEnrolled,
        );
        topic.materials = visibleMaterials.map(
          ({ userId: _userId, metadata: _metadata, ...material }) => material,
        ) as typeof topic.materials;
      }

      if (userId) {
        const previousTopic = await this.prisma.topic.findFirst({
          where: {
            unitId,
            order: { lt: topic.order },
          },
          orderBy: { order: 'desc' },
          select: { id: true },
        });

        if (previousTopic) {
          const previousProgress = await this.prisma.progress.findFirst({
            where: {
              userId,
              topicId: previousTopic.id,
              materialId: null,
              unitId,
              courseId,
            },
            orderBy: { updatedAt: 'desc' },
            select: { status: true, quizScores: true },
          });
          const quizScores = previousProgress?.quizScores as Record<string, unknown> | null;
          const previousTopicUnlocked =
            quizScores?.nextTopicUnlocked === true;

          if (!previousTopicUnlocked) {
            throw new ForbiddenException(
              'Pass the previous topic quiz to unlock this topic',
            );
          }
        }
      }

      // Track topic access if user provided
      if (userId) {
        const topicProgress = await this.prisma.progress.findFirst({
          where: { userId, topicId, materialId: null, unitId, courseId },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        });

        const accessUpdate = topicProgress
          ? this.prisma.progress.update({
              where: { id: topicProgress.id },
              data: { lastAccessedAt: new Date() },
            })
          : this.prisma.progress.create({
              data: {
                userId,
                topicId,
                courseId,
                unitId,
                status: ProgressStatus.inProgress,
                progressPercentage: 0,
              },
            });

        await accessUpdate.catch(() => {
          // Ignore errors from access tracking
        });
      }

      return topic;
    } catch (error: any) {
      this.logger.error(
        `Error fetching topic ${topicId} from unit ${unitId} in course ${courseId}`,
        {
          error: getErrorMessage(error),
          courseId,
          unitId,
          topicId,
        },
      );
      throw error;
    }
  }
}
