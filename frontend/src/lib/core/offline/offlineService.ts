import {
  initDB,
  LocalFileMetadata,
  OfflinePracticeAttempt,
  OfflineFileAccess,
  OfflineDirectoryHandle,
  OfflineStudySession,
  OfflineQuizQuestion,
  OfflineTopicBundle,
  OfflineTopicMaterial,
  OfflineTopicQuiz,
} from './db';
import { syncService } from './syncService';
import {
  decryptOfflineBytes,
  decryptOfflineValue,
  encryptOfflineBytes,
  encryptOfflineValue,
  getOfflineVaultEntry,
  isOfflineVaultUnlocked,
} from './offlineVault';

const OFFLINE_USER_KEY = 'medtrack-offline-user';
const OFFLINE_CONTENT_TTL = 30 * 24 * 60 * 60 * 1000;

class OfflineService {
  private db: Awaited<ReturnType<typeof initDB>> | null = null;

  async initialize() {
    if (!this.db) {
      this.db = await initDB();
    }
    return this.db;
  }

  private async requireUnlockedOfflineCache(userId: string): Promise<void> {
    const vault = await getOfflineVaultEntry(userId);
    if (!vault || !isOfflineVaultUnlocked(userId)) {
      throw new Error('Unlock offline storage before reading or saving cached private data.');
    }
  }

  async saveLocalFileMetadata(metadata: LocalFileMetadata): Promise<void> {
    const userId = this.getActiveOfflineUserId();
    if (!userId) throw new Error('Sign in before saving local file metadata.');
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const encryptedPayload = await encryptOfflineValue(userId, metadata);
    const tx = db.transaction('localFileMetadata', 'readwrite');
    await tx.store.put({
      id: metadata.id,
      ownerUserId: userId,
      filename: '',
      mimetype: '',
      size: 0,
      hash: metadata.hash,
      encryptedPayload,
    });
    await tx.done;
  }

  async getLocalFileMetadata(hash: string): Promise<LocalFileMetadata | undefined> {
    const userId = this.getActiveOfflineUserId();
    if (!userId) return undefined;
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const metadata = await db.get('localFileMetadata', hash);
    if (!metadata || metadata.ownerUserId !== userId) return undefined;
    if (metadata.encryptedPayload) {
      return decryptOfflineValue(userId, metadata.encryptedPayload);
    }
    return undefined;
  }

  async saveOfflineStudySession(session: OfflineStudySession): Promise<void> {
    await this.requireUnlockedOfflineCache(session.userId);
    const db = await this.initialize();
    await db.put('offlineStudySessions', {
      ...session,
      topicTitle: '',
      elapsedSeconds: 0,
      lastActivitySeconds: 0,
      activities: [],
      notes: '',
      encryptedPayload: await encryptOfflineValue(session.userId, session),
    });
  }

  async getOfflineStudySession(userId: string): Promise<OfflineStudySession | undefined> {
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const sessions = await db.getAllFromIndex('offlineStudySessions', 'by-user', userId);
    const latest = sessions.sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (!latest) return undefined;
    return latest.encryptedPayload
      ? decryptOfflineValue(userId, latest.encryptedPayload)
      : latest;
  }

  async removeOfflineStudySession(sessionId: string): Promise<void> {
    const db = await this.initialize();
    await db.delete('offlineStudySessions', sessionId);
  }

  async cacheTopicBundle(input: {
    userId: string;
    courseId: string;
    courseTitle?: string;
    unitId: string;
    unitTitle?: string;
    topicId: string;
    title: string;
    description?: string;
    cacheMode?: 'download' | 'session';
    sessionId?: string;
    isComplete?: boolean;
    preserveCachedQuiz?: boolean;
    materials: Array<{
      materialId: string;
      title: string;
      description?: string;
      content: Blob;
    }>;
    questions: OfflineQuizQuestion[];
    contentRevision?: string;
  }): Promise<OfflineTopicBundle> {
    await this.requireUnlockedOfflineCache(input.userId);
    const db = await this.initialize();
    const bundleId = this.topicBundleId(input.userId, input.topicId);
    const existing = await db.get('offlineTopics', bundleId);
    const now = Date.now();
    const newMaterials: OfflineTopicMaterial[] = await Promise.all(
      input.materials.map(async material => {
        const encrypted = await encryptOfflineBytes(
          input.userId,
          await material.content.arrayBuffer(),
        );
        return {
          id: this.materialId(input.userId, input.topicId, material.materialId),
          userId: input.userId,
          topicId: input.topicId,
          materialId: material.materialId,
          title: material.title,
          description: material.description,
          mimeType: 'application/pdf' as const,
          size: material.content.size,
          content: new Blob([encrypted.ciphertext], { type: 'application/octet-stream' }),
          encryption: { version: encrypted.version, iv: encrypted.iv },
          cachedAt: now,
        };
      }),
    );
    const materialRecords = new Map(newMaterials.map(material => [material.materialId, material]));
    for (const [materialId, material] of materialRecords) {
      const previous = await db.get(
        'offlineTopicMaterials',
        this.materialId(input.userId, input.topicId, materialId),
      );
      if (previous) {
        materialRecords.set(materialId, {
          ...material,
          lastOpenedAt: previous.lastOpenedAt,
          openCount: previous.openCount,
        });
      }
    }
    if (input.cacheMode === 'session' && existing?.cacheMode === 'session') {
      for (const materialId of existing.materialIds) {
        if (materialRecords.has(materialId)) continue;
        const cached = await db.get(
          'offlineTopicMaterials',
          this.materialId(input.userId, input.topicId, materialId),
        );
        if (cached) materialRecords.set(materialId, cached);
      }
    }
    const cachedQuiz =
      input.cacheMode === 'session' &&
      existing?.cacheMode === 'session' &&
      input.preserveCachedQuiz
        ? await db.get('offlineTopicQuizzes', bundleId)
        : undefined;
    const cachedQuestions = cachedQuiz
      ? cachedQuiz.encryptedQuestions
        ? await decryptOfflineValue(input.userId, cachedQuiz.encryptedQuestions)
        : cachedQuiz.questions
      : [];
    const questions = input.questions.length ? input.questions : cachedQuestions;
    const complete = input.isComplete ?? input.cacheMode !== 'session';
    const bundle: OfflineTopicBundle = {
      id: bundleId,
      userId: input.userId,
      courseId: input.courseId,
      courseTitle: input.courseTitle ?? existing?.courseTitle,
      unitId: input.unitId,
      unitTitle: input.unitTitle ?? existing?.unitTitle,
      topicId: input.topicId,
      title: input.title,
      description: input.description,
      cacheMode: input.cacheMode ?? 'download',
      sessionId: input.cacheMode === 'session' ? input.sessionId : undefined,
      isComplete: complete,
      materialIds: [...materialRecords.keys()],
      downloadedAt: now,
      expiresAt: now + (input.cacheMode === 'session' ? 24 * 60 * 60 * 1000 : OFFLINE_CONTENT_TTL),
      totalBytes:
        [...materialRecords.values()].reduce((total, material) => total + material.size, 0) +
        new Blob([JSON.stringify(questions)]).size,
      contentRevision: input.contentRevision,
      stale: false,
      lastOpenedAt: existing?.lastOpenedAt,
      openedMaterialIds: existing?.openedMaterialIds,
    };
    const encryptedQuestions = await encryptOfflineValue(input.userId, questions);
    const tx = db.transaction(
      ['offlineTopics', 'offlineTopicMaterials', 'offlineTopicQuizzes'],
      'readwrite',
    );
    const materialStore = tx.objectStore('offlineTopicMaterials');
    const nextMaterialIds = new Set(bundle.materialIds);
    for (const materialId of existing?.materialIds ?? []) {
      if (!nextMaterialIds.has(materialId)) {
        await materialStore.delete(this.materialId(input.userId, input.topicId, materialId));
      }
    }
    await tx.objectStore('offlineTopics').put(bundle);
    for (const material of materialRecords.values()) {
      await materialStore.put(material);
    }
    await tx.objectStore('offlineTopicQuizzes').put({
      id: bundleId,
      userId: input.userId,
      topicId: input.topicId,
      questions: [],
      encryptedQuestions,
      cachedAt: now,
    });
    await tx.done;
    return bundle;
  }

  async getOfflineTopicBundle(
    userId: string,
    topicId: string,
  ): Promise<OfflineTopicBundle | undefined> {
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const id = this.topicBundleId(userId, topicId);
    const bundle = await db.get('offlineTopics', id);
    if (!bundle || bundle.expiresAt <= Date.now()) {
      if (bundle) await this.removeOfflineTopic(userId, topicId);
      return undefined;
    }
    return bundle;
  }

  async listOfflineTopicBundles(userId: string): Promise<OfflineTopicBundle[]> {
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const bundles = await db.getAllFromIndex('offlineTopics', 'by-user', userId);
    const validBundles: OfflineTopicBundle[] = [];
    for (const bundle of bundles) {
      if (bundle.expiresAt <= Date.now()) {
        await this.removeOfflineTopic(userId, bundle.topicId);
      } else if (bundle.cacheMode !== 'session') {
        validBundles.push(bundle);
      }
    }
    return validBundles;
  }

  async getOfflineTopicMaterials(
    userId: string,
    topicId: string,
  ): Promise<OfflineTopicMaterial[]> {
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const bundle = await this.getOfflineTopicBundle(userId, topicId);
    if (!bundle) return [];
    const materials: OfflineTopicMaterial[] = [];
    for (const materialId of bundle.materialIds) {
      const material = await db.get(
        'offlineTopicMaterials',
        this.materialId(userId, topicId, materialId),
      );
      if (material) materials.push(await this.decryptMaterial(userId, material));
    }
    return materials;
  }

  async getOfflineMaterial(
    userId: string,
    topicId: string,
    materialId: string,
  ): Promise<OfflineTopicMaterial | undefined> {
    const bundle = await this.getOfflineTopicBundle(userId, topicId);
    if (!bundle?.materialIds.includes(materialId)) return undefined;
    const db = await this.initialize();
    const material = await db.get(
      'offlineTopicMaterials',
      this.materialId(userId, topicId, materialId),
    );
    return material ? this.decryptMaterial(userId, material) : undefined;
  }

  async markOfflineMaterialOpened(
    userId: string,
    topicId: string,
    materialId: string,
  ): Promise<void> {
    const db = await this.initialize();
    const bundleId = this.topicBundleId(userId, topicId);
    const materialKey = this.materialId(userId, topicId, materialId);
    const [bundle, material] = await Promise.all([
      db.get('offlineTopics', bundleId),
      db.get('offlineTopicMaterials', materialKey),
    ]);
    if (!bundle) return;
    const now = Date.now();
    const tx = db.transaction(['offlineTopics', 'offlineTopicMaterials'], 'readwrite');
    if (material) {
      await tx.objectStore('offlineTopicMaterials').put({
        ...material,
        lastOpenedAt: now,
        openCount: (material.openCount ?? 0) + 1,
      });
    }
    await tx.objectStore('offlineTopics').put({
      ...bundle,
      lastOpenedAt: now,
      openedMaterialIds: [...new Set([...(bundle.openedMaterialIds ?? []), materialId])],
    });
    await tx.done;
  }

  async getOfflineTopicQuiz(userId: string, topicId: string): Promise<OfflineTopicQuiz | undefined> {
    await this.requireUnlockedOfflineCache(userId);
    const bundle = await this.getOfflineTopicBundle(userId, topicId);
    if (!bundle) return undefined;
    const db = await this.initialize();
    const quiz = await db.get('offlineTopicQuizzes', this.topicBundleId(userId, topicId));
    if (!quiz) return undefined;
    if (!quiz.encryptedQuestions) return quiz;
    return {
      ...quiz,
      questions: await decryptOfflineValue(userId, quiz.encryptedQuestions),
    };
  }

  async saveOfflineFileAccess(
    userId: string,
    directory: OfflineDirectoryHandle,
  ): Promise<void> {
    const db = await this.initialize();
    await db.put('offlineFileAccess', {
      userId,
      directory,
      updatedAt: Date.now(),
    });
  }

  async getOfflineFileAccess(userId: string): Promise<OfflineFileAccess | undefined> {
    const db = await this.initialize();
    return db.get('offlineFileAccess', userId);
  }

  async removeOfflineFileAccess(userId: string): Promise<void> {
    const db = await this.initialize();
    await db.delete('offlineFileAccess', userId);
  }

  async removeOfflineTopic(userId: string, topicId: string): Promise<void> {
    const db = await this.initialize();
    const id = this.topicBundleId(userId, topicId);
    const bundle = await db.get('offlineTopics', id);
    const tx = db.transaction(
      ['offlineTopics', 'offlineTopicMaterials', 'offlineTopicQuizzes'],
      'readwrite',
    );
    await tx.objectStore('offlineTopics').delete(id);
    await tx.objectStore('offlineTopicQuizzes').delete(id);
    for (const materialId of bundle?.materialIds ?? []) {
      await tx
        .objectStore('offlineTopicMaterials')
        .delete(this.materialId(userId, topicId, materialId));
    }
    await tx.done;
    await db.delete(
      'queryCache',
      `medtrack-query-cache:v2:${encodeURIComponent(userId)}`,
    );
  }

  async markOfflineTopicStale(userId: string, topicId: string): Promise<void> {
    const db = await this.initialize();
    const bundle = await db.get('offlineTopics', this.topicBundleId(userId, topicId));
    if (!bundle || bundle.stale) return;
    await db.put('offlineTopics', { ...bundle, stale: true });
  }

  async removeSessionOfflineTopic(
    userId: string,
    topicId: string,
    sessionId: string,
  ): Promise<void> {
    const bundle = await this.getOfflineTopicBundle(userId, topicId);
    if (bundle?.cacheMode === 'session' && bundle.sessionId === sessionId) {
      await this.removeOfflineTopic(userId, topicId);
    }
  }

  async removeOfflineTopicMaterial(
    userId: string,
    topicId: string,
    materialId: string,
  ): Promise<void> {
    const db = await this.initialize();
    const bundleId = this.topicBundleId(userId, topicId);
    const bundle = await db.get('offlineTopics', bundleId);
    if (!bundle) return;
    const material = await db.get(
      'offlineTopicMaterials',
      this.materialId(userId, topicId, materialId),
    );
    const tx = db.transaction(['offlineTopics', 'offlineTopicMaterials'], 'readwrite');
    await tx
      .objectStore('offlineTopicMaterials')
      .delete(this.materialId(userId, topicId, materialId));
    await tx.objectStore('offlineTopics').put({
      ...bundle,
      materialIds: bundle.materialIds.filter(id => id !== materialId),
      totalBytes: Math.max(0, bundle.totalBytes - (material?.size ?? 0)),
    });
    await tx.done;
  }

  async saveOfflinePracticeAttempt(attempt: OfflinePracticeAttempt): Promise<void> {
    await this.requireUnlockedOfflineCache(attempt.userId);
    const db = await this.initialize();
    const encryptedResponses = await encryptOfflineValue(attempt.userId, attempt.responses);
    await db.put('offlinePracticeAttempts', {
      ...attempt,
      responses: [],
      encryptedResponses,
    });
  }

  async queueOfflinePracticeAttempt(attempt: OfflinePracticeAttempt): Promise<void> {
    await this.saveOfflinePracticeAttempt({ ...attempt, status: 'pending', lastError: undefined });
    try {
      await syncService.addToOutbox(
        `/quizzes/topic/${encodeURIComponent(attempt.topicId)}/offline-attempts`,
        'POST',
        {
          attemptId: attempt.id,
          responses: attempt.responses,
        },
        { 'Content-Type': 'application/json' },
        attempt.lastUpdated,
        attempt.id,
        attempt.userId,
        'offline_practice_submission',
      );
    } catch (error) {
      await this.saveOfflinePracticeAttempt({
        ...attempt,
        status: 'failed',
        lastError: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async getOfflinePracticeAttempts(userId: string): Promise<OfflinePracticeAttempt[]> {
    await this.requireUnlockedOfflineCache(userId);
    const db = await this.initialize();
    const attempts = await db.getAllFromIndex('offlinePracticeAttempts', 'by-user', userId);
    return Promise.all(
      attempts.map(async attempt => ({
        ...attempt,
        responses: attempt.encryptedResponses
          ? await decryptOfflineValue(userId, attempt.encryptedResponses)
          : attempt.responses,
      })),
    );
  }

  private async decryptMaterial(
    userId: string,
    material: OfflineTopicMaterial,
  ): Promise<OfflineTopicMaterial> {
    if (!material.encryption) return material;
    const ciphertext = await material.content.arrayBuffer();
    const plaintext = await decryptOfflineBytes(userId, {
      ...material.encryption,
      ciphertext,
    });
    return {
      ...material,
      content: new Blob([plaintext], { type: 'application/pdf' }),
      encryption: undefined,
    };
  }

  async clearUserOfflineContent(userId: string): Promise<void> {
    const db = await this.initialize();
    const userStores = [
      'offlineTopics',
      'offlineTopicMaterials',
      'offlineTopicQuizzes',
      'offlinePracticeAttempts',
      'offlineStudySessions',
      'offlineFileAccess',
      'apiGetCache',
      'localFileMetadata',
    ] as const;
    const tx = db.transaction([...userStores, 'syncQueue'], 'readwrite');
    for (const storeName of userStores) {
      const store = tx.objectStore(storeName);
      const ids = await store.index('by-user').getAllKeys(userId);
      for (const id of ids) await store.delete(id);
    }
    const queue = tx.objectStore('syncQueue');
    const queuedItems = await queue.getAll();
    for (const item of queuedItems) {
      // Older queue records did not carry an owner. They must never survive
      // sign-out and be replayed using a later account's credentials.
      if (item.userId === userId || !item.userId) await queue.delete(item.id);
    }
    await tx.done;
    try {
      const { quizStorage } = await import('@/features/assessment/services/storage');
      await quizStorage.clearUserData(userId);
    } catch (error) {
      console.error('[OfflineCache] Could not clear local quiz drafts for this user:', error);
    }
    if (this.getActiveOfflineUserId() === userId) {
      localStorage.removeItem(OFFLINE_USER_KEY);
    }
  }

  getActiveOfflineUserId(): string | undefined {
    if (typeof localStorage === 'undefined') return undefined;
    return localStorage.getItem(OFFLINE_USER_KEY) || undefined;
  }

  clearActiveOfflineUserId(userId: string): void {
    if (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(OFFLINE_USER_KEY) === userId
    ) {
      localStorage.removeItem(OFFLINE_USER_KEY);
    }
  }

  setActiveOfflineUserId(userId: string): void {
    localStorage.setItem(OFFLINE_USER_KEY, userId);
  }

  private topicBundleId(userId: string, topicId: string): string {
    return `${userId}:${topicId}`;
  }

  private materialId(userId: string, topicId: string, materialId: string): string {
    return `${userId}:${topicId}:${materialId}`;
  }
}

export const offlineService = new OfflineService();
