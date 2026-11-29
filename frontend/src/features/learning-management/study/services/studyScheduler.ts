import { UserFlashcardProgress } from '@/features/assessment/services/flashcardApi';

export interface StudySchedule {
  date: Date;
  cardsDue: number;
  estimatedTime: number; // in minutes
  priority: 'high' | 'medium' | 'low';
}

export class StudyScheduler {
  private static readonly HIGH_PRIORITY_THRESHOLD = 10;
  private static readonly MEDIUM_PRIORITY_THRESHOLD = 5;
  private static readonly AVG_TIME_PER_CARD = 2; // minutes

  static generateSchedule(cards: UserFlashcardProgress[], days: number = 7): StudySchedule[] {
    const schedule: StudySchedule[] = [];
    const now = new Date();
    const safeDays = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 7;
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    for (let i = 0; i < safeDays; i++) {
      const date = new Date(startOfToday);
      date.setDate(startOfToday.getDate() + i);
      const endOfDay = new Date(date);
      endOfDay.setHours(23, 59, 59, 999);

      const cardsDue = cards.filter(card => {
        const nextReview = new Date(card.nextReview);
        if (Number.isNaN(nextReview.getTime())) return false;
        if (i === 0) return nextReview <= endOfDay;
        return nextReview >= date && nextReview <= endOfDay;
      }).length;

      if (cardsDue > 0) {
        const estimatedTime = cardsDue * this.AVG_TIME_PER_CARD;
        const priority = this.calculatePriority(cardsDue);

        schedule.push({
          date,
          cardsDue,
          estimatedTime,
          priority,
        });
      }
    }

    return schedule;
  }

  static calculateOptimalStudyTime(cards: UserFlashcardProgress[]): {
    bestTime: Date;
    cardsDue: number;
  } {
    const now = new Date();
    now.setSeconds(0, 0);
    let bestTime = new Date(now);
    let maxCardsDue = 0;

    // Check next 24 hours in 1-hour intervals
    for (let i = 0; i < 24; i++) {
      const checkTime = new Date(now);
      checkTime.setHours(checkTime.getHours() + i);

      const cardsDue = cards.filter(card => {
        const nextReview = new Date(card.nextReview);
        if (Number.isNaN(nextReview.getTime())) return false;
        return nextReview <= checkTime;
      }).length;

      if (cardsDue > maxCardsDue) {
        maxCardsDue = cardsDue;
        bestTime = new Date(checkTime);
      }
    }

    return { bestTime, cardsDue: maxCardsDue };
  }

  static getStudyRecommendations(cards: UserFlashcardProgress[]): string[] {
    const recommendations: string[] = [];
    const { bestTime, cardsDue } = this.calculateOptimalStudyTime(cards);

    if (cardsDue > 0) {
      recommendations.push(
        `Best time to study: ${bestTime.toLocaleTimeString()} (${cardsDue} cards due)`
      );
    }

    const schedule = this.generateSchedule(cards, 3);
    const highPriorityDays = schedule.filter(s => s.priority === 'high').length;

    if (highPriorityDays > 0) {
      recommendations.push(`${highPriorityDays} high-priority study sessions in the next 3 days`);
    }

    const totalCardsDue = cards.filter(card => {
      const nextReview = new Date(card.nextReview);
      return !Number.isNaN(nextReview.getTime()) && nextReview <= new Date();
    }).length;
    if (totalCardsDue > 20) {
      recommendations.push(
        `Consider breaking your study session into smaller chunks (${totalCardsDue} cards due)`
      );
    }

    return recommendations;
  }

  private static calculatePriority(cardsDue: number): 'high' | 'medium' | 'low' {
    if (cardsDue >= this.HIGH_PRIORITY_THRESHOLD) {
      return 'high';
    } else if (cardsDue >= this.MEDIUM_PRIORITY_THRESHOLD) {
      return 'medium';
    }
    return 'low';
  }
}
