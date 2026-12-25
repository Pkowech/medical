import api from '../../auth/services/apiClient';

// SM-2 Algorithm Spaced Repetition Card
export interface SM2Card {
  easeFactor: number;
  interval: number;
  repetitions: number;
  correctStreak: number;
  lastReviewDate?: Date;
  nextReviewDate: Date;
}

// Flashcard with user progress tracking
export interface Flashcard {
  id: string;
  front: string;
  back: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  tags?: string[];
  hints?: string[];
  questionId?: string;
}

export interface UserFlashcardProgress {
  id: string;
  userId: string;
  flashcardId: string;
  easeFactor: number;
  interval: number;
  repetitions: number;
  correctStreak: number;
  nextReview: string | Date;
  lastReview?: string | Date | null;
  updatedAt?: string | Date;
  flashcard: Flashcard;
}

export interface ScheduledReview {
  date: string;
  title: string;
  description: string;
  count: number;
  courseId: string | null;
  unitId: string | null;
  topicId: string | null;
}

export interface CardStats {
  totalCards: number;
  dueToday: number;
  mastered: number;
  notMastered: number;
  avgEaseFactor: number | null;
  total: number;
  due: number;
  upcoming: number;
  averageInterval: number | null;
}

export interface DueFlashcardPage {
  items: UserFlashcardProgress[];
  nextCursor: string | null;
}

export interface FlashcardDeckStats {
  courseId: string;
  unitId: string;
  stats: CardStats;
}

export interface FlashcardReviewSession {
  id: string;
  status: 'active' | 'completed';
}

export interface FlashcardSchedulingSettings {
  algorithm: 'sm2' | 'fsrs';
  timeZone: string;
}

export interface HighRiskTopic {
  topicId: string;
  topicName: string;
  masteryLevel: number;
  dueCards: number;
}

class FlashcardApiService {
  async getReviewSettings(): Promise<FlashcardSchedulingSettings> {
    const response = await api.get('/flashcards/settings/me');
    return response.data as FlashcardSchedulingSettings;
  }

  async updateReviewSettings(
    settings: FlashcardSchedulingSettings
  ): Promise<FlashcardSchedulingSettings> {
    const response = await api.patch('/flashcards/settings/me', settings);
    return response.data as FlashcardSchedulingSettings;
  }

  async startReviewSession(
    filters: { courseId?: string; unitId?: string; topicId?: string } = {}
  ): Promise<FlashcardReviewSession> {
    const response = await api.post('/flashcards/sessions', {
      mode: 'due',
      ...filters,
    });
    return response.data as FlashcardReviewSession;
  }

  async completeReviewSession(sessionId: string): Promise<FlashcardReviewSession> {
    const response = await api.post(`/flashcards/sessions/${sessionId}/complete`);
    return response.data as FlashcardReviewSession;
  }

  async createFlashcard(
    dto: {
      front?: string;
      back?: string;
      questionId?: string;
      difficulty?: string;
      tags?: string[];
    }
  ): Promise<Flashcard> {
    const response = await api.post('/flashcards/create', dto);
    return response.data as Flashcard;
  }

  async getDueCards(
    filters: {
      courseId?: string;
      unitId?: string;
      topicId?: string;
      limit?: number;
      cursor?: string;
    } = {}
  ): Promise<DueFlashcardPage> {
    const params = new URLSearchParams();
    if (filters.courseId) params.set('courseId', filters.courseId);
    if (filters.unitId) params.set('unitId', filters.unitId);
    if (filters.topicId) params.set('topicId', filters.topicId);
    params.set('limit', String(filters.limit ?? 50));
    if (filters.cursor) params.set('cursor', filters.cursor);
    const query = params.toString();
    const response = await api.get<DueFlashcardPage>(
      `/flashcards/due/me${query ? `?${query}` : ''}`
    );
    return response.data;
  }

  async getScheduledReviews(
    userId: string,
    startDate: Date,
    endDate: Date,
    filters: { courseId?: string; unitId?: string; topicId?: string } = {}
  ): Promise<ScheduledReview[]> {
    const params = new URLSearchParams({
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    });
    if (filters.courseId) params.set('courseId', filters.courseId);
    if (filters.unitId) params.set('unitId', filters.unitId);
    if (filters.topicId) params.set('topicId', filters.topicId);
    const response = await api.get(`/flashcards/schedule/${userId}?${params.toString()}`);
    return response.data as ScheduledReview[];
  }

  async updateCard(
    cardId: string,
    quality: number,
    idempotencyKey = crypto.randomUUID()
  ): Promise<UserFlashcardProgress> {
    if (quality < 1 || quality > 5) {
      throw new Error('Quality must be between 1 and 5');
    }
    const response = await api.post(`/flashcards/update/${cardId}`, {
      quality,
      idempotencyKey,
    });
    return response.data as UserFlashcardProgress;
  }

  async getCardStats(
    filters: { courseId?: string; unitId?: string; topicId?: string } = {}
  ): Promise<CardStats> {
    const params = new URLSearchParams();
    if (filters.courseId) params.set('courseId', filters.courseId);
    if (filters.unitId) params.set('unitId', filters.unitId);
    if (filters.topicId) params.set('topicId', filters.topicId);
    const query = params.toString();
    const response = await api.get(`/flashcards/overview/me${query ? `?${query}` : ''}`);
    return response.data as CardStats;
  }

  async getDeckStats(
    scopes: Array<{ courseId: string; unitId: string }>,
    topicId?: string,
  ): Promise<FlashcardDeckStats[]> {
    const response = await api.post<FlashcardDeckStats[]>(
      '/flashcards/overview/me/decks',
      { scopes, ...(topicId ? { topicId } : {}) },
    );
    return response.data;
  }

  async getHighRiskTopics(userId: string): Promise<HighRiskTopic[]> {
    const response = await api.get(`/flashcards/high-risk-topics/${userId}`);
    return response.data as HighRiskTopic[];
  }
}

export const flashcardApi = new FlashcardApiService();
