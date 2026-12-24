'use client';

import React, {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useState,
  ReactNode,
  useEffect,
} from 'react';
// AuthProvider removed — using Zustand `useAuthStore` as single source of truth
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useSession } from 'next-auth/react';
import SessionWrapper from '@/features/auth/components/SessionWrapper';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { apiService } from '@/features/auth/services/apiClient';
import { triggerNotificationsRefresh } from '@/features/community/notificationEvents';
import {
  getPersistentQueryCacheKey,
  persistPersistentQueryCache,
  restorePersistentQueryCache,
} from '@/lib/core/queryCachePersistence';
import { OfflineSessionManager } from '@/lib/core/offline/OfflineSessionManager';
import { HeaderProvider } from '@/core/providers/HeaderContext';
import { OfflineVaultUnlock } from '@/core/app/components/offline/OfflineVaultUnlock';
import { isOfflineVaultUnlocked } from '@/lib/core/offline/offlineVault';

// Theme context interface
interface ThemeContextType {
  theme: 'light' | 'dark' | 'system';
  colorScheme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

// Custom hook to access theme context
export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};

// Centralized theme provider supporting 'system' preference and sync
const SimpleThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  type Theme = 'light' | 'dark' | 'system';
  const STORAGE_KEY = 'medtrack-theme';

  const [theme, setThemeState] = useState<Theme>('system');
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>('light');
  const [themeInitialized, setThemeInitialized] = useState(false);

  // Initialize theme synchronously on first paint (useLayoutEffect)
  useLayoutEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const saved = raw === 'dark' || raw === 'light' ? (raw as Theme) : 'system';
      setThemeState(saved);
      // apply resolved scheme immediately
      const prefersDark =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolved = saved === 'system' ? (prefersDark ? 'dark' : 'light') : saved;
      setColorScheme(resolved);
      document.documentElement.classList.toggle('dark', resolved === 'dark');
    } catch {
      // If localStorage is unavailable, fall back to system
      const prefersDark =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolved = prefersDark ? 'dark' : 'light';
      setColorScheme(resolved);
      document.documentElement.classList.toggle('dark', resolved === 'dark');
    }
    setThemeInitialized(true);
  }, []);

  // Effect: react to theme state changes and persist
  useEffect(() => {
    if (!themeInitialized) return;

    try {
      // resolve color scheme
      let resolved: 'light' | 'dark';
      if (theme === 'system') {
        const prefersDark =
          window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        resolved = prefersDark ? 'dark' : 'light';
        setColorScheme(resolved);
        document.documentElement.classList.toggle('dark', resolved === 'dark');
        // don't persist 'system' as a concrete class, store as 'system'
        localStorage.setItem(STORAGE_KEY, 'system');
      } else {
        resolved = theme === 'dark' ? 'dark' : 'light';
        setColorScheme(resolved);
        document.documentElement.classList.toggle('dark', resolved === 'dark');
        localStorage.setItem(STORAGE_KEY, theme);
      }

      // Helpful debug line to confirm which theme was applied at runtime
      try {
        console.warn('[Theme] applied', { theme, resolved });
      } catch {}
    } catch {
      // ignore storage errors
    }
  }, [theme, themeInitialized]);

  // Listen for system preference changes when in 'system' mode
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      if (theme === 'system') {
        const resolved = e.matches ? 'dark' : 'light';
        setColorScheme(resolved);
        document.documentElement.classList.toggle('dark', resolved === 'dark');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  // Sync across tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      try {
        const raw = e.newValue;
        const newTheme = raw === 'dark' || raw === 'light' ? (raw as Theme) : 'system';
        setThemeState(newTheme);
      } catch {
        // ignore
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((nextTheme: Theme) => setThemeState(nextTheme), []);
  const toggleTheme = useCallback(() => {
    setThemeState(prev => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = React.useMemo(
    () => ({ theme, colorScheme, setTheme, toggleTheme }),
    [theme, colorScheme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

// Export canonical ThemeProvider alias for other imports
export const ThemeProvider = SimpleThemeProvider;

function PersistentQueryCache() {
  const client = useQueryClient();
  const { status } = useSession();
  const userId = useAuthStore(state => state.user?.id);
  const activeUserId = status === 'authenticated' ? userId : undefined;

  useEffect(() => {
    if (status === 'loading') return;

    client.clear();
    const cacheKey = activeUserId ? getPersistentQueryCacheKey(activeUserId) : undefined;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let restoreTimeout: ReturnType<typeof setTimeout> | undefined;
    let unlockRestoreController: AbortController | undefined;
    const restoreAbortController = new AbortController();

    const initialize = async () => {
      try {
        if (cacheKey) {
          await Promise.race([
            restorePersistentQueryCache(client, cacheKey, restoreAbortController.signal),
            new Promise<void>(resolve => {
              restoreTimeout = setTimeout(() => {
                console.warn('[QueryCache] Restore timed out; continuing without cached data.');
                restoreAbortController.abort();
                resolve();
              }, 3000);
            }),
          ]);
        }
      } catch (error) {
        console.warn('[QueryCache] Failed to hydrate persisted cache:', error);
      } finally {
        if (restoreTimeout) clearTimeout(restoreTimeout);
        if (!active) return;

        unsubscribe = client.getQueryCache().subscribe(event => {
          if (
            !cacheKey ||
            event.type !== 'updated' ||
            event.query.meta?.persist === false
          ) {
            return;
          }

          if (timeout) clearTimeout(timeout);
          timeout = setTimeout(() => {
            void persistPersistentQueryCache(client, cacheKey);
          }, 250);
        });

        const onVaultUnlocked = (event: Event) => {
          const detail = (event as CustomEvent<{ userId: string; unlocked: boolean }>).detail;
          if (detail.userId !== activeUserId || !detail.unlocked || !cacheKey) return;
          unlockRestoreController?.abort();
          unlockRestoreController = new AbortController();
          void restorePersistentQueryCache(client, cacheKey, unlockRestoreController.signal);
        };
        window.addEventListener('medtrack:offline-vault', onVaultUnlocked);
        if (activeUserId && isOfflineVaultUnlocked(activeUserId) && cacheKey) {
          unlockRestoreController = new AbortController();
          void restorePersistentQueryCache(client, cacheKey, unlockRestoreController.signal);
        }
        const cleanupUnlockListener = () =>
          window.removeEventListener('medtrack:offline-vault', onVaultUnlocked);
        const originalCleanup = unsubscribe;
        unsubscribe = () => {
          originalCleanup?.();
          cleanupUnlockListener();
        };
      }
    };
    void initialize();

    return () => {
      active = false;
      restoreAbortController.abort();
      unlockRestoreController?.abort();
      unsubscribe?.();
      if (timeout) clearTimeout(timeout);
      if (restoreTimeout) clearTimeout(restoreTimeout);
      if (cacheKey) void persistPersistentQueryCache(client, cacheKey);
    };
  }, [activeUserId, client, status, userId]);

  return null;
}

// Providers wrapper for theme and auth
export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,
            gcTime: 7 * 24 * 60 * 60 * 1000,
            retry: (failureCount: number, error: unknown) => {
              const status = (error as { status?: number })?.status;
              if (status === 404) return false;
              return failureCount < 3;
            },
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
            refetchOnMount: true,
          },
          mutations: {
            retry: 0,
          },
        },
      })
  );

  // Lightweight WebSocket client to listen for server-side events and trigger
  // a notifications refresh when the backend signals new notifications.
  // Configure NEXT_PUBLIC_WS_URL with the full ws:// or wss:// URL to enable it.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const envUrl = (process.env as { NEXT_PUBLIC_WS_URL?: string }).NEXT_PUBLIC_WS_URL;
    if (!envUrl) return;
    const wsUrl = envUrl;

    let ws: WebSocket | null = null;
    let reconnectDelay = 1000; // start with 1s
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let manuallyClosed = false;

    const scheduleReconnect = () => {
      if (manuallyClosed) return;
      reconnectTimer = setTimeout(() => {
        reconnectDelay = Math.min(reconnectDelay * 2, 30000); // cap at 30s
        connect();
      }, reconnectDelay);
    };

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        // Could not construct WebSocket (invalid URL etc.)
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        // reset backoff
        reconnectDelay = 1000;
      };

      ws.onmessage = ev => {
        try {
          const payload = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          const type = payload?.type ?? payload?.event;
          // Recognise a few common notification event types; call the trigger helper
          if (
            type === 'notifications:update' ||
            type === 'notifications:new' ||
            payload?.notifications
          ) {
            try {
              triggerNotificationsRefresh();
            } catch {
              // swallow errors from the trigger helper
            }
          }

          // Strategy A: Thin Invalidation Event pushed by backend
          // Never reloads the browser page. React Query updates only the specific mounted component
          // in the background without layout shifts or skeleton flashes.
          if (
            type === 'cache:invalidate' ||
            type === 'CACHE_INVALIDATE' ||
            type === 'progress:update' ||
            type === 'course:update'
          ) {
            let queryKey: unknown = payload?.queryKey;
            if (!queryKey) {
              if (type === 'progress:update' || payload?.scope === 'progress') {
                queryKey = ['userProgress'];
              } else if (type === 'course:update' || payload?.scope === 'course') {
                queryKey = payload?.id ? ['course', String(payload.id)] : ['courses'];
              }
            }

            if (queryKey) {
              apiService.clearGetCache();
              void client.invalidateQueries({
                queryKey: Array.isArray(queryKey) ? queryKey : [queryKey],
                refetchType: 'active',
              });
            }
          }
        } catch {
          // ignore non-JSON messages
        }
      };

      ws.onclose = () => {
        ws = null;
        if (!manuallyClosed) scheduleReconnect();
      };

      ws.onerror = () => {
        // Let onclose handle reconnect scheduling
        try {
          ws?.close();
        } catch {}
      };
    };

    connect();

    return () => {
      manuallyClosed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {}
    };
  }, []);

  return (
    <HeaderProvider>
      <SimpleThemeProvider>
        <QueryClientProvider client={client}>
          <SessionWrapper>
            <PersistentQueryCache />
            <OfflineSessionManager />
            <OfflineVaultUnlock />
            {children}
          </SessionWrapper>
          <ReactQueryDevtools initialIsOpen={false} />
        </QueryClientProvider>
      </SimpleThemeProvider>
    </HeaderProvider>
  );
}
