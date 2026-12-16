'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Target,
  TrendingUp,
  Calendar,
  Flame,
  ChevronRight,
  AlertCircle,
  CheckCircle,
  Clock,
} from 'lucide-react';
import { LearningGoal, GoalAnalytics } from '@/shared/types/learningGoalsInterface';
import { apiService } from '@/features/auth/services/apiClient';
import progressService from '../../services/progressService';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { daysUntilDateOnly } from '@/shared/utils/date-only';

export const GoalsProgressWidget: React.FC = () => {
  const { user } = useAuthStore();
  const [goals, setGoals] = useState<LearningGoal[]>([]);
  const [analytics, setAnalytics] = useState<GoalAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [goalsError, setGoalsError] = useState(false);
  const [analyticsError, setAnalyticsError] = useState(false);

  useEffect(() => {
    if (!user?.id) {
      setLoading(false);
      setGoals([]);
      setAnalytics(null);
      setGoalsError(false);
      setAnalyticsError(false);
      return;
    }
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      await Promise.all([
        fetchGoals().finally(() => undefined),
        fetchAnalytics(),
      ]);
      if (!cancelled) setLoading(false);
    };
    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const fetchGoals = async () => {
    try {
      const response = await apiService.get<LearningGoal[]>(`/learning-goals`);
      if (response.success && Array.isArray(response.data)) {
        setGoals(
          response.data
            .filter(goal => ['active', 'planned', 'blocked'].includes(goal.status))
            .slice(0, 3),
        );
        setGoalsError(false);
      } else {
        setGoals([]);
        setGoalsError(true);
      }
    } catch (error) {
      console.error('Error fetching goals:', error);
      setGoals([]);
      setGoalsError(true);
    }
  };

  const fetchAnalytics = async () => {
    try {
      const [analyticsApiResponse, streakData] = await Promise.all([
        apiService.get<GoalAnalytics>(`/learning-goals/stats/overview`),
        user?.id ? progressService.getUserStreaks(user.id) : Promise.resolve(null),
      ]);

      let baseAnalytics: Partial<GoalAnalytics> = {};
      if (analyticsApiResponse.success && analyticsApiResponse.data) {
        baseAnalytics = analyticsApiResponse.data;
      }

      const requiredMetrics = [
        baseAnalytics.totalGoals,
        baseAnalytics.activeGoals,
        baseAnalytics.completedGoals,
        baseAnalytics.overdueGoals,
        baseAnalytics.completionRate,
      ];
      if (requiredMetrics.some(metric => typeof metric !== 'number')) {
        setAnalytics(null);
        setAnalyticsError(true);
        return;
      }

      const enrichedAnalytics: GoalAnalytics = {
        totalGoals: baseAnalytics.totalGoals as number,
        activeGoals: baseAnalytics.activeGoals as number,
        completedGoals: baseAnalytics.completedGoals as number,
        overdueGoals: baseAnalytics.overdueGoals as number,
        completionRate: baseAnalytics.completionRate as number,
        averageCompletionTimeDays: baseAnalytics.averageCompletionTimeDays ?? 0,
        goalsByCategory: baseAnalytics.goalsByCategory ?? {},
        goalsByPriority: baseAnalytics.goalsByPriority ?? {},
        streakData: {
          currentStreak: streakData?.currentStreak ?? baseAnalytics.streakData?.currentStreak ?? 0,
          longestStreak: streakData?.longestStreak ?? baseAnalytics.streakData?.longestStreak ?? 0,
        },
        upcomingDeadlines: baseAnalytics.upcomingDeadlines ?? [],
      };

      setAnalytics(enrichedAnalytics);
      setAnalyticsError(false);
    } catch (error) {
      console.error('Error fetching goal analytics:', error);
      setAnalytics(null);
      setAnalyticsError(true);
    }
  };

  const getPriorityColor = (priority: string | undefined | null) => {
    if (!priority || typeof priority !== 'string') {
      return 'text-muted-foreground bg-muted dark:bg-card dark:text-muted-foreground';
    }
    switch (priority.toLowerCase()) {
      case 'critical':
        return 'text-red-600 bg-red-100 dark:bg-red-950/50 dark:text-red-300';
      case 'high':
        return 'text-orange-600 bg-orange-100 dark:bg-orange-950/50 dark:text-orange-300';
      case 'medium':
        return 'text-yellow-600 bg-yellow-100 dark:bg-yellow-950/50 dark:text-yellow-300';
      case 'low':
        return 'text-green-600 bg-green-100 dark:bg-green-950/50 dark:text-green-300';
      default:
        return 'text-muted-foreground bg-muted dark:bg-card dark:text-muted-foreground';
    }
  };

  const formatDaysRemaining = (days: number | null) => {
    if (days === null) return 'Date unavailable';
    if (days < 0) return `${Math.abs(days)} days overdue`;
    if (days === 0) return 'Due today';
    if (days === 1) return 'Due tomorrow';
    if (days <= 7) return `${days} days left`;
    if (days <= 30) return `${Math.ceil(days / 7)} weeks left`;
    return `${Math.ceil(days / 30)} months left`;
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        <div className="mb-4 flex items-center space-x-3">
          <div className="rounded-lg bg-green-100 p-2 dark:bg-green-950/50">
            <Target className="h-5 w-5 text-green-600 dark:text-green-400" />
          </div>
          <h3 className="text-lg font-semibold text-foreground">Learning Goals</h3>
        </div>
        <div className="animate-pulse space-y-4">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-16 rounded-lg bg-muted"></div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="rounded-lg bg-green-100 p-2 dark:bg-green-950/50">
            <Target className="h-5 w-5 text-green-600 dark:text-green-400" />
          </div>
          <h3 className="text-lg font-semibold text-foreground">Learning Goals</h3>
        </div>
        {goals.length > 0 && (
          <Link
            href="/study-planner/goals"
            className="flex items-center space-x-1 text-sm font-medium text-green-600 hover:text-green-700 dark:text-green-400 dark:hover:text-green-300"
          >
            <span>View All</span>
            <ChevronRight className="w-4 h-4" />
          </Link>
        )}
      </div>

      {(analyticsError || goalsError) && (
        <div role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          Goal activity is temporarily unavailable. Metrics have not been estimated.
        </div>
      )}

      {/* Quick Stats */}
      {analytics && (
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-6 text-center">
          <div>
            <div className="text-2xl font-bold text-foreground">{analytics.activeGoals}</div>
            <div className="text-xs text-muted-foreground">Active Goals</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-foreground">
              {Math.round(analytics.completionRate)}%
            </div>
            <div className="text-xs text-muted-foreground">Completion Rate</div>
          </div>
        </div>
      )}

      {goals.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-muted/40 px-4 py-3">
          <p className="text-sm text-muted-foreground">No goals yet</p>
          <Link
            href="/study-planner/goals"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-green-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-green-700"
          >
            <Target aria-hidden="true" className="h-4 w-4" />
            <span>Create goal</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {goals.map(goal => {
            const daysRemaining = goal.targetDate
              ? daysUntilDateOnly(goal.targetDate)
              : null;
            const isOverdue = daysRemaining !== null && daysRemaining < 0;
            const isDueSoon =
              daysRemaining !== null &&
              daysRemaining <= 7 &&
              daysRemaining >= 0;

            return (
              <div
                key={goal.id}
                className="rounded-lg border border-border p-4 transition-all hover:border-green-300 hover:shadow-sm dark:hover:border-green-800"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
                      <h4 className="font-medium text-foreground">{goal.title}</h4>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs capitalize text-muted-foreground">
                        {goal.status}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2 text-sm text-muted-foreground">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${getPriorityColor(goal.priority)}`}
                      >
                        {goal.priority}
                      </span>
                      <span className="capitalize">
                        {typeof goal.category === 'string'
                          ? goal.category.replace(/_/g, ' ')
                          : 'Uncategorised'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2">
                    {goal.streakCount > 0 && (
                      <div className="flex items-center space-x-1 text-orange-600 dark:text-orange-400">
                        <Flame className="w-3 h-3" />
                        <span className="text-xs font-medium">{goal.streakCount}</span>
                      </div>
                    )}

                    {goal.status === 'completed' ? (
                      <CheckCircle className="w-5 h-5 text-green-600 dark:text-green-400" />
                    ) : isOverdue ? (
                      <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400" />
                    ) : isDueSoon ? (
                      <Clock className="w-5 h-5 text-orange-600 dark:text-orange-400" />
                    ) : (
                      <Target className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                    )}
                  </div>
                </div>

                <div className="mb-3">
                  <div className="mb-1 flex items-center justify-between text-sm text-muted-foreground">
                    <span>Progress</span>
                    <span>{Math.round(goal.progressPercentage)}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted">
                    <div
                      className={`h-2 rounded-full transition-all duration-300 dynamic-width ${
                        goal.status === 'completed' ? 'bg-green-600' : 'bg-blue-600'
                      }`}
                      style={{ '--width': `${goal.progressPercentage}%` } as React.CSSProperties} />
                  </div>
                </div>

                <div className="flex items-center justify-between text-sm">
                  <div className="text-muted-foreground">
                    <span className="font-medium">Target: </span>
                    {goal.targetCriteria?.targetValue || 0} {goal.targetCriteria?.unit || ''}
                  </div>

                  <div
                    className={`flex items-center space-x-1 ${
                      isOverdue
                        ? 'text-red-600 dark:text-red-400'
                        : isDueSoon
                          ? 'text-orange-600 dark:text-orange-400'
                          : 'text-muted-foreground'
                    }`}
                  >
                    <Calendar className="w-3 h-3" />
                    <span className="text-xs">{formatDaysRemaining(daysRemaining)}</span>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="border-t border-border pt-2">
            <Link
              href="/study-planner/goals"
              className="flex items-center justify-center space-x-2 py-2 text-sm font-medium text-green-600 hover:text-green-700 dark:text-green-400 dark:hover:text-green-300"
            >
              <TrendingUp className="w-4 h-4" />
              <span>Manage All Goals</span>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};