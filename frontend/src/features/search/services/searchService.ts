import { apiService } from '@/features/auth/services/apiClient';
import { SEARCH_CONFIG, SEARCH_ERROR_MESSAGES } from '../config/searchConfig';

export class SearchError extends Error {
  constructor(
    message: string,
    public code: string,
    public statusCode?: number,
    public retryable = false,
  ) {
    super(message);
    this.name = 'SearchError';
  }
}

export interface SearchResult {
  id: string;
  type: string;
  title: string;
  description?: string;
  relevance: number;
  fileType?: string;
  instructor?: { name: string };
  snippet?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface SearchResponse {
  results: SearchResult[];
  total: number;
  page: number;
  limit: number;
  expandedQuery?: string;
  synonymsMatched?: string[];
  facets?: Record<string, number>;
  metrics?: {
    queryTime: number;
    totalTime: number;
    resultCount: number;
  };
}

export interface SearchParams {
  query: string;
  type?: string;
  page?: number;
  limit?: number;
  courseContextId?: string;
  contextType?: string;
}

export interface SearchOptions {
  signal?: AbortSignal;
  skipValidation?: boolean;
}

function validateQuery(query: string): void {
  if (!query || query.trim().length === 0) {
    throw new SearchError(SEARCH_ERROR_MESSAGES.EMPTY_QUERY, 'EMPTY_QUERY', 400);
  }
  if (query.trim().length < SEARCH_CONFIG.MIN_QUERY_LENGTH) {
    throw new SearchError(SEARCH_ERROR_MESSAGES.MIN_LENGTH, 'MIN_LENGTH', 400);
  }
  if (query.length > SEARCH_CONFIG.MAX_QUERY_LENGTH) {
    throw new SearchError(SEARCH_ERROR_MESSAGES.MAX_LENGTH, 'MAX_LENGTH', 400);
  }
}

function isCanceled(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error.code === 'ERR_CANCELED' || error.code === 'ABORT_ERR'));
}

function getStatusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode;
  }
  if ('status' in error && typeof error.status === 'number') {
    return error.status;
  }
  return undefined;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  signal: AbortSignal,
  maxRetries = SEARCH_CONFIG.MAX_RETRIES,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    if (signal.aborted) {
      throw new SearchError('Search request canceled', 'ABORTED', undefined, false);
    }
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (isCanceled(error, signal)) throw error;

      const status = getStatusCode(error);
      if (status === 429) {
        throw new SearchError(
          SEARCH_ERROR_MESSAGES.RATE_LIMITED,
          'RATE_LIMITED',
          429,
          false,
        );
      }
      if (error instanceof SearchError && !error.retryable) throw error;
      if (status && status < 500) {
        throw new SearchError(
          error instanceof Error ? error.message : 'Search request failed',
          'REQUEST_FAILED',
          status,
          false,
        );
      }

      if (attempt < maxRetries - 1) {
        const delayMs =
          SEARCH_CONFIG.RETRY_DELAY_MS *
          SEARCH_CONFIG.RETRY_BACKOFF_MULTIPLIER ** attempt;
        await wait(delayMs);
      }
    }
  }
  throw lastError;
}

export async function searchEntities(
  params: SearchParams,
  options: SearchOptions = {},
): Promise<SearchResponse> {
  const {
    query,
    type = 'all',
    page = 1,
    limit = SEARCH_CONFIG.DEFAULT_PAGE_SIZE,
    courseContextId,
    contextType,
  } = params;

  if (!options.skipValidation) validateQuery(query);
  if (!Number.isInteger(page) || page < 1 || page > 1000) {
    throw new SearchError('Page must be between 1 and 1000', 'INVALID_PAGE', 400);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new SearchError('Page size must be between 1 and 100', 'INVALID_LIMIT', 400);
  }

  const controller = new AbortController();
  const abortParent = () => controller.abort();
  options.signal?.addEventListener('abort', abortParent, { once: true });
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SEARCH_CONFIG.REQUEST_TIMEOUT_MS);

  const request = async (): Promise<SearchResponse> => {
    try {
      const response = await apiService.post<SearchResponse>(
        '/search',
        {
          query,
          page,
          limit,
          ...(type !== 'all' ? { type } : {}),
          ...(courseContextId ? { courseContextId } : {}),
          ...(contextType ? { contextType } : {}),
        },
        { signal: controller.signal },
      );
      return response.data;
    } catch (error) {
      if (timedOut) {
        throw new SearchError(SEARCH_ERROR_MESSAGES.TIMEOUT, 'TIMEOUT', 408, true);
      }
      if (isCanceled(error, controller.signal)) throw error;

      const status = getStatusCode(error);
      if (status === 500 || status === 503) {
        throw new SearchError(
          SEARCH_ERROR_MESSAGES.SERVER_ERROR,
          'SERVER_ERROR',
          status,
          true,
        );
      }
      if (!status) {
        throw new SearchError(
          SEARCH_ERROR_MESSAGES.NETWORK_ERROR,
          'NETWORK_ERROR',
          0,
          true,
        );
      }
      throw error;
    }
  };

  try {
    return await retryWithBackoff(request, controller.signal);
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', abortParent);
  }
}

export async function quickSearch(
  query: string,
  type?: string,
  contextId?: string,
): Promise<SearchResult[]> {
  const response = await searchEntities(
    {
      query,
      type: type || 'all',
      page: 1,
      limit: SEARCH_CONFIG.HEADER_RESULTS_LIMIT,
      courseContextId: contextId,
    },
  );
  return response.results;
}

export async function getSearchSuggestions(query: string): Promise<string[]> {
  if (!query || query.trim().length < SEARCH_CONFIG.MIN_QUERY_LENGTH) return [];
  const results = await quickSearch(query);
  return Array.from(new Set(results.map((result) => result.title))).slice(0, 5);
}

export async function prefetchSearch(query: string, type?: string): Promise<void> {
  try {
    await searchEntities(
      {
        query,
        type: type || 'all',
        page: 1,
        limit: SEARCH_CONFIG.DEFAULT_PAGE_SIZE,
      },
      { skipValidation: true },
    );
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Search prefetch failed:', error);
    }
  }
}
