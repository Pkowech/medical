import { initDB, type PersistedApiGetCacheEntry } from './offline/db';
import {
  decryptOfflineValue,
  encryptOfflineValue,
  isOfflineVaultUnlocked,
} from './offline/offlineVault';

const API_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const API_CACHE_MAX_ENTRIES_PER_USER = 200;

export async function readApiGetCache(
  key: string,
  userId: string,
): Promise<{ found: true; value: unknown } | { found: false }> {
  if (typeof window === 'undefined') return { found: false };
  if (!isOfflineVaultUnlocked(userId)) return { found: false };

  const db = await initDB();
  const entry = await db.get('apiGetCache', key);
  if (
    !entry ||
    entry.userId !== userId ||
    Date.now() - entry.savedAt < 0 ||
    Date.now() - entry.savedAt > API_CACHE_MAX_AGE_MS
  ) {
    if (entry) await db.delete('apiGetCache', key);
    return { found: false };
  }

  try {
    const value = await decryptOfflineValue(userId, entry.value as {
      version: number;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
    });
    return { found: true, value };
  } catch {
    await db.delete('apiGetCache', key);
    return { found: false };
  }
}

export async function writeApiGetCache(
  key: string,
  userId: string,
  value: unknown,
  shouldWrite: () => boolean,
): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!isOfflineVaultUnlocked(userId)) return;

  const db = await initDB();
  if (!shouldWrite()) return;
  const encryptedValue = await encryptOfflineValue(userId, value);
  if (!shouldWrite() || !isOfflineVaultUnlocked(userId)) return;
  const transaction = db.transaction('apiGetCache', 'readwrite');
  const store = transaction.store;
  const entries = await store.index('by-user').getAll(userId);
  const now = Date.now();
  const retainedEntries: PersistedApiGetCacheEntry[] = [];

  for (const entry of entries) {
    if (now - entry.savedAt > API_CACHE_MAX_AGE_MS || now - entry.savedAt < 0) {
      await store.delete(entry.key);
    } else if (entry.key !== key) {
      retainedEntries.push(entry);
    }
  }

  retainedEntries.sort((left, right) => left.savedAt - right.savedAt);
  while (retainedEntries.length >= API_CACHE_MAX_ENTRIES_PER_USER) {
    const oldest = retainedEntries.shift();
    if (oldest) await store.delete(oldest.key);
  }

  if (!shouldWrite()) {
    await transaction.done;
    return;
  }

  const entry: PersistedApiGetCacheEntry = { key, userId, savedAt: now, value: encryptedValue };
  await store.put(entry);
  await transaction.done;
}

export async function clearApiGetCacheForUser(userId: string): Promise<void> {
  if (typeof window === 'undefined') return;

  const db = await initDB();
  const transaction = db.transaction('apiGetCache', 'readwrite');
  const keys = await transaction.store.index('by-user').getAllKeys(userId);
  await Promise.all(keys.map(key => transaction.store.delete(key)));
  await transaction.done;
}
