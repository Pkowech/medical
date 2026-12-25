'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  createOfflineVault,
  getOfflineVaultEntry,
  isOfflineVaultUnlocked,
  unlockOfflineVault,
} from '@/lib/core/offline/offlineVault';

export function OfflineVaultUnlock() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const [open, setOpen] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    let active = true;
    void getOfflineVaultEntry(userId)
      .then(entry => {
        if (!active) return;
        setConfigured(Boolean(entry));
        setOpen(false);
      })
      .catch(error => {
        if (active) setError(error instanceof Error ? error.message : 'Could not access offline storage.');
      });
    return () => {
      active = false;
    };
  }, [status, userId]);

  useEffect(() => {
    const onVaultChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; unlocked: boolean }>).detail;
      if (detail.userId === userId && detail.unlocked) {
        setConfigured(true);
        setOpen(false);
        setPassphrase('');
        setConfirmPassphrase('');
      }
    };
    window.addEventListener('medtrack:offline-vault', onVaultChange);
    return () => window.removeEventListener('medtrack:offline-vault', onVaultChange);
  }, [userId]);

  if (!userId) return null;

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (!configured) {
        if (passphrase !== confirmPassphrase) throw new Error('The passphrases do not match.');
        await createOfflineVault(userId, passphrase);
      } else {
        await unlockOfflineVault(userId, passphrase);
      }
      setPassphrase('');
      setConfirmPassphrase('');
      setOpen(false);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not open offline storage.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={configured && isOfflineVaultUnlocked(userId)}
        onClick={() => {
          setError('');
          setOpen(true);
        }}
      >
        {configured
          ? isOfflineVaultUnlocked(userId)
            ? 'Offline storage unlocked'
            : 'Unlock offline storage'
          : 'Set up offline storage'}
      </Button>
      {open && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-labelledby="offline-vault-title">
          <div className="w-full max-w-md rounded-2xl border border-border bg-background p-5 shadow-xl">
            <h2 id="offline-vault-title" className="text-lg font-bold">
              {configured ? 'Unlock offline storage' : 'Protect offline storage'}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {configured
                ? 'Enter the passphrase you set for this device to read or save private cached data.'
                : 'Set a passphrase with at least 12 characters to protect private data cached on this device. The passphrase is not stored.'}
            </p>
            <div className="mt-4 space-y-3">
              <Input
                type="password"
                maxLength={128}
                autoComplete={configured ? 'current-password' : 'new-password'}
                value={passphrase}
                onChange={event => setPassphrase(event.target.value)}
                placeholder="Offline passphrase"
              />
              {!configured && (
                <Input
                  type="password"
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirmPassphrase}
                  onChange={event => setConfirmPassphrase(event.target.value)}
                  placeholder="Confirm passphrase"
                />
              )}
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" disabled={busy || passphrase.length < (configured ? 1 : 12)} onClick={() => void submit()}>
                  {busy ? 'Working…' : configured ? 'Unlock' : 'Create & unlock'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
