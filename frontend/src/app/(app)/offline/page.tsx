'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ArrowDownToLine,
  CheckCircle2,
  Clock3,
  CloudOff,
  FileText,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { OfflineVaultUnlock } from '@/core/app/components/offline/OfflineVaultUnlock';
import { offlineService } from '@/lib/core/offline/offlineService';
import { syncService } from '@/lib/core/offline/syncService';
import type { OfflinePracticeAttempt, OfflineTopicBundle } from '@/lib/core/offline/db';
import { topicService } from '@/features/courses/services/topicService';
import materialService from '@/features/courses/services/materialService';
import {
  chooseOfflineExportFolder,
  exportAllOfflineTopicBundles,
  getOfflineExportFolderStatus,
  supportsOfflineFileExport,
} from '@/lib/core/offline/offlineFileExport';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = bytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function getErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const details = error as { status?: number; rawResponse?: { statusCode?: number } };
  return details.status ?? details.rawResponse?.statusCode;
}

export default function OfflineDownloadsPage() {
  const { data: session, status } = useSession();
  const [userId, setUserId] = useState<string | undefined>(undefined);
  const [bundles, setBundles] = useState<OfflineTopicBundle[]>([]);
  const [attempts, setAttempts] = useState<OfflinePracticeAttempt[]>([]);
  const [isOnline, setIsOnline] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busyId, setBusyId] = useState<string | undefined>(undefined);
  const [fileExportSupported, setFileExportSupported] = useState(false);
  const [exportFolder, setExportFolder] = useState<
    { name: string; permission: PermissionState } | undefined
  >(undefined);
  const [folderMessage, setFolderMessage] = useState<string | undefined>(undefined);
  const [isChoosingFolder, setIsChoosingFolder] = useState(false);
  const reconciledUserRef = useRef<string | undefined>(undefined);

  const refresh = useCallback(async (activeUserId: string) => {
    const [cachedBundles, cachedAttempts] = await Promise.all([
      offlineService.listOfflineTopicBundles(activeUserId),
      offlineService.getOfflinePracticeAttempts(activeUserId),
    ]);
    setBundles(cachedBundles);
    setAttempts(cachedAttempts.sort((left, right) => right.lastUpdated - left.lastUpdated));
  }, []);

  useEffect(() => {
    const activeUserId = session?.user?.id || offlineService.getActiveOfflineUserId();
    setUserId(activeUserId);
    const updateConnection = () => setIsOnline(navigator.onLine);
    updateConnection();
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, [session?.user?.id]);

  useEffect(() => {
    setFileExportSupported(supportsOfflineFileExport());
    setExportFolder(undefined);
    setFolderMessage(undefined);
    if (!userId) return;
    void getOfflineExportFolderStatus(userId)
      .then(setExportFolder)
      .catch(folderError => {
        console.error('[OfflineCache] Could not inspect the selected folder permission:', folderError);
        setFolderMessage('The selected folder permission could not be checked. Choose the folder again.');
      });
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setIsLoading(false);
      return;
    }
    let active = true;
    const loadContent = async () => {
      try {
        setIsLoading(true);
        setError(undefined);
        await refresh(userId);
      } catch (loadError) {
        console.error('[OfflineCache] Failed to load offline downloads:', loadError);
        if (active) setError('Offline downloads could not be read from this device.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadContent();
    return () => {
      active = false;
    };
  }, [userId, refresh]);

  useEffect(() => {
    if (!userId) return;
    const onVaultChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; unlocked: boolean }>).detail;
      if (detail.userId !== userId || !detail.unlocked) return;
      setIsLoading(true);
      setError(undefined);
      void refresh(userId)
        .catch(loadError => {
          console.error('[OfflineCache] Failed to load offline downloads after unlock:', loadError);
          setError('Offline downloads could not be read from this device.');
        })
        .finally(() => setIsLoading(false));
    };
    window.addEventListener('medtrack:offline-vault', onVaultChange);
    return () => window.removeEventListener('medtrack:offline-vault', onVaultChange);
  }, [userId, refresh]);

  useEffect(() => {
    if (isLoading || !userId || status !== 'authenticated' || !navigator.onLine) return;
    if (reconciledUserRef.current === userId) return;
    reconciledUserRef.current = userId;
    let active = true;
    const reconcileAccess = async () => {
      let changed = false;
      for (const bundle of bundles) {
        if (!active) return;
        try {
          await topicService.getTopicById(bundle.courseId, bundle.unitId, bundle.topicId);
        } catch (accessError) {
          const accessStatus = getErrorStatus(accessError);
          if (accessStatus === 403 || accessStatus === 404) {
            await offlineService.removeOfflineTopic(userId, bundle.topicId);
            changed = true;
            continue;
          }
          console.warn('[OfflineCache] Could not revalidate a saved topic:', accessError);
          continue;
        }

        for (const materialId of bundle.materialIds) {
          if (!active) return;
          try {
            await materialService.getMaterialById(materialId);
          } catch (accessError) {
            const accessStatus = getErrorStatus(accessError);
            if (accessStatus === 403 || accessStatus === 404) {
              await offlineService.removeOfflineTopicMaterial(userId, bundle.topicId, materialId);
              changed = true;
            } else {
              console.warn('[OfflineCache] Could not revalidate a saved PDF:', accessError);
            }
          }
        }
      }
      if (active && changed) await refresh(userId);
    };
    void reconcileAccess().catch(reconcileError => {
      console.error('[OfflineCache] Failed to revalidate offline access:', reconcileError);
    });
    return () => {
      active = false;
    };
  }, [bundles, isLoading, isOnline, refresh, status, userId]);

  useEffect(() => {
    if (!isOnline) reconciledUserRef.current = undefined;
  }, [isOnline]);

  const removeBundle = async (topicId: string) => {
    if (!userId) return;
    setBusyId(topicId);
    try {
      await offlineService.removeOfflineTopic(userId, topicId);
      await refresh(userId);
    } catch (removeError) {
      console.error('[OfflineCache] Could not remove an offline topic:', removeError);
      setError('This download could not be removed.');
    } finally {
      setBusyId(undefined);
    }
  };

  const retryAttempt = async (attemptId: string) => {
    setBusyId(attemptId);
    try {
      await syncService.retryQueueItem(attemptId);
      if (userId) await refresh(userId);
    } catch (retryError) {
      console.error('[OfflineQuiz] Could not retry an offline attempt:', retryError);
      setError('The practice attempt could not be retried.');
    } finally {
      setBusyId(undefined);
    }
  };

  const chooseFolderAndExport = async () => {
    if (!userId) return;
    setIsChoosingFolder(true);
    setFolderMessage(undefined);
    try {
      const selected = await chooseOfflineExportFolder(userId);
      if (selected.cancelled) return;
      await exportAllOfflineTopicBundles(userId);
      setExportFolder({ name: selected.name, permission: 'granted' });
      setFolderMessage(
        bundles.length
          ? `Copied saved materials and quizzes to ${selected.name}. New downloads will also be copied while access remains granted.`
          : `Folder connected: ${selected.name}. New downloads will be copied while access remains granted.`,
      );
    } catch (folderError) {
      console.error('[OfflineCache] Could not export downloads to the selected folder:', folderError);
      setFolderMessage(
        folderError instanceof Error
          ? folderError.message
          : 'The folder could not be connected. Offline downloads remain in browser storage.',
      );
    } finally {
      setIsChoosingFolder(false);
    }
  };

  const disconnectExportFolder = async () => {
    if (!userId) return;
    try {
      await offlineService.removeOfflineFileAccess(userId);
      setExportFolder(undefined);
      setFolderMessage(
        'The folder link was removed from MedTrack Hub. Browser-stored offline downloads are unchanged.',
      );
    } catch (disconnectError) {
      console.error('[OfflineCache] Could not disconnect the selected folder:', disconnectError);
      setFolderMessage('The selected folder could not be disconnected.');
    }
  };

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="grid gap-5 border-b border-border pb-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-primary">Device library</p>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Offline downloads</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Topic PDFs and practice quizzes saved on this device. Downloads expire after 30 days and
            are rechecked when you reconnect.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <OfflineVaultUnlock />
          {isOnline ? (
            <Button asChild className="w-full sm:w-auto" variant="default">
              <Link href="/knowledge-vault">Browse online library</Link>
            </Button>
          ) : (
            <Button type="button" variant="outline" className="w-full sm:w-auto" disabled>
              <WifiOff className="mr-2 h-4 w-4" />
              Offline
            </Button>
          )}
        </div>
      </header>

      <div
        role="status"
        className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${
          isOnline
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
            : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300'
        }`}
      >
        {isOnline ? <Wifi className="mt-0.5 h-4 w-4 shrink-0" /> : <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />}
        <span>
          {isOnline
            ? 'Connection available. Saved downloads can be opened and practice attempts will sync.'
            : 'You are offline. Saved topics remain available; queued practice attempts will sync later.'}
        </span>
      </div>

      <div className="flex items-start gap-3 rounded-2xl border border-border bg-muted/40 px-4 py-3">
        <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-6 text-muted-foreground">
            Browser storage (IndexedDB) remains the offline cache. Optionally choose a folder to keep
            readable copies in <span className="font-medium">MedTrack Hub/Courses/Course/Unit/Topic</span>;
            PDFs and a quiz.json will be written there. Folder access is only requested after you choose
            the folder, and browser support varies.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void chooseFolderAndExport()}
              disabled={!userId || !fileExportSupported || isChoosingFolder}
            >
              <FolderOpen className="mr-2 h-4 w-4" />
              {isChoosingFolder
                ? 'Connecting folder…'
                : exportFolder
                  ? 'Choose or reconnect folder'
                  : 'Choose a folder'}
            </Button>
            {exportFolder && (
              <span className="text-xs text-muted-foreground">
                {exportFolder.name} · {exportFolder.permission === 'granted' ? 'connected' : 'permission needed'}
              </span>
            )}
            {exportFolder && (
              <Button type="button" size="sm" variant="ghost" onClick={() => void disconnectExportFolder()}>
                Remove folder link
              </Button>
            )}
          </div>
          {!fileExportSupported && (
            <p className="mt-2 text-xs text-muted-foreground">
              This browser does not support choosing a local folder. Downloads remain available in browser storage.
            </p>
          )}
          {folderMessage && <p role="status" className="mt-2 text-xs text-muted-foreground">{folderMessage}</p>}
          <p className="mt-2 text-xs text-muted-foreground">
            Browser site data may be cleared by the browser or when you clear its storage; keep the folder copy for a durable file backup.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {isLoading ? (
        <div className="grid gap-3" aria-label="Loading offline downloads">
          {[0, 1].map(index => (
            <div key={index} className="h-28 animate-pulse rounded-2xl border border-border bg-muted/50" />
          ))}
        </div>
      ) : !userId ? (
        <section className="grid min-h-64 place-items-center rounded-2xl border border-border bg-card px-6 py-10 text-center">
          <div className="max-w-md">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-primary/15 bg-primary/10 text-primary">
              <HardDrive className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-lg font-semibold">Sign in to access saved content</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Sign in on this device while online before downloading course content.
            </p>
            <Button asChild className="mt-5">
              <Link href="/login">Go to sign in</Link>
            </Button>
          </div>
        </section>
      ) : bundles.length === 0 ? (
        <section className="grid min-h-64 place-items-center rounded-2xl border border-border bg-card px-6 py-10 text-center">
          <div className="max-w-md">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-primary/15 bg-primary/10 text-primary">
              <ArrowDownToLine className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-lg font-semibold">No offline downloads found</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Open a course topic while online and choose Download for offline.
            </p>
          </div>
          <Button asChild variant="outline" className="mt-5">
            <Link href="/courses">Browse courses</Link>
          </Button>
        </section>
      ) : (
        <section aria-labelledby="saved-topics-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="saved-topics-heading" className="text-lg font-semibold">Saved topics</h2>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
              {bundles.length} {bundles.length === 1 ? 'topic' : 'topics'}
            </span>
          </div>
          {bundles.map(bundle => (
            <article
              key={bundle.id}
              className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate font-semibold">{bundle.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {bundle.materialIds.length} PDF{bundle.materialIds.length === 1 ? '' : 's'} ·
                    {' '}{formatSize(bundle.totalBytes)} · Downloaded{' '}
                    {new Date(bundle.downloadedAt).toLocaleDateString()}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock3 className="h-3.5 w-3.5" />
                    Expires {new Date(bundle.expiresAt).toLocaleDateString()}
                  </p>
                  {bundle.lastOpenedAt && (
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Last opened {new Date(bundle.lastOpenedAt).toLocaleString()}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button asChild className="flex-1 sm:flex-none" variant="default">
                  <Link href={`/courses/${bundle.courseId}/units/${bundle.unitId}/topics/${bundle.topicId}`}>
                    Open topic
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void removeBundle(bundle.topicId)}
                  disabled={busyId === bundle.topicId}
                  aria-label={`Remove ${bundle.title} from offline downloads`}
                  title="Remove download"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}

      {userId && attempts.length > 0 && (
        <section aria-labelledby="practice-sync-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="practice-sync-heading" className="text-lg font-semibold">Practice sync</h2>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
              {attempts.length} {attempts.length === 1 ? 'attempt' : 'attempts'}
            </span>
          </div>
          {attempts.map(attempt => {
            const topic = bundles.find(bundle => bundle.topicId === attempt.topicId);
            return (
              <article key={attempt.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                      attempt.status === 'synced'
                        ? 'bg-emerald-100 text-emerald-700'
                        : attempt.status === 'failed'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-700'
                    }`}>
                      {attempt.status === 'synced'
                        ? <CheckCircle2 className="h-4 w-4" />
                        : attempt.status === 'failed'
                          ? <CloudOff className="h-4 w-4" />
                          : <RefreshCw className="h-4 w-4" />}
                    </div>
                    <div>
                      <h3 className="font-semibold">{topic?.title || 'Saved topic practice'}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                      {attempt.status === 'synced'
                        ? `Validated practice score: ${attempt.score ?? 0}%`
                        : attempt.status === 'failed'
                          ? 'Sync failed'
                          : attempt.status === 'draft'
                            ? 'Draft saved on this device'
                            : 'Provisional · waiting to sync'}
                      </p>
                    </div>
                  </div>
                  {attempt.status === 'failed' && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void retryAttempt(attempt.id)}
                      disabled={!isOnline || busyId === attempt.id}
                    >
                      <RefreshCw className="mr-2 h-4 w-4" />
                      Retry sync
                    </Button>
                  )}
                </div>
                {attempt.lastError && (
                  <p role="alert" className="mt-2 text-sm text-red-600">{attempt.lastError}</p>
                )}
                {attempt.status !== 'synced' && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Offline answers are untrusted until validated by the server; they do not count
                    toward mastery or unlocks.
                  </p>
                )}
              </article>
            );
          })}
        </section>
      )}
    </main>
  );
}
