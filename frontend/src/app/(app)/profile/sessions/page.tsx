import { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { SessionManager } from '@/features/auth/components/SessionManager';
import { getPageMetadata } from '@/core/metadata/pageMetadata';

export const metadata: Metadata = getPageMetadata('/profile/sessions');

export default async function SessionsPage() {
  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <Button variant="ghost" size="sm" asChild className="mb-5 -ml-3">
          <Link href="/profile">
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            Back to profile
          </Link>
        </Button>
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-foreground">Current session</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review this device’s sign-in details or sign out of this device.
          </p>
        </div>
        <SessionManager />
      </div>
    </div>
  );
}
