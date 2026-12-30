'use client';

import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { signIn, useSession } from 'next-auth/react';
import { useSpacedRepetition } from '@/features/assessment/hooks/useSpacedRepetition';
import {
  flashcardApi,
  type FlashcardDeckStats,
} from '@/features/assessment/services/flashcardApi';
import { courseService } from '@/features/courses/services/courseService';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { Brain, Clock, CheckCircle2, RefreshCw, BookOpen, ChevronLeft } from 'lucide-react';
import { Progress } from '@/shared/components/ui/progress';
import { topicService } from '@/features/courses/services/topicService';
import { getFlashcardReturnLink } from '@/features/assessment/utils/flashcard-navigation';

interface UnitDeck {
  unitId: string;
  unitTitle: string;
  courseId: string;
  courseTitle: string;
  stats: Awaited<ReturnType<typeof flashcardApi.getCardStats>>;
}

export default function FlashcardsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status: sessionStatus } = useSession();
  const user = session?.user;
  const sourceReturnLink = getFlashcardReturnLink(searchParams.get('returnTo'));
  const courseId = searchParams.get('courseId') ?? undefined;
  const unitId = searchParams.get('unitId') ?? undefined;
  const topicId = searchParams.get('topicId') ?? undefined;
  const topicTitle = searchParams.get('topicTitle') ?? undefined;
  const filters = {
    courseId,
    unitId,
    topicId,
  };
  const {
    data: selectedTopic,
    isError: isTopicError,
    refetch: refetchTopic,
  } = useQuery({
    queryKey: ['flashcard-topic-scope', courseId, unitId, topicId],
    enabled: Boolean(courseId && unitId && topicId),
    queryFn: () => {
      if (!courseId || !unitId || !topicId) {
        throw new Error('Course, unit, and topic are required to load the selected topic.');
      }
      return topicService.getTopicById(courseId, unitId, topicId);
    },
  });
  const selectedTopicTitle = selectedTopic?.title || topicTitle;
  const {
    stats,
    isLoading,
    error: statsError,
    refreshCards,
  } = useSpacedRepetition(user?.id || '', filters, {
    startSessionOnLoad: false,
  });
  const {
    data: unitDecks = [],
    isLoading: isLoadingUnitDecks,
    error: unitDecksError,
    refetch: refreshUnitDecks,
  } = useQuery({
    queryKey: ['flashcard-unit-decks', user?.id, courseId, unitId, topicId],
    enabled: Boolean(user?.id),
    queryFn: async (): Promise<UnitDeck[]> => {
      if (!user?.id) throw new Error('Sign in to load your unit decks.');
      const dashboard = await courseService.getProgressDashboard(user.id);
      if (dashboard.unavailableSections?.includes('enrolled units')) {
        throw new Error('Your enrolled units could not be loaded.');
      }

      const enrolledUnits = new Map<string, Omit<UnitDeck, 'stats'>>();
      for (const unit of dashboard.enrolledUnits) {
        if (
          typeof unit.unitId !== 'string' ||
          typeof unit.courseId !== 'string' ||
          typeof unit.unitTitle !== 'string' ||
          typeof unit.courseTitle !== 'string'
        ) {
          throw new Error('The enrolled unit response was incomplete.');
        }
        if (courseId && unit.courseId !== courseId) continue;
        if (unitId && unit.unitId !== unitId) continue;
        enrolledUnits.set(`${unit.courseId}:${unit.unitId}`, {
          unitId: unit.unitId,
          unitTitle: unit.unitTitle,
          courseId: unit.courseId,
          courseTitle: unit.courseTitle,
        });
      }

      const enrolledDecks = Array.from(enrolledUnits.values());
      const statsBatches: FlashcardDeckStats[][] = [];
      for (let offset = 0; offset < enrolledDecks.length; offset += 100) {
        statsBatches.push(
          await flashcardApi.getDeckStats(
            enrolledDecks
              .slice(offset, offset + 100)
              .map(({ courseId, unitId }) => ({ courseId, unitId })),
            topicId,
          ),
        );
      }
      const statsByScope = new Map(
        statsBatches
          .flat()
          .map(deck => [`${deck.courseId}:${deck.unitId}`, deck.stats]),
      );
      const decks = enrolledDecks.map(unit => {
        const stats = statsByScope.get(`${unit.courseId}:${unit.unitId}`);
        if (!stats) {
          throw new Error(
            `Flashcard statistics were not returned for unit ${unit.unitId}.`,
          );
        }
        return { ...unit, stats };
      });
      return topicId ? decks.filter(deck => deck.stats.totalCards > 0) : decks;
    },
  });
  const reviewScopeQuery = () => {
    const params = new URLSearchParams(searchParams.toString());
    const selectedDeck = unitDecks[0];
    if (selectedDeck && courseId) {
      params.set('courseTitle', selectedDeck.courseTitle);
    }
    if (selectedDeck && unitId) {
      params.set('unitTitle', selectedDeck.unitTitle);
    }
    if (selectedTopicTitle) params.set('topicTitle', selectedTopicTitle);
    const query = params.toString();
    router.push(`/flashcards/all${query ? `?${query}` : ''}`);
  };

  if (sessionStatus === 'loading' || isLoading) {
    return (
      <div className="container mx-auto px-4 py-8 flex justify-center items-center min-h-[50vh]">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500" />
      </div>
    );
  }

  return (
    <div className="container mx-auto min-w-0 px-3 py-6 sm:px-4 sm:py-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          {sourceReturnLink && (
            <Button
              variant="ghost"
              className="mb-2 min-h-11 px-2"
              onClick={() => router.push(sourceReturnLink.href)}
            >
              <ChevronLeft className="mr-2 h-4 w-4" />
              {sourceReturnLink.label}
            </Button>
          )}
          <h1 className="text-2xl font-bold text-foreground dark:text-foreground sm:text-3xl">Flashcard Decks</h1>
          <p className="mt-1 text-sm text-muted-foreground dark:text-muted-foreground">
            {unitId && unitDecks[0]
            ? `Scope: ${unitDecks[0].courseTitle} · ${unitDecks[0].unitTitle}${topicId ? ` · ${selectedTopicTitle || 'Selected topic'}` : ''}`
              : courseId
              ? `Scope: ${unitDecks[0]?.courseTitle || 'Selected course'}${unitId ? ` · ${unitDecks[0]?.unitTitle || searchParams.get('unitTitle') || 'Selected unit'}` : ''}${topicId ? ` · ${selectedTopicTitle || 'Selected topic'}` : ''}`
                : 'Master medical concepts with spaced repetition.'}
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          onClick={() => {
            void refreshCards();
            void refreshUnitDecks();
          }}
        >
          <RefreshCw className="h-4 w-4 mr-2" />
          Refresh reviews
        </Button>
      </div>

      {statsError && (
        <div role="alert" className="mb-6 flex flex-col gap-3 rounded-lg border border-destructive/40 p-4 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
          <span>{statsError.message}</span>
          <Button className="min-h-11 w-full sm:w-auto" variant="outline" size="sm" onClick={() => void refreshCards()}>
            Try again
          </Button>
        </div>
      )}
      {isTopicError && (
        <div role="alert" className="mb-6 flex flex-col gap-3 rounded-lg border border-destructive/40 p-4 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
          <span>The selected topic name could not be loaded. Your review queue remains filtered to that topic.</span>
          <Button variant="outline" size="sm" className="min-h-11 w-full sm:w-auto" onClick={() => void refetchTopic()}>
            Try again
          </Button>
        </div>
      )}

      {/* Stats Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Due for Review</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center">
              <Clock className="h-8 w-8 text-orange-500 mr-3" />
              <div className="text-3xl font-bold">{stats?.due ?? '—'}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Cards with 30+ days between reviews</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center">
              <CheckCircle2 className="h-8 w-8 text-green-500 mr-3" />
              <div className="text-3xl font-bold">{stats?.mastered ?? '—'}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Average time between reviews</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center">
              <Brain className="h-8 w-8 text-blue-500 mr-3" />
              <div className="text-3xl font-bold">
                {typeof stats?.averageInterval === 'number'
                  ? `${stats.averageInterval.toFixed(1)} days`
                  : '—'}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Deck Selection */}
      <h2 className="text-xl font-semibold mb-4">Your Collections</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <Card className="border-blue-100 bg-blue-50/30 transition-shadow hover:shadow-md">
          <CardHeader>
            <CardTitle className="flex justify-between items-center">
              <span>{courseId || unitId || topicId ? 'Cards in selected scope' : 'All Medical Cards'}</span>
              <span className="bg-blue-100 text-blue-800 text-xs px-2 py-1 rounded-full">
                {stats?.totalCards ?? '—'} cards
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground dark:text-muted-foreground mb-4">
              {courseId || unitId || topicId
                ? 'Review due cards from the selected course, unit, or topic.'
                : 'Review cards from your courses and saved questions in one queue.'}
            </p>
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground mb-1">
                <span>30+ days between reviews</span>
                <span>
                  {stats?.totalCards && stats.mastered !== null
                    ? `${Math.round((stats.mastered / stats.totalCards) * 100)}%`
                    : '—'}
                </span>
              </div>
              <Progress
                value={
                  stats?.totalCards && stats.mastered !== null
                    ? (stats.mastered / stats.totalCards) * 100
                    : 0
                }
                className="h-2"
              />
            </div>
          </CardContent>
          <CardFooter>
            <Button
              className="min-h-11 w-full"
              disabled={Boolean(
                user &&
                  (stats?.due === null ||
                    stats?.due === undefined ||
                    stats.due === 0),
              )}
              onClick={() => {
                if (user) {
                  reviewScopeQuery();
                  return;
                }
                const query = searchParams.toString();
                void signIn(undefined, {
                  callbackUrl: `/flashcards${query ? `?${query}` : ''}`,
                });
              }}
            >
              {!user
                ? 'Sign in to review'
                : stats?.due === null || stats?.due === undefined
                  ? 'Statistics unavailable'
                : stats.due > 0
                  ? 'Review due cards'
                  : stats.totalCards > 0
                    ? 'All caught up'
                    : 'No cards yet'}
            </Button>
          </CardFooter>
        </Card>

        {isLoadingUnitDecks ? (
          <div role="status" className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            Loading your enrolled-unit decks…
          </div>
        ) : unitDecksError ? (
          <div role="alert" className="rounded-lg border border-destructive/40 p-6 text-sm text-destructive">
            <p>{unitDecksError instanceof Error ? unitDecksError.message : 'Unit decks could not be loaded.'}</p>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => void refreshUnitDecks()}>
              Try again
            </Button>
          </div>
        ) : unitDecks.length > 0 ? (
          unitDecks.map(deck => {
            const reviewUrl =
              `/flashcards/all?courseId=${encodeURIComponent(deck.courseId)}` +
              `&unitId=${encodeURIComponent(deck.unitId)}` +
              (topicId ? `&topicId=${encodeURIComponent(topicId)}` : '') +
              `&courseTitle=${encodeURIComponent(deck.courseTitle)}` +
              `&unitTitle=${encodeURIComponent(deck.unitTitle)}` +
              (selectedTopicTitle ? `&topicTitle=${encodeURIComponent(selectedTopicTitle)}` : '') +
              (sourceReturnLink
                ? `&returnTo=${encodeURIComponent(sourceReturnLink.href)}`
                : '');
            const unitUrl =
              `/courses/${encodeURIComponent(deck.courseId)}` +
              `/units/${encodeURIComponent(deck.unitId)}` +
              (topicId ? `?topicId=${encodeURIComponent(topicId)}` : '');

            return (
              <Card key={`${deck.courseId}:${deck.unitId}`} className="flex flex-col">
                <CardHeader>
                  <CardTitle className="flex items-start justify-between gap-3 text-base">
                    <span>{deck.unitTitle}</span>
                    <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                      {deck.stats.totalCards} cards
                    </span>
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">{deck.courseTitle}</p>
                </CardHeader>
                <CardContent className="flex-1 space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {deck.stats.dueToday > 0
                      ? `${deck.stats.dueToday} card${deck.stats.dueToday === 1 ? '' : 's'} due for review`
                      : deck.stats.totalCards > 0
                        ? 'No cards are due right now.'
                        : 'Take this unit’s assessment or save questions to build your deck.'}
                  </p>
                  {deck.stats.totalCards > 0 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Long interval (30+ days)</span>
                        <span>
                          {Math.round((deck.stats.mastered / deck.stats.totalCards) * 100)}%
                        </span>
                      </div>
                      <Progress
                        value={(deck.stats.mastered / deck.stats.totalCards) * 100}
                        className="h-2"
                      />
                    </div>
                  )}
                </CardContent>
                <CardFooter>
                  {deck.stats.dueToday > 0 ? (
                    <Button className="min-h-11 w-full" onClick={() => router.push(reviewUrl)}>
                      <BookOpen className="mr-2 h-4 w-4" />
                      Review {deck.stats.dueToday} due
                    </Button>
                  ) : deck.stats.totalCards > 0 ? (
                    <Button className="min-h-11 w-full" variant="outline" disabled>
                      All caught up
                    </Button>
                  ) : (
                    <Button className="min-h-11 w-full" variant="outline" onClick={() => router.push(unitUrl)}>
                      Open unit
                    </Button>
                  )}
                </CardFooter>
              </Card>
            );
          })
        ) : user ? (
          <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            {topicId
              ? 'No flashcards are linked to this topic in your enrolled units yet.'
              : unitId
                ? 'This unit is not active in your account yet. Choose it from its course to add it to your decks.'
                : courseId
                  ? 'No active units in this course yet. Choose a unit to start learning.'
                  : 'No active units yet. Choose a unit in a course to see its flashcard deck here.'}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            Sign in to see flashcard decks for your enrolled units.
          </div>
        )}
      </div>
    </div>
  );
}
