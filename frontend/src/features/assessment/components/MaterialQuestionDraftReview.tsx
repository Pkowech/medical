'use client';

import { useState } from 'react';
import apiService from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

type MaterialQuestionDraft = {
  id: string;
  text: string;
  difficulty: string;
  explanation: string | null;
  options: Array<{ id: string; text: string; isCorrect: boolean }>;
};

interface DraftResponse {
  createdCount: number;
}

export function MaterialQuestionDraftReview() {
  const [unitId, setUnitId] = useState('');
  const [drafts, setDrafts] = useState<MaterialQuestionDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const loadDrafts = async () => {
    const id = unitId.trim();
    if (!id) {
      setError('Enter a unit ID.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setStatus(null);
    try {
      const response = await apiService.get<MaterialQuestionDraft[]>(
        `/quizzes/unit/${encodeURIComponent(id)}/material-question-drafts`
      );
      setDrafts(response.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Draft questions could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  };

  const generateDrafts = async () => {
    const id = unitId.trim();
    if (!id || isLoading) {
      if (!id) setError('Enter a unit ID.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setStatus(null);
    try {
      const response = await apiService.post<DraftResponse>(
        `/quizzes/unit/${encodeURIComponent(id)}/material-question-drafts`
      );
      setStatus(
        response.data.createdCount
          ? `${response.data.createdCount} draft question(s) created. Review each before approval.`
          : 'No new drafts were needed.'
      );
      const draftsResponse = await apiService.get<MaterialQuestionDraft[]>(
        `/quizzes/unit/${encodeURIComponent(id)}/material-question-drafts`
      );
      setDrafts(draftsResponse.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Draft questions could not be generated.');
    } finally {
      setIsLoading(false);
    }
  };

  const reviewDraft = async (questionId: string, decision: 'approve' | 'reject') => {
    if (reviewingId) return;
    setReviewingId(questionId);
    setError(null);
    setStatus(null);
    try {
      await apiService.post(
        `/quizzes/question-drafts/${encodeURIComponent(questionId)}/${decision}`
      );
      await loadDrafts();
      setStatus(
        decision === 'approve'
          ? 'Question approved for the active question bank.'
          : 'Question draft rejected.'
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'The question draft could not be reviewed.'
      );
    } finally {
      setReviewingId(null);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="text-lg font-semibold">Material-generated question review</h2>
        <p className="text-sm text-muted-foreground">
          Generated items stay out of scored quizzes until an instructor verifies them and approves
          them.
        </p>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={event => {
          event.preventDefault();
          void loadDrafts();
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
          value={unitId}
          onChange={event => setUnitId(event.target.value)}
          placeholder="Unit ID"
          aria-label="Unit ID for material question drafts"
        />
        <Button type="submit" variant="outline" disabled={isLoading}>
          {isLoading ? 'Loading…' : 'Load drafts'}
        </Button>
        <Button type="button" onClick={() => void generateDrafts()} disabled={isLoading}>
          {isLoading ? 'Working…' : 'Generate drafts'}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}
      {drafts.length === 0 && !isLoading ? (
        <p className="text-sm text-muted-foreground">
          No pending material-generated questions for this unit.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {drafts.map(draft => (
            <li key={draft.id} className="space-y-3 py-4">
              <div>
                <p className="font-medium">{draft.text}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {draft.difficulty} · Review source accuracy and answer key before approving
                </p>
              </div>
              <ul className="space-y-1">
                {draft.options.map(option => (
                  <li
                    key={option.id}
                    className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-1.5 text-sm"
                  >
                    <span>{option.text}</span>
                    {option.isCorrect && (
                      <span className="shrink-0 text-xs font-medium text-green-700 dark:text-green-400">
                        Proposed answer
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {draft.explanation && (
                <p className="text-sm text-muted-foreground">{draft.explanation}</p>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={reviewingId !== null}
                  onClick={() => void reviewDraft(draft.id, 'approve')}
                >
                  {reviewingId === draft.id ? 'Saving…' : 'Approve'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={reviewingId !== null}
                  onClick={() => void reviewDraft(draft.id, 'reject')}
                >
                  Reject
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
