'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, TrendingDown } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import {
  flashcardApi,
  type HighRiskTopic,
} from '@/features/assessment/services/flashcardApi';

export const SpacedRepetitionWidget: React.FC = () => {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const [highRiskTopics, setHighRiskTopics] = useState<HighRiskTopic[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHighRiskTopics = useCallback(async () => {
    if (status === 'loading') return;
    if (!userId) {
      setHighRiskTopics([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      setHighRiskTopics((await flashcardApi.getHighRiskTopics(userId)).slice(0, 5));
    } catch (fetchError) {
      console.error('Error fetching high-risk flashcard topics:', fetchError);
      setError('Topic insights could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  }, [status, userId]);

  useEffect(() => {
    void fetchHighRiskTopics();
  }, [fetchHighRiskTopics]);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TrendingDown aria-hidden="true" className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          Topics at risk
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Spaced-repetition insights for topics where your flashcard mastery may need attention.
        </p>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-3" role="status" aria-label="Loading topic insights">
            {[1, 2, 3].map(index => (
              <div key={index} className="h-16 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3" role="alert">
            <p className="flex items-center gap-2 text-sm text-destructive">
              <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
              {error}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchHighRiskTopics()}>
              Retry
            </Button>
          </div>
        ) : highRiskTopics.length === 0 ? (
          <p className="rounded-lg bg-muted/50 px-4 py-6 text-center text-sm text-muted-foreground">
            No at-risk flashcard topics right now.
          </p>
        ) : (
          <ul className="space-y-2">
            {highRiskTopics.map(topic => (
              <li key={topic.topicId} className="rounded-lg border border-border p-3">
                <p className="truncate text-sm font-medium text-foreground">{topic.topicName}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Mastery {Math.round(topic.masteryLevel * 100)}%
                  {topic.dueCards > 0 ? ` · ${topic.dueCards} due` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};
