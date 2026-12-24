import { dehydrate, hydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query';
import { initDB, type PersistedQueryCacheEntry } from './offline/db';
import {
  decryptOfflineValue,
  encryptOfflineValue,
  isOfflineVaultUnlocked,
} from './offline/offlineVault';

const CACHE_VERSION = 2;
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_KEY_PREFIX = 'medtrack-query-cache:v2:';
const LEGACY_CACHE_KEY_PREFIX = 'medtrack-query-cache:v1:';

export function getPersistentQueryCacheKey(userId: string): string {
  return `${CACHE_KEY_PREFIX}${encodeURIComponent(userId)}`;
}

function isValidPersistedCache(
  value: unknown,
): value is PersistedQueryCacheEntry & {
  state: { version: number; iv: Uint8Array; ciphertext: ArrayBuffer };
} {
  if (!value || typeof value !== 'object') return false;

  const persisted = value as Partial<PersistedQueryCacheEntry>;
  const age = typeof persisted.savedAt === 'number' ? Date.now() - persisted.savedAt : -1;
  return (
    persisted.version === CACHE_VERSION &&
    typeof persisted.savedAt === 'number' &&
    age >= 0 &&
    age <= CACHE_MAX_AGE_MS &&
    !!persisted.state &&
    typeof persisted.state === 'object' &&
    'ciphertext' in persisted.state &&
    'iv' in persisted.state &&
    'version' in persisted.state
  );
}

export async function restorePersistentQueryCache(
  queryClient: QueryClient,
  cacheKey: string,
  signal?: AbortSignal,
): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    const userId = decodeURIComponent(cacheKey.slice(CACHE_KEY_PREFIX.length));
    if (!isOfflineVaultUnlocked(userId)) return;
    const db = await initDB();
    if (signal?.aborted) return;

    let persisted = await db.get('queryCache', cacheKey);
    if (signal?.aborted) return;

    if (!persisted) {
      const legacySerialized = window.localStorage.getItem(cacheKey);
      if (legacySerialized) {
        window.localStorage.removeItem(cacheKey);
      }
    }
    await db.delete(
      'queryCache',
      `${LEGACY_CACHE_KEY_PREFIX}${encodeURIComponent(userId)}`,
    );

    if (!persisted) return;
    if (!isValidPersistedCache(persisted)) {
      await db.delete('queryCache', cacheKey);
      return;
    }

    if (signal?.aborted) return;
    const now = Date.now();
    const decryptedState = await decryptOfflineValue<DehydratedState>(userId, persisted.state);
    if (!Array.isArray(decryptedState.queries)) {
      await db.delete('queryCache', cacheKey);
      return;
    }
    const queries = decryptedState.queries.filter(query => {
      const updatedAt = query.state.dataUpdatedAt;
      return updatedAt > 0 && now - updatedAt >= 0 && now - updatedAt <= CACHE_MAX_AGE_MS;
    });
    if (queries.length === 0) {
      await db.delete('queryCache', cacheKey);
      return;
    }
    hydrate(queryClient, {
      ...decryptedState,
      queries,
    });
  } catch (error) {
    console.warn('[QueryCache] Failed to restore cached queries:', error);
  }
}

export async function persistPersistentQueryCache(
  queryClient: QueryClient,
  cacheKey: string,
): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    const userId = decodeURIComponent(cacheKey.slice(CACHE_KEY_PREFIX.length));
    if (!isOfflineVaultUnlocked(userId)) return;
    const state = dehydrate(queryClient, {
      // Persist cached data for authenticated pages by default; queries can opt out.
      shouldDehydrateQuery: query => {
        const age = Date.now() - query.state.dataUpdatedAt;
        return (
          query.meta?.persist !== false &&
          query.state.data !== undefined &&
          age >= 0 &&
          age <= CACHE_MAX_AGE_MS
        );
      },
      shouldDehydrateMutation: () => false,
    });

    const db = await initDB();
    if (state.queries.length === 0) {
      await db.delete('queryCache', cacheKey);
      window.localStorage.removeItem(cacheKey);
      return;
    }

    const encryptedState = await encryptOfflineValue(userId, state);
    const persisted: PersistedQueryCacheEntry = {
      key: cacheKey,
      version: CACHE_VERSION,
      savedAt: Date.now(),
      state: encryptedState,
    };
    await db.put('queryCache', persisted);
    window.localStorage.removeItem(cacheKey);
  } catch (error) {
    console.warn('[QueryCache] Failed to persist cached queries:', error);
  }
}
