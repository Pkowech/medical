import { useState, useEffect, useCallback, useRef } from 'react';
import {
  flashcardApi,
  type CardStats,
  type UserFlashcardProgress,
} from '../services/flashcardApi';

export function useSpacedRepetition(
  userId: string,
  filters: { courseId?: string; unitId?: string; topicId?: string } = {},
) {
  const { courseId, unitId, topicId } = filters;
  const [dueCards, setDueCards] = useState<UserFlashcardProgress[]>([]);
  const [currentCard, setCurrentCard] = useState<UserFlashcardProgress | null>(null);
  const [stats, setStats] = useState<CardStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const pendingReview = useRef<{
    cardId: string;
    quality: number;
    idempotencyKey: string;
  } | null>(null);
  const sessionRef = useRef<{
    id: string;
    scope: string;
    shownCardIds: Set<string>;
    cardsReviewed: number;
    completed: boolean;
  } | null>(null);
  const sessionStarting = useRef<Promise<string> | null>(null);
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const scopeKey = `${userId}:${courseId ?? ''}:${unitId ?? ''}:${topicId ?? ''}`;

  const ensureReviewSession = useCallback(async (): Promise<string> => {
    if (
      sessionRef.current?.scope === scopeKey &&
      !sessionRef.current.completed
    ) {
      return sessionRef.current.id;
    }
    if (sessionRef.current?.scope === scopeKey) {
      sessionRef.current = null;
    }
    if (sessionStarting.current) return sessionStarting.current;
    const starting = flashcardApi
      .startReviewSession(userId, { courseId, unitId, topicId })
      .then(({ id }) => {
        sessionRef.current = {
          id,
          scope: scopeKey,
          shownCardIds: new Set(),
          cardsReviewed: 0,
          completed: false,
        };
        setSessionCompleted(false);
        return id;
      })
      .finally(() => {
        sessionStarting.current = null;
      });
    sessionStarting.current = starting;
    return starting;
  }, [courseId, scopeKey, topicId, unitId, userId]);

  const finishSession = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || session.completed) return true;
    try {
      await flashcardApi.completeReviewSession(session.id, {
        cardsShown: session.shownCardIds.size,
        cardsReviewed: session.cardsReviewed,
      });
      session.completed = true;
      setSessionCompleted(true);
      return true;
    } catch (err) {
      setError(
        err instanceof Error
          ? err
          : new Error('Failed to complete review session'),
      );
      return false;
    }
  }, []);

  useEffect(() => {
    const session = sessionRef.current;
    if (session && session.scope !== scopeKey && !session.completed) {
      void flashcardApi.completeReviewSession(session.id, {
        cardsShown: session.shownCardIds.size,
        cardsReviewed: session.cardsReviewed,
      }).catch((err: unknown) => {
        setError(
          err instanceof Error
            ? err
            : new Error('Failed to complete the previous review session'),
        );
      });
    }
    if (session?.scope !== scopeKey) {
      sessionRef.current = null;
      sessionStarting.current = null;
      setSessionCompleted(false);
    }
  }, [scopeKey]);

  const loadDueCards = useCallback(async () => {
    if (!userId) {
      setDueCards([]);
      setCurrentCard(null);
      setStats(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      await ensureReviewSession();
      const [cards, cardStats] = await Promise.all([
        flashcardApi.getDueCards(userId, { courseId, unitId, topicId }),
        flashcardApi.getCardStats(userId, { courseId, unitId, topicId }),
      ]);
      setDueCards(cards);
      setCurrentCard(cards[0] ?? null);
      setStats(cardStats);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load review cards'));
    } finally {
      setIsLoading(false);
    }
  }, [courseId, ensureReviewSession, topicId, unitId, userId]);

  useEffect(() => {
    void loadDueCards();
  }, [loadDueCards]);

  useEffect(() => {
    if (currentCard && sessionRef.current?.scope === scopeKey) {
      sessionRef.current.shownCardIds.add(currentCard.id);
    }
  }, [currentCard, scopeKey]);

  useEffect(() => {
    if (!isLoading && !error && userId && !currentCard) {
      void finishSession();
    }
  }, [currentCard, error, finishSession, isLoading, userId]);

  const rateCard = useCallback(async (quality: number): Promise<boolean> => {
    if (!currentCard || sessionCompleted) return false;

    setError(null);
    if (
      pendingReview.current?.cardId !== currentCard.id ||
      pendingReview.current.quality !== quality
    ) {
      pendingReview.current = {
        cardId: currentCard.id,
        quality,
        idempotencyKey: crypto.randomUUID(),
      };
    }

    try {
      await ensureReviewSession();
      await flashcardApi.updateCard(
        currentCard.id,
        quality,
        pendingReview.current.idempotencyKey,
      );
      if (sessionRef.current?.scope === scopeKey) {
        sessionRef.current.cardsReviewed += 1;
      }
      await loadDueCards();
      pendingReview.current = null;
      return true;
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to update review card'));
      return false;
    }
  }, [
    currentCard,
    ensureReviewSession,
    loadDueCards,
    scopeKey,
    sessionCompleted,
  ]);

  const createCard = useCallback(async (questionId: string) => {
    if (!userId) return;

    setError(null);
    try {
      await flashcardApi.createFlashcard(userId, { questionId });
      await loadDueCards();
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to create review card'));
    }
  }, [loadDueCards, userId]);

  return {
    dueCards,
    currentCard,
    stats,
    isLoading,
    error,
    rateCard,
    createCard,
    refreshCards: loadDueCards,
    finishSession,
    sessionCompleted,
  };
}
