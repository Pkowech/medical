import { useCallback, useEffect, useState } from 'react';
import { useSpacedRepetition } from '@/features/assessment/hooks/useSpacedRepetition';
import { useSession } from 'next-auth/react';
import { Card } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { Progress } from '@/shared/components/ui/progress';
import { Alert, AlertDescription } from '@/shared/components/ui/alert';
import { ThumbsUp, Clock, CheckCircle2, RotateCcw } from 'lucide-react';
import {
  flashcardApi,
  type FlashcardSchedulingSettings,
} from '@/features/assessment/services/flashcardApi';

interface SpacedRepetitionReviewProps {
  questionId?: string;
  question?: string;
  answer?: string;
  courseId?: string;
  unitId?: string;
  topicId?: string;
}

export function SpacedRepetitionReview({
  questionId: _questionId,
  question: propQuestion,
  answer: propAnswer,
  courseId,
  unitId,
  topicId,
}: SpacedRepetitionReviewProps) {
  const { data: session } = useSession();
  const userId = session?.user?.id || '';
  const {
    currentCard,
    stats,
    isLoading,
    error,
    rateCard,
    refreshCards,
    finishSession,
    sessionCompleted,
  } = useSpacedRepetition(
    userId,
    { courseId, unitId, topicId },
  );

  const [showAnswer, setShowAnswer] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [schedulingSettings, setSchedulingSettings] =
    useState<FlashcardSchedulingSettings>({
      algorithm: 'sm2',
      timeZone: 'Africa/Nairobi',
    });
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void flashcardApi
      .getReviewSettings()
      .then((settings) => {
        if (active) setSchedulingSettings(settings);
      })
      .catch((settingsLoadError: unknown) => {
        if (active) {
          setSettingsError(
            settingsLoadError instanceof Error
              ? settingsLoadError.message
              : 'Failed to load review settings',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const saveSchedulingSettings = useCallback(async () => {
    setIsSavingSettings(true);
    setSettingsError(null);
    try {
      setSchedulingSettings(
        await flashcardApi.updateReviewSettings(schedulingSettings),
      );
    } catch (settingsSaveError) {
      setSettingsError(
        settingsSaveError instanceof Error
          ? settingsSaveError.message
          : 'Failed to save review settings',
      );
    } finally {
      setIsSavingSettings(false);
    }
  }, [schedulingSettings]);

  const displayQuestion = propQuestion || currentCard?.flashcard.front || 'Loading card content...';
  const displayAnswer = propAnswer || currentCard?.flashcard.back || 'No answer available.';

  const submitRating = useCallback(async (quality: number) => {
    setIsSubmitting(true);
    try {
      if (await rateCard(quality)) setShowAnswer(false);
    } finally {
      setIsSubmitting(false);
    }
  }, [rateCard]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest(
            'input, textarea, select, button, summary, a, [contenteditable="true"], [role="textbox"]',
          ))
      ) {
        return;
      }
      if (!showAnswer && (event.code === 'Space' || event.key === 'Enter')) {
        event.preventDefault();
        setShowAnswer(true);
        return;
      }
      if (showAnswer && !isSubmitting) {
        const qualityByKey: Record<string, number> = {
          '1': 1,
          '2': 3,
          '3': 4,
          '4': 5,
        };
        const quality = qualityByKey[event.key];
        if (quality) {
          event.preventDefault();
          void submitRating(quality);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, showAnswer, submitRating]);

  if (isLoading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-8 bg-secondary rounded w-1/4"></div>
        <div className="h-32 bg-secondary rounded"></div>
        <div className="h-8 bg-secondary rounded w-1/2"></div>
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span>{error.message}</span>
          <Button type="button" variant="outline" size="sm" className="min-h-11 w-full sm:w-auto" onClick={() => void refreshCards()}>
            Retry
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (!currentCard || sessionCompleted) {
    return (
      <div className="space-y-6">
        {renderSchedulingSettings()}
        <div className="text-center py-8">
          <CheckCircle2 className="h-12 w-12 text-green-500 mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">
            {sessionCompleted ? 'Review session complete' : 'No cards due for review!'}
          </h3>
          <p className="text-muted-foreground">
            {stats?.upcoming ? `${stats.upcoming} cards coming up soon` : 'All caught up!'}
          </p>
          {sessionCompleted && (
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-11"
              onClick={() => void refreshCards()}
            >
              Start another session
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {renderSchedulingSettings()}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="text-sm font-medium text-muted-foreground">Due queue</h3>
          <div className="flex items-center space-x-2">
            <Progress
              value={(stats?.total ? (stats.due / stats.total) : 0) * 100}
              className="w-28 max-w-[45vw] sm:w-32"
            />
            <span className="text-sm text-muted-foreground">
              {stats?.total ? `${stats.due} due / ${stats.total}` : '0/0'}
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-sm font-medium text-muted-foreground">Due date</div>
          <div className="flex items-center space-x-1 text-sm text-muted-foreground">
            <Clock className="h-4 w-4" />
            <span>{new Date(currentCard.nextReview).toLocaleDateString()}</span>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          disabled={sessionCompleted}
          onClick={() => void finishSession()}
        >
          Finish session
        </Button>
      </div>

      <Card
        className={`flex min-h-[260px] min-w-0 flex-col items-center justify-center p-4 text-center shadow-inner transition-colors sm:min-h-[300px] sm:p-8 ${
          showAnswer ? '' : 'cursor-pointer hover:bg-background dark:hover:bg-card/50'
        }`}
        role={showAnswer ? undefined : 'button'}
        tabIndex={showAnswer ? -1 : 0}
        aria-expanded={showAnswer}
        aria-label={showAnswer ? undefined : 'Reveal flashcard answer'}
        onClick={() => !showAnswer && setShowAnswer(true)}
        onKeyDown={event => {
          if (!showAnswer && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            setShowAnswer(true);
          }
        }}
      >
        <div className="space-y-6 w-full">
          <div className="space-y-4">
            <h2 className="break-words text-xl font-bold leading-relaxed text-foreground dark:text-foreground sm:text-2xl [overflow-wrap:anywhere]">
              {displayQuestion}
            </h2>
          </div>

          {showAnswer ? (
            <div className="space-y-8 mt-8 animate-in fade-in slide-in-from-bottom-4 duration-300">
              <div className="p-6 bg-blue-50 dark:bg-blue-900/20 rounded-xl border border-blue-100 dark:border-blue-800/50">
                <p className="break-words text-base font-medium text-muted-foreground dark:text-muted-foreground sm:text-lg [overflow-wrap:anywhere]">
                  {displayAnswer}
                </p>
              </div>

              <div className="grid w-full grid-cols-2 justify-center gap-2 sm:flex sm:flex-wrap sm:gap-3">
                <Button
                  variant="outline"
                  className="min-h-11 w-full px-2 border-red-200 hover:bg-red-50 hover:text-red-700 dark:border-red-900/50 dark:hover:bg-red-900/20 sm:w-auto sm:px-8"
                  disabled={isSubmitting}
                  onClick={(e) => {
                    e.stopPropagation();
                    void submitRating(1);
                  }}
                >
                  <RotateCcw className="h-4 w-4 mr-2" />
                  Again (1)
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 w-full px-2 border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:border-blue-900/50 dark:hover:bg-blue-900/20 sm:w-auto sm:px-8"
                  disabled={isSubmitting}
                  onClick={(e) => {
                    e.stopPropagation();
                    void submitRating(3);
                  }}
                >
                  <ThumbsUp className="h-4 w-4 mr-2" />
                  Hard (3)
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 w-full px-2 border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:border-blue-900/50 dark:hover:bg-blue-900/20 sm:w-auto sm:px-8"
                  disabled={isSubmitting}
                  onClick={(e) => {
                    e.stopPropagation();
                    void submitRating(4);
                  }}
                >
                  <ThumbsUp className="h-4 w-4 mr-2" />
                  Good (4)
                </Button>
                <Button
                  className="min-h-11 w-full px-2 bg-green-600 hover:bg-green-700 text-white shadow-lg sm:w-auto sm:px-10"
                  disabled={isSubmitting}
                  onClick={(e) => {
                    e.stopPropagation();
                    void submitRating(5);
                  }}
                >
                  <CheckCircle2 className="h-4 w-4 mr-2" />
                  Easy (5)
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-12 text-muted-foreground text-sm animate-pulse">
              Click or press space to reveal answer
            </div>
          )}
        </div>
      </Card>
    </div>
  );

  function renderSchedulingSettings() {
    return (
      <Card className="p-4">
        <details>
          <summary className="min-h-11 cursor-pointer font-medium">
            Review scheduling
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {schedulingSettings.algorithm.toUpperCase()} · {schedulingSettings.timeZone}
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              Choose an algorithm and the time zone used for due dates.
            </p>
            <p className="text-sm text-muted-foreground">
              Switching algorithms changes future intervals; review history remains, but model-specific scheduling memory does not.
            </p>
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
              <label className="space-y-1 text-sm">
                <span>Algorithm</span>
                <select
                  className="h-11 w-full rounded-md border bg-background px-3"
                  value={schedulingSettings.algorithm}
                  onChange={(event) =>
                    setSchedulingSettings((settings) => ({
                      ...settings,
                      algorithm: event.target.value as 'sm2' | 'fsrs',
                    }))
                  }
                >
                  <option value="sm2">SM-2</option>
                  <option value="fsrs">FSRS</option>
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span>Time zone (IANA)</span>
                <input
                  className="h-11 w-full rounded-md border bg-background px-3"
                  value={schedulingSettings.timeZone}
                  maxLength={100}
                  onChange={(event) =>
                    setSchedulingSettings((settings) => ({
                      ...settings,
                      timeZone: event.target.value,
                    }))
                  }
                  placeholder="Africa/Nairobi"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={isSavingSettings || !schedulingSettings.timeZone.trim()}
                onClick={() => void saveSchedulingSettings()}
              >
                {isSavingSettings ? 'Saving…' : 'Save settings'}
              </Button>
            </div>
            {settingsError && (
              <p role="alert" className="text-sm text-destructive">
                {settingsError}
              </p>
            )}
          </div>
        </details>
      </Card>
    );
  }
}
