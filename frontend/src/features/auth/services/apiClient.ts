import axios, { AxiosInstance, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import { signOut, getSession } from 'next-auth/react';
import { ApiError, ApiResponse, RequestOptions } from '@/shared/types';
import { errorService } from '@/app/services/error.service';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { isOfflineQueueableRequest } from '@/lib/core/offline/offlineQueuePolicy';
import { OfflineQueuedError } from '@/lib/core/offline/offlineQueuedError';
import { clearApiGetCacheForUser, readApiGetCache, writeApiGetCache } from '@/lib/core/apiGetCache';
import { lockOfflineVault } from '@/lib/core/offline/offlineVault';

// Enhanced error classification
type ErrorType = 'network' | 'timeout' | 'auth' | 'validation' | 'server' | 'unknown';

interface EnhancedApiError extends ApiError {
  errorType: ErrorType;
  isRetryable: boolean;
  timestamp: string;
  url?: string;
  method?: string;
  rawResponse?: unknown;
}

interface CachedGetEntry {
  expiresAt: number;
  value?: unknown;
  request?: Promise<unknown>;
}

// Match TanStack Query's default freshness window so route-level reads that use
// this client get the same cross-page reuse as keyed React Query calls.
const GET_CACHE_TTL_MS = 5 * 60_000;
const GET_CACHE_MAX_ENTRIES = 200;
const NO_RESPONSE_CACHE_GET_PATH =
  /\/(?:auth|notifications?|chat|messages?|search|sessions?|quiz\/attempts?|quiz\/sessions?)(?:\/|\?|$)/i;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalize(entry)]),
  );
}

function canonicalizeUrl(url: string): string {
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex < 0) return withoutHash;

  const path = withoutHash.slice(0, queryIndex);
  const query = new URLSearchParams(withoutHash.slice(queryIndex + 1));
  const entries = Array.from(query.entries()).sort(([leftKey, leftValue], [rightKey, rightValue]) =>
    leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue),
  );
  return entries.length > 0 ? `${path}?${new URLSearchParams(entries)}` : path;
}

class ApiService {
  private static instance: ApiService;
  private api: AxiosInstance;
  private sessionTokenPromise: Promise<string | undefined> | null = null;
  private refreshTokenPromise: Promise<string | undefined> | null = null;
  private isSigningOut = false;
  private getCache = new Map<string, CachedGetEntry>();
  private getCacheUserId: string | null = null;

  private constructor() {
    this.api = axios.create({
      baseURL: '/api/backend',
      timeout: 30000,
      withCredentials: true,
    });
    this.setupInterceptors();
  }

  static getInstance(): ApiService {
    if (!ApiService.instance) {
      ApiService.instance = new ApiService();
    }
    return ApiService.instance;
  }

  private async clearOfflineCacheForCurrentUser(): Promise<void> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return;
    try {
      const { offlineService } = await import('@/lib/core/offline/offlineService');
      await offlineService.clearUserOfflineContent(userId);
    } catch (error) {
      console.error('[Auth] Could not clear offline study content during sign-out:', error);
    }
  }

  private getSessionAccessToken(): Promise<string | undefined> {
    if (!this.sessionTokenPromise) {
      this.sessionTokenPromise = getSession()
        .then(session => {
          const token = session?.user?.accessToken || undefined;
          if (token && session?.user) {
            useAuthStore.setState({
              user: session.user as unknown as ReturnType<typeof useAuthStore.getState>['user'],
              isAuthenticated: true,
            });
          }
          return token;
        })
        .finally(() => {
          this.sessionTokenPromise = null;
        });
    }

    return this.sessionTokenPromise;
  }

  /**
   * Classify error type for better handling and logging
   */
  private classifyError(error: unknown): ErrorType {
    if (axios.isAxiosError(error)) {
      if (!error.response) {
        // Network error
        if (error.code === 'ECONNABORTED' || error.message === 'timeout of 30000ms exceeded') {
          return 'timeout';
        }
        return 'network';
      }

      const status = error.response.status;
      if (status === 401 || status === 403) {
        return 'auth';
      }
      if (status === 400 || status === 422) {
        return 'validation';
      }
      if (status >= 500) {
        return 'server';
      }
      return 'unknown';
    }
    return 'unknown';
  }

  /**
   * Determine if an error is retryable
   */
  private isRetryable(errorType: ErrorType, status?: number): boolean {
    if (errorType === 'timeout' || errorType === 'network') {
      return true;
    }
    if (status === 408 || status === 425 || status === 429) {
      return true;
    }
    if (errorType === 'server' && status && status >= 500 && status < 600) {
      // Retry on server errors except 501 Not Implemented
      return status !== 501;
    }
    return false;
  }

  private setupInterceptors(): void {
    // Request interceptor - uses Zustand store for token (not getSession on every request)
    this.api.interceptors.request.use(
      async config => {
        try {
          // Get token from Zustand store (should be synced by AuthSynchronizer on mount)
          const user = useAuthStore.getState().user;
          let token = user?.accessToken;

          // Requests can start before AuthSynchronizer finishes its first
          // session fetch. Read the NextAuth session before sending an
          // authenticated request instead of issuing a tokenless request.
          if (!token && !config.url?.includes('/auth/')) {
            token = await this.getSessionAccessToken();
          }

          if (token) {
            // Ensure headers object exists
            config.headers.Authorization = `Bearer ${token}`;
            const isFormData = typeof FormData !== 'undefined' && config.data instanceof FormData;
            if (!isFormData) {
              config.headers['Content-Type'] = 'application/json';
            }
            // Add credentials
            config.withCredentials = true;
          } else {
            // Don't warn for public endpoints like /auth/login, /auth/register
            if (!config.url?.includes('/auth/')) {
              console.warn('[ApiClient] No access token found for request to:', config.url);
            }
          }
          return config;
        } catch (error) {
          console.error('[ApiClient] Request interceptor error:', error);
          return Promise.reject(error);
        }
      },
      error => {
        console.error('[ApiClient] Request interceptor error:', error);
        return Promise.reject(error);
      }
    );

    // Response interceptor
    this.api.interceptors.response.use(
      response => response,
      async error => {
        const originalRequest = error.config as AxiosRequestConfig & { _retry?: boolean };
        const errorType = this.classifyError(error);

        // --- OFFLINE SYNC INTEGRATION START ---
        // Identify if this is a mutation (POST, PUT, PATCH, DELETE) that failed due to network
        // Note: 503 is also often a temporary server issue worth queuing
        const isQueueableRequest = isOfflineQueueableRequest(
          originalRequest.method,
          originalRequest.url
        );
        const responseStatus = axios.isAxiosError(error) ? error.response?.status : undefined;
        const isNetworkOrServerTemp = this.isRetryable(errorType, responseStatus);

        if (isQueueableRequest && isNetworkOrServerTemp) {
          try {
            const { syncService } = await import('@/lib/core/offline/syncService');
            const method = originalRequest.method?.toUpperCase();
            if (method !== 'POST' && method !== 'PUT') {
              throw new Error(`Cannot queue unsupported offline method: ${method ?? 'unknown'}`);
            }
            console.warn(
              `[Offline] Queuing mutation: ${originalRequest.method} ${originalRequest.url}`
            );

            await syncService.addToOutbox(
              originalRequest.url || '',
              method,
              originalRequest.data
                ? typeof originalRequest.data === 'string'
                  ? JSON.parse(originalRequest.data)
                  : originalRequest.data
                : undefined,
              originalRequest.headers as Record<string, string>
            );

            // Reject so callers do not treat the mutation as committed. Use
            // isOfflineQueuedError() when the UI should show a queued toast.
            return Promise.reject(
              new OfflineQueuedError(undefined, {
                url: originalRequest.url,
                method,
              })
            );
          } catch (queueError) {
            if (queueError instanceof OfflineQueuedError) {
              return Promise.reject(queueError);
            }
            console.error('[Offline] Failed to queue request', queueError);
            // Fall through to normal error handling
          }
        }
        // --- OFFLINE SYNC INTEGRATION END ---

        // Handle token refresh for 401s except for auth endpoints
        if (
          errorType === 'auth' &&
          axios.isAxiosError(error) &&
          error.response?.status === 401 &&
          !originalRequest._retry &&
          !originalRequest.url?.includes('/auth/')
        ) {
          // Even if we didn't send a token (store might not be synced yet),
          // NextAuth might still have a valid session cookie.
          originalRequest._retry = true;

          try {
            // Ensure only one token refresh request is in flight
            if (!this.refreshTokenPromise) {
              // getSession triggers the NextAuth JWT callback, which refreshes
              // an expired backend token before returning the session.
              this.refreshTokenPromise = this.getSessionAccessToken();
            }

            const refreshedToken = await this.refreshTokenPromise;
            this.refreshTokenPromise = null;

            if (refreshedToken) {
              originalRequest.headers = originalRequest.headers || {};
              originalRequest.headers.Authorization = `Bearer ${refreshedToken}`;
              return this.api(originalRequest);
            }

            // If we get here, refresh genuinely failed (e.g. refresh token expired)
            if (!this.isSigningOut) {
              this.isSigningOut = true;
              console.error('[Token Refresh] Token refresh failed, signing out');

              // Clear store immediately to prevent other parallel requests from using the stale token
              await this.clearOfflineCacheForCurrentUser();
              lockOfflineVault();
              useAuthStore.getState().clearUser();

              // Use Promise.race to add timeout to signOut
              try {
                await Promise.race([
                  signOut({ redirect: false }),
                  new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('SignOut timeout')), 2000)
                  ),
                ]);
              } catch (signOutError) {
                console.warn('[Token Refresh] signOut timed out or failed:', signOutError);
              }

              // Add a small delay to allow session-token cookie to be fully cleared
              await new Promise(resolve => setTimeout(resolve, 500));
              this.isSigningOut = false;

              // Force a reload or redirect to ensure clean state
              console.warn('[Token Refresh] Redirecting to login page');
              window.location.href = '/login';
            }
          } catch (refreshError) {
            console.error('[Token Refresh] Token refresh error:', refreshError);
            this.refreshTokenPromise = null;

            if (!this.isSigningOut) {
              this.isSigningOut = true;
              await this.clearOfflineCacheForCurrentUser();
              lockOfflineVault();
              useAuthStore.getState().clearUser();

              // Use Promise.race to add timeout to signOut
              try {
                await Promise.race([
                  signOut({ redirect: false }),
                  new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('SignOut timeout')), 2000)
                  ),
                ]);
              } catch (signOutError) {
                console.warn(
                  '[Token Refresh] signOut timed out or failed during error handling:',
                  signOutError
                );
              }

              console.warn('[Token Refresh] Redirecting to login page from error handler');
              window.location.href = '/login';
            }
          }

          return Promise.reject(
            this.createEnhancedError(error, 'Session expired. Please log in again.', 'auth')
          );
        }

        // Transform error response
        const enhancedError = this.createEnhancedError(
          error,
          axios.isAxiosError(error) ? error.response?.data?.message : undefined,
          errorType
        );

        // Pass the enhanced error directly to the error service for centralized handling and logging
        errorService.handleApiError({
          ...enhancedError,
          endpoint: originalRequest?.url,
          method: originalRequest?.method?.toUpperCase(),
        });

        return Promise.reject(enhancedError);
      }
    );
  }

  /**
   * Create enhanced error object with full context
   */
  private createEnhancedError(
    error: unknown,
    message?: string,
    errorType?: ErrorType
  ): EnhancedApiError {
    const err = error as {
      response?: {
        status?: number;
        data?: {
          details?: Record<string, unknown>;
          validationErrors?: unknown;
          code?: string;
          message?: string;
        };
        statusText?: string;
      };
      code?: string;
      message?: string;
      config?: { url?: string; method?: string };
      status?: number;
    };

    const status = err.response?.status ?? err.status ?? 500;
    const classifiedErrorType = errorType || this.classifyError(error);
    const isRetryable = this.isRetryable(classifiedErrorType, status);

    const detailsFromResponse = err.response?.data?.details ?? {};
    const validationErrors = err.response?.data?.validationErrors;

    const errorDetails: Record<string, unknown> = {
      ...(detailsFromResponse as Record<string, unknown>),
      ...(validationErrors ? { validationErrors } : {}),
      ...(err.response?.statusText ? { statusText: err.response.statusText } : {}),
    };

    return {
      code: err.response?.data?.code ?? err.code ?? 'UNKNOWN_ERROR',
      message:
        message ?? err.response?.data?.message ?? err.message ?? 'An unexpected error occurred',
      details: Object.keys(errorDetails).length > 0 ? errorDetails : undefined,
      rawResponse: err.response?.data,
      status,
      errorType: classifiedErrorType,
      isRetryable,
      timestamp: new Date().toISOString(),
      url: err.config?.url,
      method: err.config?.method?.toUpperCase?.(),
    };
  }

  get<T = unknown>(
    url: string,
    options: RequestOptions & { responseType: 'arraybuffer' }
  ): Promise<T>;
  get<T = unknown>(url: string, options?: RequestOptions): Promise<ApiResponse<T>>;
  get<T = unknown>(url: string, options?: RequestOptions): Promise<ApiResponse<T> | T> {
    const cacheKey = this.getCacheKey(url, options);
    if (!cacheKey) return this.executeGet<T>(url, options);
    const responseCacheTtl = NO_RESPONSE_CACHE_GET_PATH.test(url) ? 0 : GET_CACHE_TTL_MS;

    const existing = this.getCache.get(cacheKey);
    if (existing && (existing.request || existing.expiresAt > Date.now())) {
      if (existing.request) return existing.request as Promise<ApiResponse<T> | T>;
      return Promise.resolve(existing.value as ApiResponse<T> | T);
    }
    if (existing) this.getCache.delete(cacheKey);

    const userId = useAuthStore.getState().user?.id;
    const currentEntry: { entry?: CachedGetEntry } = {};
    const request = this.executeGetWithCache<T>(
      url,
      options,
      responseCacheTtl > 0 ? cacheKey : undefined,
      responseCacheTtl > 0 ? userId : undefined,
      () => this.getCache.get(cacheKey) === currentEntry.entry,
    );
    const entry: CachedGetEntry = { expiresAt: Number.POSITIVE_INFINITY, request };
    currentEntry.entry = entry;
    this.getCache.set(cacheKey, entry);
    this.trimGetCache();
    void request.then(
      value => {
        if (this.getCache.get(cacheKey) !== entry) return;
        if (responseCacheTtl === 0) {
          this.getCache.delete(cacheKey);
          return;
        }
        entry.value = value;
        entry.request = undefined;
        entry.expiresAt = Date.now() + responseCacheTtl;
      },
      () => {
        if (this.getCache.get(cacheKey) === entry) this.getCache.delete(cacheKey);
      },
    );
    return request;
  }

  /** Clears memoized GET responses after mutations or external invalidation events. */
  clearGetCache(): void {
    this.getCache.clear();
    const userId = useAuthStore.getState().user?.id;
    if (userId) {
      void clearApiGetCacheForUser(userId).catch(error => {
        console.warn('[ApiClient] Could not clear persisted GET responses:', error);
      });
    }
  }

  private async executeGetWithCache<T>(
    url: string,
    options: RequestOptions | undefined,
    cacheKey: string | undefined,
    userId: string | undefined,
    isCurrentRequest: () => boolean,
  ): Promise<ApiResponse<T> | T> {
    try {
      const response = await this.executeGet<T>(url, options);
      if (
        cacheKey &&
        userId &&
        isCurrentRequest() &&
        useAuthStore.getState().user?.id === userId
      ) {
        try {
          await writeApiGetCache(cacheKey, userId, response, isCurrentRequest);
        } catch (error) {
          console.warn('[ApiClient] Could not persist GET response:', error);
        }
      }
      return response;
    } catch (error) {
      const errorType = (error as Partial<EnhancedApiError>).errorType;
      if (
        !cacheKey ||
        !userId ||
        !isCurrentRequest() ||
        useAuthStore.getState().user?.id !== userId ||
        (errorType !== 'network' && errorType !== 'timeout' && errorType !== 'server')
      ) {
        throw error;
      }

      try {
        const cached = await readApiGetCache(cacheKey, userId);
        if (
          cached.found &&
          isCurrentRequest() &&
          useAuthStore.getState().user?.id === userId
        ) {
          return cached.value as ApiResponse<T> | T;
        }
      } catch (cacheError) {
        console.warn('[ApiClient] Could not read persisted GET response:', cacheError);
      }
      throw error;
    }
  }

  private getCacheKey(url: string, options?: RequestOptions): string | undefined {
    const userId = useAuthStore.getState().user?.id ?? null;
    if (this.getCacheUserId !== userId) {
      this.getCache.clear();
      this.getCacheUserId = userId;
    }

    const headers = options?.headers ?? {};
    if (
      !userId ||
      options?.cache === false ||
      options?.signal ||
      (options?.responseType && options.responseType !== 'json') ||
      Object.keys(headers).some(name =>
        ['authorization', 'cache-control', 'pragma'].includes(name.toLowerCase()),
      )
    ) {
      return undefined;
    }

    try {
      const requestUri = this.api.getUri({
        url,
        params: canonicalize(options?.params),
      });
      const normalizedHeaders = Object.fromEntries(
        Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
      );
      return JSON.stringify([
        userId,
        canonicalizeUrl(requestUri),
        canonicalize(normalizedHeaders),
        options?.timeout,
        options?.withCredentials,
      ]);
    } catch {
      return undefined;
    }
  }

  private trimGetCache(): void {
    const now = Date.now();
    for (const [key, entry] of this.getCache) {
      if (entry.expiresAt <= now) this.getCache.delete(key);
    }
    while (this.getCache.size > GET_CACHE_MAX_ENTRIES) {
      const oldestKey = this.getCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.getCache.delete(oldestKey);
    }
  }

  private async executeGet<T>(url: string, options?: RequestOptions): Promise<ApiResponse<T> | T> {
    try {
      const config: AxiosRequestConfig = {
        headers: options?.headers,
        params: options?.params,
        timeout: options?.timeout,
        withCredentials: options?.withCredentials,
        responseType: options?.responseType,
        signal: options?.signal,
      };

      const response: AxiosResponse<ApiResponse<T> | T> = await this.api.get(url, config);
      return response.data;
    } catch (error) {
      if (error instanceof Error && 'isRetryable' in error) {
        // Already enhanced error, just rethrow
        throw error;
      }
      throw this.createEnhancedError(error);
    }
  }

  async post<T = unknown>(
    url: string,
    data?: unknown,
    options?: RequestOptions
  ): Promise<ApiResponse<T>> {
    try {
      const config: AxiosRequestConfig = {
        headers: options?.headers,
        params: options?.params,
        timeout: options?.timeout,
        withCredentials: options?.withCredentials,
        responseType: options?.responseType,
        signal: options?.signal,
        onUploadProgress: options?.onUploadProgress
          ? (progressEvent: import('axios').AxiosProgressEvent) => {
              // Normalize and forward to the provided handler. Use a loose cast because
              // handlers in callers may accept browser ProgressEvent or AxiosProgressEvent.
              (options.onUploadProgress as (ev: unknown) => void)(progressEvent as unknown);
            }
          : undefined,
      };

      const response: AxiosResponse<ApiResponse<T>> = await this.api.post(url, data, config);
      this.clearGetCache();
      return response.data;
    } catch (error) {
      if (error instanceof Error && 'isRetryable' in error) {
        throw error;
      }
      throw this.createEnhancedError(error);
    }
  }

  async put<T = unknown>(
    url: string,
    data?: unknown,
    options?: RequestOptions
  ): Promise<ApiResponse<T>> {
    try {
      const config: AxiosRequestConfig = {
        headers: options?.headers,
        params: options?.params,
        timeout: options?.timeout,
        withCredentials: options?.withCredentials,
        responseType: options?.responseType,
        signal: options?.signal,
      };

      const response: AxiosResponse<ApiResponse<T>> = await this.api.put(url, data, config);
      this.clearGetCache();
      return response.data;
    } catch (error) {
      if (error instanceof Error && 'isRetryable' in error) {
        throw error;
      }
      throw this.createEnhancedError(error);
    }
  }

  async patch<T = unknown>(
    url: string,
    data?: unknown,
    options?: RequestOptions
  ): Promise<ApiResponse<T>> {
    try {
      const config: AxiosRequestConfig = {
        headers: options?.headers,
        params: options?.params,
        timeout: options?.timeout,
        withCredentials: options?.withCredentials,
        responseType: options?.responseType,
        signal: options?.signal,
      };

      const response: AxiosResponse<ApiResponse<T>> = await this.api.patch(url, data, config);
      this.clearGetCache();
      return response.data;
    } catch (error) {
      if (error instanceof Error && 'isRetryable' in error) {
        throw error;
      }
      throw this.createEnhancedError(error);
    }
  }

  async delete<T = unknown>(url: string, options?: RequestOptions): Promise<ApiResponse<T>> {
    try {
      const config: AxiosRequestConfig = {
        headers: options?.headers,
        params: options?.params,
        timeout: options?.timeout,
        withCredentials: options?.withCredentials,
      };

      const response: AxiosResponse<ApiResponse<T>> = await this.api.delete(url, config);
      this.clearGetCache();
      return response.data;
    } catch (error) {
      if (error instanceof Error && 'isRetryable' in error) {
        throw error;
      }
      throw this.createEnhancedError(error);
    }
  }
}

const apiService = ApiService.getInstance();
export { apiService };
export default apiService;

// Backwards-compatible helper functions used across the codebase
export async function getData<T = unknown>(url: string, options?: RequestOptions) {
  return apiService.get<T>(url, options);
}

export async function postData<T = unknown>(url: string, data?: unknown, options?: RequestOptions) {
  return apiService.post<T>(url, data, options);
}

export async function putData<T = unknown>(url: string, data?: unknown, options?: RequestOptions) {
  return apiService.put<T>(url, data, options);
}

export async function patchData<T = unknown>(
  url: string,
  data?: unknown,
  options?: RequestOptions
) {
  return apiService.patch<T>(url, data, options);
}

export async function deleteData<T = unknown>(url: string, options?: RequestOptions) {
  return apiService.delete<T>(url, options);
}
