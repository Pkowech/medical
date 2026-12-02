import { useCallback, useState, useRef, useEffect } from 'react';
import { SearchError, searchEntities } from '../services/searchService';
import { SEARCH_CONFIG } from '../config/searchConfig';
import { useAuthStore } from '@/features/auth/store/useAuthStore';

export interface SearchMetrics {
  queryTime: number;
  totalTime: number;
  resultCount: number;
  retryAttempts?: number;
}

export interface SearchErrorInfo {
  message: string;
  code: string;
  statusCode?: number;
  retryable: boolean;
  timestamp: number;
}

export interface SearchResult {
  id: string;
  type: string;
  title: string;
  description?: string;
  relevance: number;
  fileType: string;
  instructor?: { name: string };
  snippet?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface UseSearchReturn {
  results: SearchResult[];
  total: number;
  facets: Record<string, number>;
  expandedQuery?: string;
  synonymsMatched: string[];
  loading: boolean;
  error: SearchErrorInfo | null;
  search: (query: string, type?: string, page?: number, limit?: number, contextType?: string, contextId?: string) => Promise<void>;
  clearSearch: () => void;
  retry: () => Promise<void>;
  metrics: SearchMetrics | null;
}

export interface SearchParams {
  query: string;
  type?: string;
  page: number;
  limit: number;
  contextType?: string;
  contextId?: string;
}

/**
 * Industrial-grade search hook with metrics, error handling, and retry logic
 */
export function useSearch(): UseSearchReturn {
  // Results state
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<Record<string, number>>({});
  const [expandedQuery, setExpandedQuery] = useState<string | undefined>();
  const [synonymsMatched, setSynonymsMatched] = useState<string[]>([]);

  // Loading and error state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SearchErrorInfo | null>(null);

  // Metrics state
  const [metrics, setMetrics] = useState<SearchMetrics | null>(null);

  const userId = useAuthStore((state) => state.user?.id ?? null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const userIdRef = useRef(userId);
  const lastSearchParamsRef = useRef<SearchParams | null>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  /**
   * Perform search with full error handling and analytics
   */
  const search = useCallback(
    async (
      query: string,
      type: string = 'all',
      page = 1,
      limit: number = SEARCH_CONFIG.DEFAULT_PAGE_SIZE,
      contextType?: string,
      contextId?: string
    ) => {
      const requestId = ++requestIdRef.current;
      abortRef.current?.abort();
      abortRef.current = null;

      // Clear empty or too-short queries
      if (!query || query.trim().length < SEARCH_CONFIG.MIN_QUERY_LENGTH) {
        lastSearchParamsRef.current = null;
        setLoading(false);
        setResults([]);
        setTotal(0);
        setFacets({});
        setExpandedQuery(undefined);
        setSynonymsMatched([]);
        setError(null);
        setMetrics(null);
        return;
      }

      setLoading(true);
      setError(null);
      const startTime = performance.now();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      // Save search params for retry
      lastSearchParamsRef.current = { query, type, page, limit, contextType, contextId };

      try {
        const response = await searchEntities({
          query,
          type: type !== 'all' ? type : undefined,
          page,
          limit,
          courseContextId: contextId,
          contextType,
        }, { signal: ctrl.signal });

        if (ctrl.signal.aborted || requestId !== requestIdRef.current) return;

        // Process response
        setResults((response.results || []) as SearchResult[]);
        setTotal(response.total || 0);
        setFacets(response.facets || {});
        setExpandedQuery(response.expandedQuery);
        setSynonymsMatched(response.synonymsMatched || []);

        // Record metrics
        const totalTime = performance.now() - startTime;
        setMetrics({
          queryTime: response.metrics?.queryTime || totalTime,
          totalTime,
          resultCount: response.results?.length || 0,
        });

        // Track search analytics (non-blocking)
        trackSearchAnalytics({
          queryLength: query.length,
          type,
          resultCount: response.results?.length || 0,
          totalFound: response.total || 0,
          responseTime: totalTime,
        }).catch(err => {
          if (process.env.NODE_ENV === 'development') {
            console.warn('Analytics error:', err);
          }
        });
      } catch (err: unknown) {
        // Handle abort signal
        if (ctrl.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }

        // Process error
        let errorInfo: SearchErrorInfo;
        if (err instanceof SearchError) {
          errorInfo = {
            message: err.message,
            code: err.code,
            statusCode: err.statusCode,
            retryable: err.retryable,
            timestamp: Date.now(),
          };
        } else {
          errorInfo = {
            message: 'An unexpected error occurred during search',
            code: 'UNKNOWN',
            retryable: true,
            timestamp: Date.now(),
          };
        }

        setError(errorInfo);
        setResults([]);
        setTotal(0);
        setFacets({});
        console.error('Search error:', err);
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    []
  );

  /**
   * Retry last search
   */
  const retry = useCallback(async () => {
    if (!lastSearchParamsRef.current) {
      return;
    }
    const { query, type, page, limit, contextType, contextId } = lastSearchParamsRef.current;
    await search(query, type, page, limit, contextType, contextId);
  }, [search]);

  /**
   * Clear current search and errors
   */
  const clearSearch = useCallback(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setResults([]);
    setTotal(0);
    setFacets({});
    setExpandedQuery(undefined);
    setSynonymsMatched([]);
    setError(null);
    setMetrics(null);
    lastSearchParamsRef.current = null;
  }, []);

  useEffect(() => {
    if (userIdRef.current === userId) return;
    userIdRef.current = userId;
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    lastSearchParamsRef.current = null;
    setResults([]);
    setTotal(0);
    setFacets({});
    setExpandedQuery(undefined);
    setSynonymsMatched([]);
    setLoading(false);
    setError(null);
    setMetrics(null);
  }, [userId]);

  /**
   * Cleanup on unmount
   */
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  return {
    results,
    total,
    facets,
    expandedQuery,
    synonymsMatched,
    loading,
    error,
    search,
    clearSearch,
    retry,
    metrics,
  };
}

/**
 * Track search analytics (non-blocking)
 */
async function trackSearchAnalytics(data: {
  queryLength: number;
  type: string;
  resultCount: number;
  totalFound: number;
  responseTime: number;
}): Promise<void> {
  if (!SEARCH_CONFIG.FEATURES.ENABLE_SEARCH_ANALYTICS) {
    return;
  }

  try {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Search analytics:', {
        ...data,
        queryLength: data.queryLength,
      });
    }
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Failed to track search analytics:', error);
    }
  }
}
