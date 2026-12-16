export interface LearningGoal {
  id: string;
  title: string;
  description: string;
  type: string;
  category: string;
  status: 'planned' | 'active' | 'paused' | 'completed' | 'cancelled' | 'abandoned' | 'expired' | 'blocked';
  priority: 'low' | 'medium' | 'high' | 'critical';
  targetCriteria: {
    type: string;
    targetValue: number | string;
    currentValue?: number | string;
    unit?: string;
    measurementMethod?: string;
  };
  startDate: string;
  targetDate?: string;
  completedAt?: string;
  progressPercentage: number;
  streakCount: number;
  milestones?: {
    id: string;
    title: string;
    targetValue: number;
    completed: boolean;
    targetDate: string;
    description?: string;
    order?: number;
  }[];
  smartCriteria?: SMARTSuggestions;
  reminderSettings?: {
    enabled: boolean;
    frequency: 'daily' | 'weekly' | 'custom';
    time?: string;
    timezone?: string;
    daysOfWeek?: number[];
    intervalDays?: number;
  };
  progressTracking?: {
    autoTracking: boolean;
    manualUpdates: boolean;
    dataSources: string[];
    updateFrequency: 'real_time' | 'daily' | 'weekly' | 'manual';
  };
  learningPath?: {
    id: string;
    title: string;
  };
  learningPathId?: string;
  courseId?: string;
  course?: {
    id: string;
    title: string;
  };
  dependsOnGoalId?: string;
  blockedReason?: string;
  dependsOn?: Partial<LearningGoal>;
  dependencies?: Partial<LearningGoal>[];
  metadata?: Record<string, unknown>;
}

export interface GoalAnalytics {
  totalGoals: number;
  activeGoals: number;
  plannedGoals?: number;
  completedGoals: number;
  overdueGoals: number;
  completionRate: number;
  averageCompletionTimeDays: number;
  goalsByCategory: { [key: string]: number };
  goalsByPriority: { [key: string]: number };
  streakData: {
    currentStreak?: number;
    longestStreak?: number;
  };
  upcomingDeadlines: {
    goalId: string;
    title: string;
    targetDate: string;
    daysRemaining: number;
  }[];
}

// Define the types for the recommended goal and the response
export interface RecommendedGoal {
  title: string;
  description: string;
  category: string;
  type: string;
  recommendationReason: string;
  recommendationSource: string;
  relatedId?: string;
}

export interface RecommendedGoalsResponse {
  recommendations: RecommendedGoal[];
}

export interface GoalCreationWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onGoalCreated: (status?: 'active' | 'planned') => void;
  initialData?: Partial<LearningGoal>;
}

export interface SMARTSuggestions {
  specific: string;
  measurable: string;
  achievable: string;
  relevant: string;
  timeBound: string;
}