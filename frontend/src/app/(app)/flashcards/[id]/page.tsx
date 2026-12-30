'use client';

import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn, useSession } from 'next-auth/react';
import { SpacedRepetitionReview } from '@/features/learning-management/study/components/SpacedRepetitionReview';
import { Button } from '@/shared/components/ui/button';
import { ChevronLeft } from 'lucide-react';
import { getFlashcardReturnLink } from '@/features/assessment/utils/flashcard-navigation';

export default function FlashcardStudyPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status: sessionStatus } = useSession();
  const user = session?.user;
  const sourceReturnLink = getFlashcardReturnLink(searchParams.get('returnTo'));
  const scopeLabel = [
    searchParams.get('courseTitle') || (searchParams.has('courseId') ? 'Selected course' : null),
    searchParams.get('unitTitle') || (searchParams.has('unitId') ? 'Selected unit' : null),
    searchParams.get('topicTitle') || (searchParams.has('topicId') ? 'Selected topic' : null),
  ].filter((label): label is string => Boolean(label));
  const fallbackParams = new URLSearchParams(searchParams.toString());
  fallbackParams.delete('returnTo');
  const fallbackDeckUrl = `/flashcards${fallbackParams.toString() ? `?${fallbackParams.toString()}` : ''}`;
  const returnToDecks = () => {
    router.push(sourceReturnLink?.href ?? fallbackDeckUrl);
  };

  return (
    <div className="container mx-auto w-full max-w-2xl min-w-0 px-4 py-6 sm:py-8">
      <div className="mb-6 flex min-w-0 items-center gap-2 sm:gap-4">
        <Button
          variant="ghost"
          onClick={returnToDecks}
          aria-label={sourceReturnLink?.label ?? 'Back to Decks'}
          className="min-h-11 shrink-0 px-2 sm:px-4"
        >
          <ChevronLeft className="h-4 w-4 mr-2" />
          <span className="hidden sm:inline">{sourceReturnLink?.label ?? 'Back to Decks'}</span>
          <span className="sm:hidden">{sourceReturnLink ? 'Back' : 'Decks'}</span>
        </Button>
        <div className="min-w-0">
          <h1 className="text-xl font-bold sm:text-2xl">Review Session</h1>
          {scopeLabel.length > 0 && (
            <p className="break-words text-xs text-muted-foreground sm:text-sm [overflow-wrap:anywhere]">
              {scopeLabel.join(' · ')}
            </p>
          )}
        </div>
      </div>

      <div className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-lg dark:bg-card sm:p-6">
        {sessionStatus === 'loading' ? (
          <div className="flex justify-center py-12" role="status">
            <span className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" aria-hidden="true" />
            <span className="sr-only">Loading flashcards…</span>
          </div>
        ) : user?.id ? (
          <SpacedRepetitionReview 
            courseId={searchParams.get('courseId') ?? undefined}
            unitId={searchParams.get('unitId') ?? undefined}
            topicId={searchParams.get('topicId') ?? undefined}
          />
        ) : (
          <div className="text-center py-12">
            <p className="mb-4 text-muted-foreground">Sign in to review your flashcards.</p>
            <Button
              type="button"
              className="min-h-11"
              onClick={() => void signIn(undefined, { callbackUrl: window.location.href })}
            >
              Sign in
            </Button>
          </div>
        )}
      </div>

      <div className="mt-8 text-center text-sm text-muted-foreground">
        <p>Keyboard: Space or Enter to reveal; 1 Again, 2 Hard, 3 Good, 4 Easy.</p>
      </div>
    </div>
  );
}
