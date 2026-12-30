'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { useToast } from '@/shared/components/ui/use-toast';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { Loader2, LogOut, ShieldCheck } from 'lucide-react';

export function SessionManager() {
  const { data: session, status } = useSession();
  const { toast } = useToast();
  const { logout } = useAuth();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const loading = status === 'loading';

  const handleTerminateSession = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await logout();
    } catch {
      setIsSigningOut(false);
      toast({
        variant: 'destructive',
        title: 'Sign out failed',
        description: 'You could not be signed out. Please try again.',
      });
    }
  };

  if (loading) {
    return (
      <div
        className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground"
        role="status"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading session…
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const userName =
    session.user?.firstName || session.user?.lastName
      ? `${session.user.firstName || ''} ${session.user.lastName || ''}`.trim()
      : session.user?.username || 'Current Session';

  return (
    <Card className="border-border bg-card p-5 shadow-sm sm:p-6">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-foreground">{userName}</h2>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Signed in
              </span>
            </div>
            <p className="break-all text-sm text-muted-foreground">
              {session.user?.email || 'Email not available'}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Session expires {new Date(session.expires).toLocaleString()}
            </p>
          </div>
        </div>
        <Button
          variant="destructive"
          onClick={handleTerminateSession}
          disabled={isSigningOut}
          isLoading={isSigningOut}
          className="w-full sm:w-auto"
        >
          {isSigningOut ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {isSigningOut ? 'Signing out…' : 'Sign out of this device'}
        </Button>
      </div>
    </Card>
  );
}
