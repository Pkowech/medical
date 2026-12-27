from pathlib import Path
import re

from ts_runtime import run_typescript


FRONTEND_ROOT = Path(__file__).resolve().parents[1]


def read_frontend(path: str) -> str:
    return (FRONTEND_ROOT / path).read_text(encoding="utf-8")


def test_offline_content_revision_is_stable_and_tracks_updated_content():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  computeOfflineContentRevision,
  isOfflineContentStale,
} = require('./src/lib/core/offline/contentRevision.ts');

const materials = [
  { id: 'pdf-2', updatedAt: '2026-03-01T00:00:00.000Z' },
  { id: 'pdf-1', updatedAt: 1772323200000 },
];
const questions = [{ id: 'question-1', updatedAt: '2026-03-02T00:00:00.000Z' }];
const revision = computeOfflineContentRevision('topic-1', materials, questions);

assert.equal(
  computeOfflineContentRevision('topic-1', [...materials].reverse(), questions),
  revision,
);
assert.equal(isOfflineContentStale(revision, revision), false);
assert.equal(
  isOfflineContentStale(
    revision,
    computeOfflineContentRevision('topic-1', materials, [
      { id: 'question-1', updatedAt: '2026-03-03T00:00:00.000Z' },
    ]),
  ),
  true,
);
assert.equal(isOfflineContentStale(undefined, revision), true);
"""
    )


def test_persistent_storage_denial_is_recorded_and_later_grant_is_reflected():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const values = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  },
});
const storage = {
  persisted: async () => false,
  persist: async () => false,
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { storage },
});
const {
  inspectPersistentStorage,
  readPersistentStorageStatus,
  requestPersistentStorage,
} = require('./src/lib/core/offline/requestPersistentStorage.ts');

(async () => {
  const inspected = await inspectPersistentStorage();
  assert.equal(inspected.supported, true);
  assert.equal(inspected.persisted, false);
  assert.equal(await requestPersistentStorage(), false);
  assert.equal(readPersistentStorageStatus().supported, true);
  assert.equal(readPersistentStorageStatus().persisted, false);

  storage.persist = async () => true;
  assert.equal(await requestPersistentStorage(), true);
  assert.equal(readPersistentStorageStatus().persisted, true);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_offline_revision_and_storage_feedback_are_wired_into_topic_viewer():
    topic_viewer = read_frontend("src/features/courses/components/TopicViewer.tsx")
    storage_notice = read_frontend("src/lib/core/offline/StoragePersistenceNotice.tsx")

    assert re.search(
        r"quizResult\.status === 'fulfilled'\s*\?\s*quizResult\.value\.data\s*:\s*\[\]",
        topic_viewer,
    )
    assert "currentMaterialsComplete" in topic_viewer
    assert "<StoragePersistenceNotice />" in topic_viewer
    assert "offlineBundle?.stale" in topic_viewer
    assert "The browser did not grant persistent storage." in storage_notice


def test_production_service_worker_updates_show_a_user_prompt():
    service_worker = read_frontend("src/app/ServiceWorkerRegister.tsx")

    assert "process.env.NODE_ENV !== 'production'" in service_worker
    assert "setWaitingWorker(waiting)" in service_worker
    assert "NEXT_PUBLIC_ENABLE_APP_UPDATE_BANNER" not in service_worker
    assert "waitingWorker.postMessage({ type: 'SKIP_WAITING' })" in service_worker


def test_offline_passphrase_vault_is_wired_to_private_caches():
    vault = read_frontend("src/lib/core/offline/offlineVault.ts")
    unlock = read_frontend("src/core/app/components/offline/OfflineVaultUnlock.tsx")
    query_cache = read_frontend("src/lib/core/queryCachePersistence.ts")
    api_cache = read_frontend("src/lib/core/apiGetCache.ts")
    offline_fallback = read_frontend("public/offline.html")
    offline_page = read_frontend("src/app/(app)/offline/page.tsx")
    providers = read_frontend("src/app/providers.tsx")

    assert "PBKDF2_ITERATIONS = 310_000" in vault
    assert "AES-GCM" in vault
    assert "<OfflineVaultUnlock />" not in providers
    assert "<OfflineVaultUnlock />" in offline_page
    assert "setOpen(!entry || !isOfflineVaultUnlocked(userId))" not in unlock
    assert "Unlock offline storage" in unlock
    assert "encryptOfflineValue" in query_cache
    assert "decryptOfflineValue" in api_cache
    assert "unlockOfflineVault" in offline_fallback


def test_offline_vault_encrypts_data_and_requires_passphrase_after_lock():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
globalThis.crypto = webcrypto;
globalThis.window = { dispatchEvent() {} };
const records = new Map();
const dbPath = require.resolve('./src/lib/core/offline/db.ts');
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
  initDB: async () => ({
    get: async (_store, key) => records.get(key),
    getAll: async () => [],
    getAllFromIndex: async () => [],
    add: async (_store, value) => {
      if (records.has(value.userId)) throw new Error('duplicate key');
      records.set(value.userId, value);
    },
    transaction: () => ({
      objectStore: () => ({
        put: async () => {},
        delete: async () => {},
        index: () => ({ getAllKeys: async () => [] }),
      }),
      done: Promise.resolve(),
    }),
    delete: async () => {},
  }),
  },
};
const {
  createOfflineVault,
  decryptOfflineValue,
  encryptOfflineValue,
  lockOfflineVault,
  unlockOfflineVault,
} = require('./src/lib/core/offline/offlineVault.ts');

(async () => {
  const userId = 'user-1';
  const value = { private: 'profile', count: 4 };
  await assert.rejects(
    () => createOfflineVault(userId, 'too short'),
    /at least 12 characters/,
  );
  await createOfflineVault(userId, 'correct horse battery');
  const encrypted = await encryptOfflineValue(userId, value);
  assert.notDeepEqual(encrypted.ciphertext, Buffer.from(JSON.stringify(value)));
  lockOfflineVault(userId);
  await assert.rejects(() => decryptOfflineValue(userId, encrypted), /Unlock offline storage/);
  await assert.rejects(
    () => unlockOfflineVault(userId, 'incorrect passphrase'),
    /Incorrect offline passphrase/,
  );
  await unlockOfflineVault(userId, 'correct horse battery');
  assert.deepEqual(await decryptOfflineValue(userId, encrypted), value);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_passphrase_setup_migrates_legacy_offline_records():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
globalThis.crypto = webcrypto;
globalThis.window = { dispatchEvent() {} };
const stores = {
  offlineTopicMaterials: [{
    id: 'u:t:m', userId: 'u', topicId: 't', materialId: 'm',
    mimeType: 'application/pdf', size: 3, content: new Blob(['pdf']),
  }],
  offlineTopicQuizzes: [{ id: 'u:t', userId: 'u', topicId: 't', questions: [{ text: 'q' }] }],
  offlinePracticeAttempts: [{ id: 'a', userId: 'u', responses: [{ answer: 'private' }] }],
  offlineStudySessions: [{ id: 's', userId: 'u', notes: 'private note', updatedAt: 1 }],
  syncQueue: [{
    id: 'q', userId: 'u', body: { progress: 'private' }, headers: { Authorization: 'secret' },
  }],
  apiGetCache: [{ key: 'api', userId: 'u', value: { private: true } }],
};
const put = (store, value) => {
  const records = stores[store] || (stores[store] = []);
  const index = records.findIndex(item => item.id === value.id || item.key === value.key);
  if (index < 0) records.push(value);
  else records[index] = value;
};
const dbPath = require.resolve('./src/lib/core/offline/db.ts');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    initDB: async () => ({
      get: async (store, key) => (stores[store] || []).find(item => item.userId === key),
      getAll: async store => stores[store] || [],
      getAllFromIndex: async (store, index, userId) =>
        (stores[store] || []).filter(item => item.userId === userId),
      add: async (store, value) => put(store, value),
      delete: async (store, key) => {
        stores[store] = (stores[store] || []).filter(item => item.key !== key && item.id !== key);
      },
      transaction: () => ({
        objectStore: store => ({
          put: async value => put(store, value),
          delete: async key => {
            stores[store] = (stores[store] || []).filter(item => item.key !== key && item.id !== key);
          },
          index: () => ({ getAllKeys: async userId =>
            (stores[store] || []).filter(item => item.userId === userId).map(item => item.key),
          }),
        }),
        done: Promise.resolve(),
      }),
    }),
  },
};
const { createOfflineVault } = require('./src/lib/core/offline/offlineVault.ts');

(async () => {
  await createOfflineVault('u', 'correct horse battery');
  assert.equal(stores.offlineTopicMaterials[0].encryption.version, 1);
  assert.notEqual(stores.offlineTopicMaterials[0].content.type, 'application/pdf');
  assert.equal(stores.offlineTopicQuizzes[0].questions.length, 0);
  assert.ok(stores.offlineTopicQuizzes[0].encryptedQuestions);
  assert.equal(stores.offlinePracticeAttempts[0].responses.length, 0);
  assert.ok(stores.offlinePracticeAttempts[0].encryptedResponses);
  assert.equal(stores.offlineStudySessions[0].notes, '');
  assert.ok(stores.offlineStudySessions[0].encryptedPayload);
  assert.equal(stores.syncQueue[0].body, undefined);
  assert.ok(stores.syncQueue[0].encryptedBody);
  assert.deepEqual(stores.syncQueue[0].headers, {});
  assert.equal(stores.apiGetCache.length, 0);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
