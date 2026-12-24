import { useState, useEffect, useCallback } from 'react';
import { syncService } from '@/lib/core/offline/syncService';
import { initializeOfflineQueue } from '@/features/learning-management/services/offlineProgressSync';

const CONNECTIVITY_STATUS_POLL_INTERVAL_MS = 30_000;

export function useConnectivity() {
  const [isBrowserOnline, setIsBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingChanges, setPendingChanges] = useState(0);
  const [failedChanges, setFailedChanges] = useState(0);
  const [retryableFailedChanges, setRetryableFailedChanges] = useState(0);
  const [isFlushing, setIsFlushing] = useState(false);
  const [statusError, setStatusError] = useState<string | undefined>();
  const [latestFailure, setLatestFailure] = useState<string | undefined>();

  const refreshStatus = useCallback(async () => {
    const status = await syncService.getSyncStatus();
    setPendingChanges(status.pendingChanges);
    setFailedChanges(status.failedChanges);
    setRetryableFailedChanges(status.retryableFailedChanges);
    setIsFlushing(status.isFlushing);
    setStatusError(status.statusError);
    setLatestFailure(status.latestFailure);
    setIsOnline(status.isOnline);
    if (status.isOnline && status.readyToSync && !status.isFlushing) {
      void syncService.syncOutbox().catch(error => {
        setStatusError(error instanceof Error ? error.message : String(error));
      });
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    void initializeOfflineQueue()
      .then(refreshStatus)
      .catch(error => {
        if (!disposed) {
          setStatusError(error instanceof Error ? error.message : String(error));
        }
      });

    // 1. Online/Offline Listeners — probe via syncService (not navigator.onLine alone).
    const handleOnline = () => {
      setIsBrowserOnline(true);
      void syncService
        .syncOutbox()
        .then(() => refreshStatus())
        .catch(error => {
          if (!disposed) {
            setStatusError(error instanceof Error ? error.message : String(error));
          }
        });
    };
    const handleOffline = () => {
      setIsBrowserOnline(false);
      setIsOnline(false);
    };
    const handleQueueUpdated = () => void refreshStatus();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      void syncService
        .syncOutbox()
        .then(() => refreshStatus())
        .catch(error => {
          if (!disposed) {
            setStatusError(error instanceof Error ? error.message : String(error));
          }
        });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('learning:offline-sync-updated', handleQueueUpdated);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // 2. Poll Sync Status (Simple approach since SyncService doesn't emit events)
    // Detailed event-bus integration can be added later if polling proves expensive.
    const intervalId = setInterval(
      () => void refreshStatus(),
      CONNECTIVITY_STATUS_POLL_INTERVAL_MS
    );

    return () => {
      disposed = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('learning:offline-sync-updated', handleQueueUpdated);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(intervalId);
    };
  }, [refreshStatus]);

  return {
    isBrowserOnline,
    isOnline,
    pendingChanges,
    failedChanges,
    retryableFailedChanges,
    isFlushing,
    statusError,
    latestFailure,
    retryFailed: async () => {
      try {
        await syncService.retryAllFailedItems();
        await refreshStatus();
      } catch (error) {
        setStatusError(error instanceof Error ? error.message : String(error));
      }
    },
    discardFailed: async () => {
      try {
        await syncService.discardAllFailedItems();
        await refreshStatus();
      } catch (error) {
        setStatusError(error instanceof Error ? error.message : String(error));
      }
    },
    triggerSync: async () => {
      try {
        await syncService.syncOutbox(true);
        await refreshStatus();
      } catch (error) {
        setStatusError(error instanceof Error ? error.message : String(error));
      }
    },
  };
}
