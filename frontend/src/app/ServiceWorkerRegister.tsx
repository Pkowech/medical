'use client';

import { useEffect, useRef, useState } from 'react';
import { requestPersistentStorage } from '@/lib/core/offline/requestPersistentStorage';

export function ServiceWorkerRegister() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const activatingUpdate = useRef(false);
  const autoActivationStarted = useRef(false);
  const reloadFallbackTimer = useRef<number | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;

    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;

    const showWaitingWorker = () => {
      const waiting = registration?.waiting;
      if (!disposed && waiting) {
        setWaitingWorker(waiting);
        if (!autoActivationStarted.current) {
          autoActivationStarted.current = true;
          activatingUpdate.current = true;
          reloadFallbackTimer.current = window.setTimeout(() => {
            waiting.postMessage({ type: 'SKIP_WAITING' });
            reloadFallbackTimer.current = window.setTimeout(() => {
              window.location.reload();
            }, 1500);
          }, 300);
        }
      }
    };

    const checkForUpdates = () => {
      if (!disposed) {
        void registration?.update().catch(error => {
          console.warn('[PWA] Could not check for service worker updates:', error);
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkForUpdates();
    };
    const onWindowFocus = () => checkForUpdates();

    const register = async () => {
      try {
        registration = await navigator.serviceWorker.register('/sw.js');
        showWaitingWorker();
        registration.addEventListener('updatefound', () => {
          const installing = registration?.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              showWaitingWorker();
            }
          });
        });
        // Check for updates in the background without blocking PWA startup
        checkForUpdates();

        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('focus', onWindowFocus);

        // Best-effort persist without a gesture; InstallAppButton also requests on click.
        void requestPersistentStorage().catch(error => {
          console.warn('[PWA] Could not save persistent-storage status:', error);
        });
      } catch (error) {
        console.error('[PWA] Service worker registration/update failed:', error);
      }
    };

    const onControllerChange = () => {
      if (activatingUpdate.current) window.location.reload();
    };

    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SYNC_OUTBOX_COMPLETE') {
        window.dispatchEvent(new Event('learning:offline-sync-complete'));
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage);
    void register();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
      if (reloadFallbackTimer.current !== null) {
        window.clearTimeout(reloadFallbackTimer.current);
      }
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage);
    };
  }, []);

  if (!waitingWorker) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-4 top-4 z-[100] flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg"
    >
      <span>A new version is ready.</span>
      <button
        type="button"
        disabled={isUpdating}
        className="min-h-8 min-w-16 cursor-pointer rounded bg-card px-3 py-1.5 font-semibold text-foreground hover:bg-muted disabled:cursor-wait disabled:opacity-70"
        onClick={() => {
          if (!waitingWorker) return;
          setIsUpdating(true);
          activatingUpdate.current = true;
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
          reloadFallbackTimer.current = window.setTimeout(() => {
            window.location.reload();
          }, 1500);
        }}
      >
        {isUpdating ? 'Updating...' : 'Update'}
      </button>
    </div>
  );
}
