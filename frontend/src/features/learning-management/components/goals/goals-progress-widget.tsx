'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Target,
  Calendar,
  Flame,
  ChevronRight,
  AlertCircle,
  CheckCircle,
  Clock,
} from 'lucide-react';
import { LearningGoal } from '@/shared/types/learningGoalsInterface';
import { apiService } from '@/features/auth/services/apiClient';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { daysUntilDateOnly } from '@/shared/utils/date-only';

export const GoalsProgressWidget: React.FC = () => {
  const { user } = useAuthStore();
  const [goals, setGoals] = useState<LearningGoal[]>([]);
  const [loading, setLoading] = useState(true);
  const [goalsError, setGoalsError] = useState(false);

  useEffect(() => {
    if (!user?.id) {
      setLoading(false);
      setGoals([]);
      setGoalsError(false);
      return;
    }
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      await fetchGoals();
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
            .sort((left, right) => {
              const urgency = (goal: LearningGoal) => {
                if (goal.status === 'blocked') return 0;
                const daysLeft = goal.targetDate ? daysUntilDateOnly(goal.targetDate) : null;
                if (daysLeft !== null && daysLeft < 0) return 1;
                if (daysLeft !== null && daysLeft <= 7) return 2;
                return 3;
              };
              const priorityDifference = urgency(left) - urgency(right);
              if (priorityDifference !== 0) return priorityDifference;
              const leftDue = left.targetDate ? daysUntilDateOnly(left.targetDate) : null;
              const rightDue = right.targetDate ? daysUntilDateOnly(right.targetDate) : null;
              if (leftDue === null && rightDue === null) return 0;
              if (leftDue === null) return 1;
              if (rightDue === null) return -1;
              return leftDue - rightDue;
            })
            .slice(0, 1),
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
      <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm">
        <div className="mb-4 flex items-center space-x-3">
          <div className="rounded-lg bg-green-100 p-2 dark:bg-green-950/50">
            <Target className="h-5 w-5 text-green-600 dark:text-green-400" />
          </div>
          <h3 className="text-base font-semibold text-foreground sm:text-lg">Goal focus</h3>
        </div>
        <div className="animate-pulse">
          <div className="h-16 rounded-lg bg-muted" />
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
          <h3 className="text-base font-semibold text-foreground sm:text-lg">Goal focus</h3>
        </div>
        <Link
          href="/study-planner/goals"
          className="flex min-h-10 items-center gap-1 text-sm font-medium text-green-600 hover:text-green-700 dark:text-green-400 dark:hover:text-green-300"
        >
          <span>{goals.length > 0 ? 'All goals' : 'Manage goals'}</span>
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>

      {goals.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-muted/40 px-4 py-3">
          <p className="text-sm text-muted-foreground">
            {goalsError ? 'Could not load your goal right now.' : 'No active goal yet'}
          </p>
          <Link
            href="/study-planner/goals"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-green-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-green-700"
          >
            <Target aria-hidden="true" className="h-4 w-4" />
            <span>{goalsError ? 'Open goals' : 'Create goal'}</span>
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

        </div>
      )}
    </div>
  );
};
