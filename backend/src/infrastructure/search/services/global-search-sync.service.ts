import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';

export type SearchEntityType = 'course' | 'unit' | 'topic' | 'material' | 'quiz' | 'user';

interface SearchEntityData {
  title: string;
  description?: string | null;
  content?: string | null;
  tags?: string[];
  metadata?: Record<string, string | number | boolean>;
  updatedAt: Date;
}

const SEARCHABLE_TYPES: Exclude<SearchEntityType, 'user'>[] = [
  'course',
  'unit',
  'topic',
  'material',
  'quiz',
];

const MAX_SYNC_ATTEMPTS = 3;
const MAX_INDEXED_CONTENT_LENGTH = 20_000;

@Injectable()
export class GlobalSearchSyncService implements OnModuleInit {
  private readonly logger = new Logger(GlobalSearchSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.syncAllWithRetry();
  }

  async syncEntity(type: SearchEntityType, id: string): Promise<void> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
      try {
        await this.syncEntityOnce(type, id);
        return;
      } catch (error) {
        lastError = error;
        this.logger.warn(
          `Search sync failed for ${type} ${id} (attempt ${attempt}/${MAX_SYNC_ATTEMPTS}): ${this.getErrorMessage(error)}`,
        );
        if (attempt < MAX_SYNC_ATTEMPTS) {
          await this.delay(250 * 2 ** (attempt - 1));
        }
      }
    }

    throw lastError;
  }

  async syncAll(): Promise<void> {
    const startedAt = Date.now();
    const failures: string[] = [];
    this.logger.log('Reconciling the global search index');

    await this.prisma.globalSearchIndex.deleteMany({
      where: { entityType: 'user' },
    });

    for (const type of SEARCHABLE_TYPES) {
      let ids: string[];
      try {
        ids = await this.getAllIds(type);
      } catch (error) {
        failures.push(`${type}: ${this.getErrorMessage(error)}`);
        this.logger.error(`Could not load ${type} IDs for search reconciliation`, error);
        continue;
      }

      let failedEntityCount = 0;
      for (const id of ids) {
        try {
          await this.syncEntity(type, id);
        } catch {
          failedEntityCount += 1;
        }
      }

      if (failedEntityCount > 0) {
        failures.push(`${type}: ${failedEntityCount} entity sync(s) failed`);
        this.logger.error(
          `Skipped stale ${type} cleanup because ${failedEntityCount} sync(s) failed`,
        );
        continue;
      }

      try {
        await this.removeDeletedEntities(type, ids);
      } catch (error) {
        failures.push(`${type} reconciliation: ${this.getErrorMessage(error)}`);
        this.logger.error(`Could not reconcile deleted ${type} search entries`, error);
      }
    }

    if (failures.length > 0) {
      throw new Error(`Search index reconciliation incomplete: ${failures.join('; ')}`);
    }
    this.logger.log(`Search index reconciliation completed in ${Date.now() - startedAt}ms`);
  }

  private async syncAllWithRetry(): Promise<void> {
    for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
      try {
        await this.syncAll();
        return;
      } catch (error) {
        this.logger.error(
          `Search index reconciliation failed (attempt ${attempt}/${MAX_SYNC_ATTEMPTS}): ${this.getErrorMessage(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
        if (attempt < MAX_SYNC_ATTEMPTS) {
          await this.delay(5_000 * attempt);
        }
      }
    }
  }

  private async syncEntityOnce(type: SearchEntityType, id: string): Promise<void> {
    const data = await this.fetchEntityData(type, id);
    if (!data) {
      await this.prisma.globalSearchIndex.deleteMany({
        where: { id: `${type}_${id}` },
      });
      return;
    }

    const sourceUpdatedAt = data.updatedAt.toISOString();
    const existing = await this.prisma.globalSearchIndex.findUnique({
      where: { id: `${type}_${id}` },
      select: { metadata: true },
    });
    const indexedMetadata = existing?.metadata as
      | Record<string, unknown>
      | null
      | undefined;
    if (indexedMetadata?.sourceUpdatedAt === sourceUpdatedAt) return;

    const metadata = {
      ...data.metadata,
      sourceUpdatedAt,
    };
    await this.prisma.globalSearchIndex.upsert({
      where: { id: `${type}_${id}` },
      create: {
        id: `${type}_${id}`,
        entityId: id,
        entityType: type,
        title: data.title,
        description: data.description,
        content: data.content,
        tags: data.tags ?? [],
        metadata,
      },
      update: {
        title: data.title,
        description: data.description,
        content: data.content,
        tags: data.tags ?? [],
        metadata,
        updatedAt: new Date(),
      },
    });
    await this.updateGlobalFtsVector(`${type}_${id}`);
  }

  private async fetchEntityData(
    type: SearchEntityType,
    id: string,
  ): Promise<SearchEntityData | null> {
    switch (type) {
      case 'course': {
        const course = await this.prisma.course.findUnique({
          where: { id },
          select: {
            id: true,
            name: true,
            title: true,
            description: true,
            tags: true,
            status: true,
            updatedAt: true,
          },
        });
        if (!course || course.status !== 'published') return null;
        return {
          title: course.title || course.name,
          description: course.description,
          tags: course.tags,
          metadata: { courseId: course.id },
          updatedAt: course.updatedAt,
        };
      }
      case 'unit': {
        const unit = await this.prisma.unit.findUnique({
          where: { id },
          select: {
            id: true,
            name: true,
            title: true,
            description: true,
            content: true,
            courseId: true,
            isPublished: true,
            updatedAt: true,
            course: { select: { status: true } },
          },
        });
        if (!unit || !unit.isPublished || unit.course.status !== 'published') return null;
        return {
          title: unit.title || unit.name,
          description: unit.description,
          content: this.limitContent(unit.content),
          metadata: { courseId: unit.courseId, unitId: unit.id },
          updatedAt: unit.updatedAt,
        };
      }
      case 'topic': {
        const topic = await this.prisma.topic.findUnique({
          where: { id },
          select: {
            id: true,
            name: true,
            description: true,
            status: true,
            updatedAt: true,
            unit: {
              select: {
                id: true,
                courseId: true,
                isPublished: true,
                course: { select: { status: true } },
              },
            },
          },
        });
        if (
          !topic ||
          topic.status !== 'published' ||
          !topic.unit.isPublished ||
          topic.unit.course.status !== 'published'
        ) {
          return null;
        }
        return {
          title: topic.name,
          description: topic.description,
          metadata: {
            courseId: topic.unit.courseId,
            unitId: topic.unit.id,
            topicId: topic.id,
          },
          updatedAt: topic.updatedAt,
        };
      }
      case 'material': {
        const material = await this.prisma.material.findUnique({
          where: { id },
          select: {
            id: true,
            title: true,
            description: true,
            content: true,
            tags: true,
            status: true,
            archivedAt: true,
            withdrawnAt: true,
            courseId: true,
            unitId: true,
            topicId: true,
            updatedAt: true,
            unit: {
              select: {
                id: true,
                courseId: true,
                isPublished: true,
                course: { select: { status: true } },
              },
            },
            topic: {
              select: {
                id: true,
                status: true,
                unit: {
                  select: {
                    id: true,
                    courseId: true,
                    isPublished: true,
                    course: { select: { status: true } },
                  },
                },
              },
            },
            course: { select: { status: true } },
          },
        });
        if (
          !material ||
          material.status !== 'published' ||
          material.archivedAt ||
          material.withdrawnAt
        ) {
          return null;
        }
        if (
          (material.course && material.course.status !== 'published') ||
          (material.unit &&
            (!material.unit.isPublished ||
              material.unit.course.status !== 'published')) ||
          (material.topic &&
            (material.topic.status !== 'published' ||
              !material.topic.unit.isPublished ||
              material.topic.unit.course.status !== 'published'))
        ) {
          return null;
        }
        const courseId =
          material.courseId ?? material.unit?.courseId ?? material.topic?.unit.courseId;
        const unitId = material.unitId ?? material.unit?.id ?? material.topic?.unit.id;
        const topicId = material.topicId ?? material.topic?.id;
        return {
          title: material.title,
          description: material.description,
          content: this.limitContent(material.content),
          tags: material.tags,
          metadata: {
            ...(courseId ? { courseId } : {}),
            ...(unitId ? { unitId } : {}),
            ...(topicId ? { topicId } : {}),
          },
          updatedAt: material.updatedAt,
        };
      }
      case 'quiz': {
        const quiz = await this.prisma.quiz.findUnique({
          where: { id },
          select: {
            id: true,
            title: true,
            description: true,
            isPublished: true,
            availableFrom: true,
            availableUntil: true,
            expiresAt: true,
            updatedAt: true,
            unit: {
              select: {
                id: true,
                courseId: true,
                isPublished: true,
                course: { select: { status: true } },
              },
            },
            topic: {
              select: {
                id: true,
                unit: {
                  select: {
                    id: true,
                    courseId: true,
                    isPublished: true,
                    course: { select: { status: true } },
                  },
                },
              },
            },
            topicPracticeFor: {
              select: {
                id: true,
                unit: {
                  select: {
                    id: true,
                    courseId: true,
                    isPublished: true,
                    course: { select: { status: true } },
                  },
                },
              },
            },
            examPaper: {
              select: {
                id: true,
                examYear: true,
                status: true,
                withdrawnAt: true,
                updatedAt: true,
              },
            },
          },
        });
        const now = new Date();
        if (
          !quiz ||
          !quiz.isPublished ||
          (quiz.availableFrom && quiz.availableFrom > now) ||
          (quiz.availableUntil && quiz.availableUntil < now) ||
          (quiz.expiresAt && quiz.expiresAt < now) ||
          (quiz.examPaper &&
            (quiz.examPaper.status !== 'published' || quiz.examPaper.withdrawnAt))
        ) {
          return null;
        }
        const topic = quiz.topicPracticeFor ?? quiz.topic;
        const unit = quiz.unit ?? topic?.unit;
        if (
          (unit && (!unit.isPublished || unit.course.status !== 'published')) ||
          (topic &&
            (!topic.unit.isPublished || topic.unit.course.status !== 'published'))
        ) {
          return null;
        }
        return {
          title: quiz.title,
          description: quiz.description,
          metadata: {
            ...(unit ? { courseId: unit.courseId, unitId: unit.id } : {}),
            ...(topic ? { topicId: topic.id } : {}),
            ...(quiz.examPaper
              ? { examPaperId: quiz.examPaper.id, examYear: quiz.examPaper.examYear }
              : {}),
          },
          updatedAt:
            quiz.examPaper && quiz.examPaper.updatedAt > quiz.updatedAt
              ? quiz.examPaper.updatedAt
              : quiz.updatedAt,
        };
      }
      case 'user':
        return null;
    }
  }

  private async getAllIds(type: Exclude<SearchEntityType, 'user'>): Promise<string[]> {
    const records = await (() => {
      switch (type) {
        case 'course':
          return this.prisma.course.findMany({ select: { id: true } });
        case 'unit':
          return this.prisma.unit.findMany({ select: { id: true } });
        case 'topic':
          return this.prisma.topic.findMany({ select: { id: true } });
        case 'material':
          return this.prisma.material.findMany({ select: { id: true } });
        case 'quiz':
          return this.prisma.quiz.findMany({ select: { id: true } });
      }
    })();
    return records.map((record: { id: string }) => record.id);
  }

  private async removeDeletedEntities(
    type: Exclude<SearchEntityType, 'user'>,
    sourceIds: string[],
  ): Promise<void> {
    const indexed = await this.prisma.globalSearchIndex.findMany({
      where: { entityType: type },
      select: { id: true, entityId: true },
    });
    const sourceIdSet = new Set(sourceIds);
    const staleIds = indexed
      .filter((entry: { entityId: string }) => !sourceIdSet.has(entry.entityId))
      .map((entry: { id: string }) => entry.id);
    if (staleIds.length > 0) {
      await this.prisma.globalSearchIndex.deleteMany({
        where: { id: { in: staleIds } },
      });
    }
  }

  private limitContent(content?: string | null): string | undefined {
    return content?.slice(0, MAX_INDEXED_CONTENT_LENGTH) || undefined;
  }

  private async updateGlobalFtsVector(id: string): Promise<void> {
    await this.prisma.$executeRawUnsafe(
      `UPDATE "global_search_index"
       SET fts = setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                 setweight(to_tsvector('english', coalesce(array_to_string(tags, ' '), '')), 'A') ||
                 setweight(to_tsvector('english', coalesce(description, '')), 'B') ||
                 setweight(to_tsvector('english', coalesce(content, '')), 'C')
       WHERE id = $1`,
      id,
    );
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
