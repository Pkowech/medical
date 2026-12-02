import { Injectable, BadRequestException, Logger, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { getErrorMessage } from '#common/utils/error.utils';
import { SearchQueryDto, SearchResponseDto, SearchResult } from '#common/dto/search.dto';
import { MedicalSynonymService } from './medical-synonym.service';
import { AiAnalyticsService } from '#modules/ai-analytics/services/ai-analytics.service';

interface SearchMetrics {
  totalTime: number;
  queryTime: number;
  databaseTime: number;
  resultCount: number;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);
  private readonly MIN_QUERY_LENGTH = 2;
  private readonly MAX_QUERY_LENGTH = 200;
  private readonly MAX_PAGE_SIZE = 100;
  private readonly DEFAULT_PAGE_SIZE = 10;
  private readonly SEARCH_TIMEOUT_MS = 5000;
  private readonly METRICS_ENABLE = true;

  constructor(
    private readonly prisma: PrismaService,
    private readonly synonymService: MedicalSynonymService,
    private readonly aiAnalytics: AiAnalyticsService,
  ) {}

  async search(searchQuery: SearchQueryDto, userId: string): Promise<SearchResponseDto & { metrics?: SearchMetrics }> {
    const startTime = performance.now();
    const {
      query,
      page = 1,
      limit = this.DEFAULT_PAGE_SIZE,
      type,
      contextType,
      courseContextId,
    } = searchQuery;

    this.validateSearchInput(
      query,
      page,
      limit,
      type,
      contextType,
      courseContextId,
      userId,
    );
    const sanitizedQuery = this.sanitizeQuery(query);

    const metrics: SearchMetrics = {
      totalTime: 0,
      queryTime: 0,
      databaseTime: 0,
      resultCount: 0,
    };

    try {
      // 1. Expand query with medical synonyms
      const { expandedQuery, matches: synonymsMatched } = await this.synonymService.expandQuery(sanitizedQuery);

      const dbStartTime = performance.now();

      // 2. Execute search against GlobalSearchIndex using FTS and Fuzzy matching
      const { results, total, facets } = await this.executeWithFts(
        expandedQuery,
        query,
        type === 'all' ? undefined : type,
        page,
        limit,
        contextType,
        courseContextId,
        userId,
      );

      metrics.databaseTime = performance.now() - dbStartTime;
      metrics.queryTime = metrics.databaseTime;
      metrics.resultCount = results.length;
      metrics.totalTime = performance.now() - startTime;

      this.validateSearchResponse(results, total);

      // 3. Track search analytics
      this.trackSearchAnalytics(searchQuery, results, total, metrics).catch(err => 
        this.logger.warn('Failed to track search analytics', err)
      );

      this.logger.debug(
        `Search completed: queryLength=${sanitizedQuery.length}, results=${results.length}/${total}, time=${metrics.totalTime.toFixed(2)}ms`,
      );

      return {
        results,
        total,
        page,
        limit,
        expandedQuery,
        synonymsMatched,
        facets,
        metrics: this.METRICS_ENABLE ? metrics : undefined,
      };
    } catch (error) {
      const msg = getErrorMessage(error);
      metrics.totalTime = performance.now() - startTime;

      this.logger.error('Search failed', {
        error: msg,
        type,
        page,
        limit,
        queryLength: sanitizedQuery.length,
        metrics,
      });

      if (error instanceof BadRequestException) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Search operation failed. Please try again or contact support.',
      );
    }
  }

  /**
   * Search against the GlobalSearchIndex table using Full-Text Search and Trigram similarity
   * Properly parameterizes all user inputs to prevent SQL injection.
   */
  private async executeWithFts(
    expandedQuery: string,
    originalQuery: string,
    type: string | undefined,
    page: number,
    limit: number,
    contextType: 'course' | 'unit' | 'topic' | undefined,
    courseContextId: string | undefined,
    userId: string,
  ): Promise<{ results: any[]; total: number; facets: Record<string, number> }> {
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe(
          `SET LOCAL statement_timeout = '${this.SEARCH_TIMEOUT_MS}ms'`,
        );
        return this.performSearch(
          expandedQuery,
          originalQuery,
          type,
          page,
          limit,
          contextType,
          courseContextId,
          userId,
          transaction,
        );
      },
      { maxWait: 1000, timeout: this.SEARCH_TIMEOUT_MS + 1000 },
    );
  }

  /**
   * Internal search implementation with proper parameter binding
   */
  private async performSearch(
    expandedQuery: string,
    originalQuery: string,
    type: string | undefined,
    page: number,
    limit: number,
    contextType: 'course' | 'unit' | 'topic' | undefined,
    courseContextId: string | undefined,
    userId: string,
    prisma: Prisma.TransactionClient,
  ): Promise<{ results: any[]; total: number; facets: Record<string, number> }> {
    const offset = (page - 1) * limit;

    // Build parameter array and filter clauses with proper placeholders
    const params: unknown[] = [expandedQuery, originalQuery];
    let typeFilterForResults = '';
    let contextFilterForResults = '';
    let contextFilterForFacets = '';

    // Parameterize type filter
    if (type) {
      params.push(type);
      const typeParamIdx = params.length;
      typeFilterForResults = `AND entity_type = $${typeParamIdx}`;
    }

    // Context columns come from a fixed allowlist; only the context value is bound.
    if (courseContextId) {
      params.push(courseContextId);
      const contextParamIdx = params.length;
      const contextColumn = {
        course: 'courseId',
        unit: 'unitId',
        topic: 'topicId',
      }[contextType ?? 'course'];
      contextFilterForResults = `AND metadata->>'${contextColumn}' = $${contextParamIdx}`;
      contextFilterForFacets = `AND metadata->>'${contextColumn}' = $3`;
    }
    if (!userId) {
      throw new BadRequestException('Authenticated user is required for search.');
    }
    params.push(userId);
    const userParamIdx = params.length;
    const visibilityFilter = `
      AND (
        (entity_type = 'course' AND EXISTS (
          SELECT 1 FROM courses c
          WHERE c.id = entity_id AND c.status = 'published'
        ))
        OR (entity_type = 'unit' AND EXISTS (
          SELECT 1 FROM units u
          JOIN courses c ON c.id = u.course_id
          WHERE u.id = entity_id AND u.is_published = TRUE
            AND c.status = 'published'
            AND (
              c.created_by_id = $${userParamIdx}
              OR EXISTS (SELECT 1 FROM course_instructors ci
                WHERE ci.course_id = c.id AND ci.user_id = $${userParamIdx})
              OR EXISTS (SELECT 1 FROM course_enrollments ce
                WHERE ce.course_id = c.id AND ce.user_id = $${userParamIdx}
                  AND ce.status IN ('active', 'completed'))
            )
        ))
        OR (entity_type = 'topic' AND EXISTS (
          SELECT 1 FROM topics t
          JOIN units u ON u.id = t.unit_id
          JOIN courses c ON c.id = u.course_id
          WHERE t.id = entity_id AND t.status = 'published'
            AND u.is_published = TRUE AND c.status = 'published'
            AND (
              c.created_by_id = $${userParamIdx}
              OR EXISTS (SELECT 1 FROM course_instructors ci
                WHERE ci.course_id = c.id AND ci.user_id = $${userParamIdx})
              OR EXISTS (SELECT 1 FROM course_enrollments ce
                WHERE ce.course_id = c.id AND ce.user_id = $${userParamIdx}
                  AND ce.status IN ('active', 'completed'))
            )
        ))
        OR (entity_type = 'material' AND EXISTS (
          SELECT 1 FROM materials m
          WHERE m.id = entity_id AND m.status = 'published'
            AND m.archived_at IS NULL AND m.withdrawn_at IS NULL
            AND (
              m.user_id = $${userParamIdx}
              OR EXISTS (SELECT 1 FROM material_shares ms
                WHERE ms.material_id = m.id AND ms.user_id = $${userParamIdx})
              OR (
                COALESCE(m.metadata->>'shareWithCourse', 'true') <> 'false'
                AND EXISTS (SELECT 1 FROM course_enrollments ce
                  JOIN courses c ON c.id = ce.course_id
                  WHERE ce.user_id = $${userParamIdx}
                    AND ce.status IN ('active', 'completed')
                    AND ce.course_id = COALESCE(m.course_id,
                      (SELECT u.course_id FROM units u WHERE u.id = m.unit_id),
                      (SELECT u.course_id FROM topics t
                        JOIN units u ON u.id = t.unit_id WHERE t.id = m.topic_id))
                    AND c.status = 'published')
              )
              OR EXISTS (SELECT 1 FROM courses c
                LEFT JOIN course_instructors ci
                  ON ci.course_id = c.id AND ci.user_id = $${userParamIdx}
                WHERE c.id = COALESCE(m.course_id,
                  (SELECT u.course_id FROM units u WHERE u.id = m.unit_id),
                  (SELECT u.course_id FROM topics t
                    JOIN units u ON u.id = t.unit_id WHERE t.id = m.topic_id))
                  AND c.status = 'published'
                  AND (c.created_by_id = $${userParamIdx} OR ci.id IS NOT NULL))
              OR (m.user_id IS NULL AND m.course_id IS NULL
                AND m.unit_id IS NULL AND m.topic_id IS NULL)
            )
            AND (
              m.folder_id IS NULL
              OR m.user_id = $${userParamIdx}
              OR EXISTS (SELECT 1 FROM material_shares ms
                WHERE ms.material_id = m.id AND ms.user_id = $${userParamIdx})
              OR EXISTS (SELECT 1 FROM material_folders mf
                WHERE mf.id = m.folder_id
                  AND (mf.owner_id = $${userParamIdx}
                    OR EXISTS (SELECT 1 FROM material_folder_shares mfs
                      WHERE mfs.folder_id = mf.id
                        AND mfs.user_id = $${userParamIdx})))
            )
            AND (m.course_id IS NULL OR EXISTS (SELECT 1 FROM courses c
              WHERE c.id = m.course_id AND c.status = 'published'))
            AND (m.unit_id IS NULL OR EXISTS (SELECT 1 FROM units u
              JOIN courses c ON c.id = u.course_id
              WHERE u.id = m.unit_id AND u.is_published = TRUE
                AND c.status = 'published'))
            AND (m.topic_id IS NULL OR EXISTS (SELECT 1 FROM topics t
              JOIN units u ON u.id = t.unit_id
              JOIN courses c ON c.id = u.course_id
              WHERE t.id = m.topic_id AND t.status = 'published'
                AND u.is_published = TRUE AND c.status = 'published'))
        ))
        OR (entity_type = 'quiz' AND EXISTS (
          SELECT 1 FROM quizzes q
          LEFT JOIN exam_papers ep ON ep.quiz_id = q.id
          WHERE q.id = entity_id AND q.is_published = TRUE
            AND (q.available_from IS NULL OR q.available_from <= NOW())
            AND (q.available_until IS NULL OR q.available_until >= NOW())
            AND (q.expires_at IS NULL OR q.expires_at >= NOW())
            AND (ep.id IS NULL OR (ep.status = 'published' AND ep.withdrawn_at IS NULL))
            AND (
              (q.unit_id IS NULL AND q.topic_id IS NULL
                AND q.topic_practice_for_id IS NULL)
              OR EXISTS (SELECT 1 FROM units u
                JOIN courses c ON c.id = u.course_id
                WHERE u.id = q.unit_id AND u.is_published = TRUE
                  AND c.status = 'published'
                  AND (c.created_by_id = $${userParamIdx}
                    OR EXISTS (SELECT 1 FROM course_instructors ci
                      WHERE ci.course_id = c.id AND ci.user_id = $${userParamIdx})
                    OR EXISTS (SELECT 1 FROM course_enrollments ce
                      WHERE ce.course_id = c.id AND ce.user_id = $${userParamIdx}
                        AND ce.status IN ('active', 'completed'))))
              OR EXISTS (SELECT 1 FROM topics t
                JOIN units u ON u.id = t.unit_id
                JOIN courses c ON c.id = u.course_id
                WHERE t.id IN (q.topic_id, q.topic_practice_for_id)
                  AND t.status = 'published' AND u.is_published = TRUE
                  AND c.status = 'published'
                  AND (c.created_by_id = $${userParamIdx}
                    OR EXISTS (SELECT 1 FROM course_instructors ci
                      WHERE ci.course_id = c.id AND ci.user_id = $${userParamIdx})
                    OR EXISTS (SELECT 1 FROM course_enrollments ce
                      WHERE ce.course_id = c.id AND ce.user_id = $${userParamIdx}
                        AND ce.status IN ('active', 'completed'))))
            )
        ))
      )`;

    // Use websearch_to_tsquery for robust handling of arbitrary user text (handles quotes, hyphens, etc.)
    // Fallback to to_tsquery if websearch_to_tsquery unavailable in this PostgreSQL version
    const tsqueryCall = `websearch_to_tsquery('english', $1)`;
    const routeContextFilter = `
      AND (entity_type <> 'unit' OR (
        metadata->>'courseId' IS NOT NULL
        AND metadata->>'unitId' = entity_id
      ))
      AND (entity_type <> 'topic' OR (
        metadata->>'courseId' IS NOT NULL
        AND metadata->>'unitId' IS NOT NULL
        AND metadata->>'topicId' = entity_id
      ))
      AND (entity_type <> 'quiz' OR EXISTS (
        SELECT 1 FROM quizzes q
        WHERE q.id = entity_id
          AND (
            (q.topic_id IS NULL AND q.topic_practice_for_id IS NULL)
            OR (
              metadata->>'courseId' IS NOT NULL
              AND metadata->>'unitId' IS NOT NULL
              AND metadata->>'topicId' IS NOT NULL
            )
          )
      ))`;

    // 1. Fetch results with ranking, snippets, and total count in one query (using window function)
    const resultsQuery = `
      SELECT 
        entity_id as id, 
        entity_type as type, 
        title, 
        description, 
        metadata,
        ts_rank_cd(fts, ${tsqueryCall}, 32)::float8 as fts_relevance,
        similarity(title, $2)::float8 as trgm_relevance,
        ts_headline('english', coalesce(content, description, ''), ${tsqueryCall}, 
          'StartSel=<mark>, StopSel=</mark>, MaxWords=35, MinWords=15, ShortWord=3, HighlightAll=FALSE') as snippet,
        COUNT(*) OVER()::int as total_count
      FROM "global_search_index"
      WHERE ((fts @@ ${tsqueryCall})
      OR (title % $2))
      AND entity_type IN ('course', 'unit', 'topic', 'material', 'quiz')
      ${typeFilterForResults} ${contextFilterForResults} ${visibilityFilter}
      ${routeContextFilter}
      ORDER BY (fts_relevance * 0.8 + trgm_relevance * 0.2) DESC, created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const results = await prisma.$queryRawUnsafe<any[]>(
      resultsQuery,
      ...params,
      limit,
      offset,
    );

    const total = results.length > 0 ? results[0].total_count : 0;

    // 2. Calculate Facets (Result counts per type)
    // Reuse base parameters but rebuild facets filter without typeFilter
    const facetsParams: unknown[] = [expandedQuery, originalQuery];
    if (courseContextId) {
      facetsParams.push(courseContextId);
    }
    facetsParams.push(userId);
    const facetsUserParamIdx = facetsParams.length;
    const facetsVisibilityFilter = visibilityFilter.replaceAll(
      `$${userParamIdx}`,
      `$${facetsUserParamIdx}`,
    );

    const facetsQuery = `
      SELECT entity_type as type, COUNT(*)::int as count
      FROM "global_search_index"
      WHERE ((fts @@ ${tsqueryCall})
      OR (title % $2))
      AND entity_type IN ('course', 'unit', 'topic', 'material', 'quiz')
      ${contextFilterForFacets} ${facetsVisibilityFilter}
      ${routeContextFilter}
      GROUP BY entity_type
    `;

    const facetsResult = await prisma.$queryRawUnsafe<Array<{ type: string; count: number }>>(
      facetsQuery,
      ...facetsParams,
    );

    const facets = facetsResult.reduce(
      (acc, curr) => ({ ...acc, [curr.type]: curr.count }),
      {},
    );

    return {
      results: results.map((r) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        description: r.description,
        snippet: r.snippet,
        metadata: r.metadata,
        relevance: Math.min(1, (r.fts_relevance || 0) + (r.trgm_relevance || 0)),
        fileType: this.getFileType(r.type),
      })),
      total,
      facets,
    };
  }

  private async trackSearchAnalytics(
    query: SearchQueryDto,
    results: SearchResult[],
    total: number,
    metrics: SearchMetrics,
  ): Promise<void> {
    // We'll track this as a custom event for the AI Analytics service
    // This allows us to correlate "Search -> Material View -> Quiz Success" later.
    await this.aiAnalytics.trackEvent(
      'SYSTEM_SEARCH', // Search might be by unauthenticated user, but let's assume we have a context
      'search.performed',
      {
        queryLength: query.query.length,
        resultCount: results.length,
        totalFound: total,
        metrics,
        topResultId: results[0]?.id,
        topResultType: results[0]?.type,
      },
      new Date().toISOString()
    );
  }

  private validateSearchInput(
    query: string,
    page: number,
    limit: number,
    type: string | undefined,
    contextType: 'course' | 'unit' | 'topic' | undefined,
    contextId: string | undefined,
    userId: string,
  ): void {
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new BadRequestException('Search query cannot be empty');
    }
    if (query.length < this.MIN_QUERY_LENGTH) {
      throw new BadRequestException(`Search query must be at least ${this.MIN_QUERY_LENGTH} characters`);
    }
    if (query.length > this.MAX_QUERY_LENGTH) {
      throw new BadRequestException(`Search query cannot exceed ${this.MAX_QUERY_LENGTH} characters`);
    }
    if (!Number.isInteger(page) || page < 1 || page > 1000) {
      throw new BadRequestException('Page must be an integer between 1 and 1000');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > this.MAX_PAGE_SIZE) {
      throw new BadRequestException(`Limit must be an integer between 1 and ${this.MAX_PAGE_SIZE}`);
    }
    if (type && !['all', 'course', 'material', 'unit', 'topic', 'quiz'].includes(type)) {
      throw new BadRequestException('Unsupported search type');
    }
    if (
      contextType !== undefined &&
      contextType !== 'course' &&
      contextType !== 'unit' &&
      contextType !== 'topic'
    ) {
      throw new BadRequestException('Unsupported search context');
    }
    if (contextType && !contextId) {
      throw new BadRequestException('A context ID is required for the selected context type');
    }
    if (contextId && contextId.length > 128) {
      throw new BadRequestException('Context ID cannot exceed 128 characters');
    }
    if (!userId) {
      throw new BadRequestException('Authenticated user is required for search.');
    }
  }

  private validateSearchResponse(results: any[], _total?: number): void {
    if (!Array.isArray(results)) {
      throw new InternalServerErrorException('Invalid search response format');
    }
  }

  private sanitizeQuery(query: string): string {
    return query.trim().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  private getFileType(entityType: string): string {
    const typeMap: Record<string, string> = {
      course: 'course',
      material: 'document',
      unit: 'module',
      topic: 'topic',
      quiz: 'assessment',
    };
    return typeMap[entityType] || 'unknown';
  }
}
