'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Target,
  Plus,
  Calendar,
  Clock,
  CheckCircle,
  AlertCircle,
  Search,
  Edit,
  Trash2,
  Flame,
  BarChart3,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import { LearningGoal, GoalAnalytics } from '@/shared/types/learningGoalsInterface';
import { learningGoalsService } from '../../services/learningGoalsService';
import progressService from '../../services/progressService';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { usePageHeader } from '@/core/providers/HeaderContext';
import RecommendedGoals from './recommended-goals';
import { GoalCreationWizard } from './goal-creation-wizard';
import { StudyPreferencesPanel } from './study-preferences-panel';
import { StatCard } from '@/shared/components/ui/StatCard';
import {
  daysUntilDateOnly,
  formatDateOnly,
} from '@/shared/utils/date-only';

const getProgressBarWidth = (percentage: number): string => {
  if (percentage === 0) return 'w-0';
  if (percentage <= 10) return 'w-1/12';
  if (percentage <= 20) return 'w-1/6';
  if (percentage <= 30) return 'w-1/4';
  if (percentage <= 40) return 'w-2/5';
  if (percentage <= 50) return 'w-1/2';
  if (percentage <= 60) return 'w-3/5';
  if (percentage <= 70) return 'w-7/12';
  if (percentage <= 80) return 'w-4/5';
  if (percentage <= 90) return 'w-11/12';
  return 'w-full';
};

export const GoalsManagementInterface: React.FC = () => {
  const { user } = useAuthStore();
  const { setHeader } = usePageHeader();

  useEffect(() => {
    setHeader({
      title: 'Learning Goals',
      description: 'Track your academic milestones and progress',
    });
    return () => setHeader(null);
  }, [setHeader]);
  const [goals, setGoals] = useState<LearningGoal[]>([]);
  const [analytics, setAnalytics] = useState<GoalAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [goalsLoadError, setGoalsLoadError] = useState(false);
  const [analyticsLoadError, setAnalyticsLoadError] = useState(false);
  const [activeTab, setActiveTab] = useState<'active' | 'planned' | 'completed' | 'all'>('active');
  const [filters, setFilters] = useState({
    category: '',
    priority: '',
    search: '',
    dueSoon: false,
    overdue: false,
  });
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [recommendationToAccept, setRecommendationToAccept] = useState<Partial<LearningGoal> | null>(null);
  const [goalToEdit, setGoalToEdit] = useState<LearningGoal | null>(null);
  const [progressGoal, setProgressGoal] = useState<LearningGoal | null>(null);
  const [progressValue, setProgressValue] = useState('');
  const [progressNotes, setProgressNotes] = useState('');
  const [goalAnalytics, setGoalAnalytics] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    const timeout = window.setTimeout(() => {
      void fetchGoals();
    }, 250);
    fetchAnalytics();
    return () => window.clearTimeout(timeout);
  }, [filters, activeTab, user?.id]);

  const fetchGoals = async () => {
    try {
      setLoading(true);
      const data = await learningGoalsService.getGoals({
        ...(activeTab !== 'all' ? { status: activeTab } : {}),
        category: filters.category || undefined,
        priority: filters.priority || undefined,
        search: filters.search || undefined,
        dueSoon: filters.dueSoon || undefined,
        overdue: filters.overdue || undefined,
      });
      setGoals(data as unknown as LearningGoal[]);
      setGoalsLoadError(false);
    } catch (error) {
      console.error('Error fetching goals:', error);
      setGoals([]);
      setGoalsLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const fetchAnalytics = async () => {
    try {
      const [analyticsResponse, streakData] = await Promise.all([
        learningGoalsService.getGoalsStats(),
        user?.id ? progressService.getUserStreaks(user.id) : Promise.resolve(null),
      ]);
      const data = analyticsResponse as unknown as GoalAnalytics;
      const enrichedAnalytics: GoalAnalytics = {
        ...data,
        streakData: streakData ? {
          currentStreak: typeof streakData.currentStreak === 'number'
            ? streakData.currentStreak
            : data?.streakData?.currentStreak,
          longestStreak: typeof streakData.longestStreak === 'number'
            ? streakData.longestStreak
            : data?.streakData?.longestStreak,
        } : (data?.streakData ?? {
          currentStreak: undefined,
          longestStreak: undefined,
        } as GoalAnalytics['streakData']),
      };

      setAnalytics(enrichedAnalytics);
      setAnalyticsLoadError(false);
    } catch (error) {
      console.error('Error fetching analytics:', error);
      setAnalytics(null);
      setAnalyticsLoadError(true);
    }
  };

  const updateGoalProgress = async (goalId: string, progressValue: number, notes?: string) => {
    try {
      await learningGoalsService.updateGoalProgress(goalId, {
        progressValue,
        notes,
        entryType: 'manual',
      });
      await Promise.all([fetchGoals(), fetchAnalytics()]);
    } catch (error) {
      console.error('Error updating goal progress:', error);
    }
  };

  const deleteGoal = async (goal: LearningGoal) => {
    if (!window.confirm(`Delete "${goal.title}"?`)) return;
    try {
      await learningGoalsService.deleteGoal(goal.id);
      await Promise.all([fetchGoals(), fetchAnalytics()]);
    } catch (error) {
      console.error('Error deleting goal:', error);
    }
  };

  const changeLifecycle = async (goal: LearningGoal, status: 'active' | 'paused' | 'completed' | 'cancelled') => {
    try {
      if (status === 'active') {
        await learningGoalsService.startGoal(goal.id);
      } else if (status === 'paused') {
        await learningGoalsService.pauseGoal(goal.id);
      } else if (status === 'completed') {
        await learningGoalsService.completeGoal(goal.id);
      } else {
        await learningGoalsService.cancelGoal(goal.id);
      }
      await Promise.all([fetchGoals(), fetchAnalytics()]);
    } catch (error) {
      console.error(`Error changing goal lifecycle to ${status}:`, error);
    }
  };

  const isGoalNeedingAttention = (goal: LearningGoal) => {
    if (goal.status === 'blocked') return true;
    if (!['active', 'planned', 'paused'].includes(goal.status) || !goal.targetDate) {
      return false;
    }

    const daysRemaining = daysUntilDateOnly(goal.targetDate);
    return daysRemaining !== null && daysRemaining <= 7;
  };

  const viewGoalAnalytics = async (goal: LearningGoal) => {
    try {
      setGoalAnalytics(await learningGoalsService.getGoalAnalytics(goal.id));
    } catch (error) {
      console.error('Error fetching goal analytics:', error);
      setGoalAnalytics({ error: 'Goal analytics could not be loaded.' });
    }
  };

  const getPriorityColor = (priority: string | undefined | null) => {
    if (!priority || typeof priority !== 'string') {
      return 'bg-muted text-muted-foreground border-border';
    }
    switch (priority.toLowerCase()) {
      case 'critical':
        return 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900';
      case 'high':
        return 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-900';
      case 'medium':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200 dark:bg-yellow-950/50 dark:text-yellow-300 dark:border-yellow-900';
      case 'low':
        return 'bg-green-100 text-green-800 border-green-200 dark:bg-green-950/50 dark:text-green-300 dark:border-green-900';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };

  const getStatusColor = (status: string | undefined | null) => {
    if (!status || typeof status !== 'string') {
      return 'bg-muted text-muted-foreground';
    }
    switch (status.toLowerCase()) {
      case 'active':
        return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300';
      case 'completed':
        return 'bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300';
      case 'paused':
        return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/50 dark:text-yellow-300';
      case 'cancelled':
        return 'bg-muted text-muted-foreground';
      case 'overdue':
        return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
      default:
        return 'bg-muted text-muted-foreground';
    }
  };

  const renderAnalyticsCards = () => {
    if (!analytics) return null;

    return (
      <div className="mb-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2.5 sm:mb-8 sm:gap-4">
        <StatCard 
          icon={Target} 
          title="Active Goals" 
          value={analytics.activeGoals} 
          subtitle="Direct focus"
          colorClass="bg-indigo-600"
        />
        <StatCard 
          icon={CheckCircle} 
          title="Completion Rate" 
          value={`${Math.round(analytics.completionRate)}%`} 
          subtitle="Total efficacy"
          colorClass="bg-green-600"
        />
        <StatCard 
          icon={Flame} 
          title="Current Streak" 
          value={analytics.streakData.currentStreak ?? 'Unavailable'}
          subtitle="Consecutive days"
          colorClass="bg-orange-600"
        />
        <StatCard 
          icon={AlertCircle} 
          title="Overdue" 
          value={analytics.overdueGoals} 
          subtitle="Requires attention"
          colorClass="bg-red-600"
        />
      </div>
    );
  };

  const renderGoalCard = (goal: LearningGoal) => {
    const daysRemaining = goal.targetDate
      ? daysUntilDateOnly(goal.targetDate)
      : null;
    const rawProgressPercentage = Number(goal.progressPercentage);
    const progressPercentage = Number.isFinite(rawProgressPercentage)
      ? Math.min(100, Math.max(0, rawProgressPercentage))
      : 0;
    const learningPathId =
      goal.learningPathId ??
      goal.learningPath?.id ??
      (typeof goal.metadata?.learningPathId === 'string'
        ? goal.metadata.learningPathId
        : undefined);
    const courseId =
      goal.courseId ??
      goal.course?.id ??
      (typeof goal.metadata?.courseId === 'string'
        ? goal.metadata.courseId
        : undefined);
    const shouldTrackDeadline = ![
      'completed',
      'cancelled',
      'abandoned',
      'expired',
    ].includes(goal.status);
    const isOverdue =
      shouldTrackDeadline && daysRemaining !== null && daysRemaining < 0;
    const isDueSoon =
      shouldTrackDeadline &&
      daysRemaining !== null &&
      daysRemaining <= 7 &&
      daysRemaining >= 0;

    return (
      <div
        key={goal.id}
        className="bg-card text-card-foreground rounded-2xl shadow-sm border border-border hover:shadow-md transition-all duration-300 overflow-hidden flex flex-col"
      >
        <div className="p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="flex-1">
              <h3 className="text-lg font-semibold text-foreground mb-2">{goal.title}</h3>
              <p className="text-muted-foreground text-sm mb-3 line-clamp-2">{goal.description}</p>

              <div className="flex flex-wrap gap-2 mb-3">
                <span
                  className={`px-2 py-1 rounded-full text-xs font-medium border ${getPriorityColor(goal.priority)}`}
                >
                  {goal.priority}
                </span>
                <span
                  className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusColor(goal.status)}`}
                >
                  {goal.status}
                </span>
                <span className="px-2 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300">
                  {typeof goal.category === 'string'
                    ? goal.category.replace(/_/g, ' ')
                    : 'Uncategorised'}
                </span>
                {goal.metadata && typeof goal.metadata === 'object' && (goal.metadata as any).createdFromOnboarding && (
                  <span className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <Sparkles className="w-3 h-3" /> Starter Goal
                  </span>
                )}
                {goal.metadata && typeof goal.metadata === 'object' && (goal.metadata as any).targetExam && (
                  <span className="px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300">
                    {(goal.metadata as any).targetExam}
                  </span>
                )}
                {learningPathId && (
                  <Link
                    href={`/learning-paths/${learningPathId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-100 text-indigo-800 hover:bg-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/50 transition-colors"
                  >
                    <BookOpen className="w-3 h-3" /> View Curriculum &rarr;
                  </Link>
                )}
                {courseId && (
                  <Link
                    href={`/courses/${courseId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-sky-100 text-sky-800 hover:bg-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/50 transition-colors"
                  >
                    <BookOpen className="w-3 h-3" /> View Course &rarr;
                  </Link>
                )}
              </div>
            </div>

            <div className="flex items-center space-x-2">
              {goal.streakCount > 0 && (
                <div className="flex items-center space-x-1 text-orange-600">
                  <Flame className="w-4 h-4" />
                  <span className="text-sm font-medium">{goal.streakCount}</span>
                </div>
              )}
            </div>
          </div>

          {/* Progress bar */}
          <div className="mb-4">
            <div className="flex items-center justify-between text-sm text-muted-foreground mb-1">
              <span>Progress</span>
              <span>{Math.round(progressPercentage)}%</span>
            </div>
            <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  goal.status === 'completed' ? 'bg-emerald-500' : 'bg-indigo-600'
                }`}
                style={{ width: `${progressPercentage}%` }}
              />
            </div>
          </div>

          {/* Target and current values */}
          <div className="flex items-center justify-between text-sm text-muted-foreground mb-4">
            <div>
              <span className="font-medium">Current: </span>
              {goal.targetCriteria?.currentValue || 0} {goal.targetCriteria?.unit || ''}
            </div>
            <div>
              <span className="font-medium">Target: </span>
              {goal.targetCriteria?.targetValue || 0} {goal.targetCriteria?.unit || ''}
            </div>
          </div>

          {/* Milestones */}
          {goal.milestones && goal.milestones.length > 0 && (
            <div className="mb-4">
              <div className="text-sm font-medium text-foreground mb-2">Milestones</div>
              <div className="space-y-1">
                {goal.milestones.slice(0, 3).map(milestone => (
                  <div key={milestone.id} className="flex items-center space-x-2 text-sm">
                    <div
                      className={`w-2 h-2 rounded-full ${
                        milestone.completed ? 'bg-green-500' : 'bg-secondary'
                      }`}
                    />
                    <span
                      className={
                        milestone.completed ? 'text-green-700 dark:text-green-400 line-through' : 'text-muted-foreground'
                      }
                    >
                      {milestone.title}
                    </span>
                  </div>
                ))}
                {goal.milestones.length > 3 && (
                  <div className="text-xs text-muted-foreground">
                    +{goal.milestones.length - 3} more milestones
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Timeline */}
          <div className="flex items-center justify-between text-sm text-muted-foreground mb-4">
            <div className="flex items-center space-x-1">
              <Calendar className="w-4 h-4" />
              <span>
                {goal.targetDate
                  ? `Due ${formatDateOnly(goal.targetDate)}`
                  : 'Target date unavailable'}
              </span>
            </div>

            <div
              className={`flex items-center space-x-1 ${
                isOverdue ? 'text-red-600 dark:text-red-400' : isDueSoon ? 'text-orange-600 dark:text-orange-400' : 'text-muted-foreground'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>
                {daysRemaining === null
                  ? 'No deadline'
                  : daysRemaining < 0
                    ? `${Math.abs(daysRemaining)} days overdue`
                    : daysRemaining === 0
                      ? 'Due today'
                      : daysRemaining === 1
                        ? 'Due tomorrow'
                        : `${daysRemaining} days left`}
              </span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between">
            <div className="flex space-x-2">
              <button
                type="button"
                title="Edit goal"
                aria-label="Edit goal"
                onClick={() => {
                  setGoalToEdit(goal);
                  setRecommendationToAccept(null);
                  setShowCreateModal(true);
                }}
                className="p-2 text-muted-foreground hover:text-indigo-600 transition-colors"
              >
                <Edit className="w-4 h-4" />
              </button>
              <button type="button" title="Delete goal" aria-label="Delete goal" onClick={() => void deleteGoal(goal)} className="p-2 text-muted-foreground hover:text-red-600 transition-colors">
                <Trash2 className="w-4 h-4" />
              </button>
              <button type="button" title="View analytics" aria-label="View goal analytics" onClick={() => void viewGoalAnalytics(goal)} className="p-2 text-muted-foreground hover:text-green-600 transition-colors">
                <BarChart3 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex space-x-2">
              {goal.status === 'planned' && (
                <button
                  onClick={() => void changeLifecycle(goal, 'active')}
                  className="px-3 py-1 bg-indigo-600 text-white rounded text-sm hover:bg-indigo-700 transition-colors"
                >
                  Start
                </button>
              )}
              {goal.status === 'active' && (
                <>
                  <button
                    onClick={() => void changeLifecycle(goal, 'paused')}
                    className="px-3 py-1 bg-amber-100 text-amber-800 rounded text-sm"
                  >
                    Pause
                  </button>
                  <button
                    onClick={() => void changeLifecycle(goal, 'completed')}
                    className="px-3 py-1 bg-green-100 text-green-800 rounded text-sm"
                  >
                    Complete
                  </button>
                  <button
                    onClick={() => void changeLifecycle(goal, 'cancelled')}
                    className="px-3 py-1 bg-muted text-muted-foreground rounded text-sm"
                  >
                    Abandon
                  </button>
                <button
                  onClick={() => {
                    setProgressGoal(goal);
                    setProgressValue(String(goal.targetCriteria?.currentValue ?? 0));
                    setProgressNotes('');
                  }}
                  className="px-3 py-1 bg-indigo-600 text-white rounded text-sm hover:bg-indigo-700 transition-colors"
                >
                  Update Progress
                </button>
                </>
              )}
              {goal.status === 'paused' && (
                <button
                  onClick={() => void changeLifecycle(goal, 'active')}
                  className="px-3 py-1 bg-indigo-600 text-white rounded text-sm"
                >
                  Resume
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderFilters = () => (
    <div className="bg-muted/50 rounded-2xl border border-border p-5 mb-10 shadow-sm backdrop-blur-xs">
      <div className="flex flex-col lg:flex-row gap-6">
        <div className="flex-1">
          <div className="relative group">
            <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-muted-foreground group-focus-within:text-indigo-500 w-4 h-4 transition-colors" />
            <input
              type="text"
              placeholder="Filter goals by title or description..."
              value={filters.search}
              onChange={e => setFilters({ ...filters, search: e.target.value })}
              className="w-full pl-11 pr-4 py-2.5 bg-background text-foreground border border-input rounded-xl text-sm focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <select
            value={filters.category}
            onChange={e => setFilters({ ...filters, category: e.target.value })}
            aria-label="Filter by category"
            title="Filter by category"
            className="select-custom-arrow px-4 py-2.5 bg-background text-foreground border border-input rounded-xl text-sm focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all appearance-none cursor-pointer pr-10 min-w-40 font-medium"
          >
            <option value="">All Categories</option>
            <option value="study_time">Study Time</option>
            <option value="course_completion">Course Completion</option>
            <option value="assessment_score">Assessment Score</option>
          </select>
          <select
            value={filters.priority}
            onChange={e => setFilters({ ...filters, priority: e.target.value })}
            aria-label="Filter by priority"
            title="Filter by priority"
            className="select-custom-arrow px-4 py-2.5 bg-background text-foreground border border-input rounded-xl text-sm focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all appearance-none cursor-pointer pr-10 min-w-40 font-medium"
          >
            <option value="">All Priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <div className="flex items-center gap-6 px-2">
            <label className="flex items-center gap-2 cursor-pointer group">
              <input
                type="checkbox"
                checked={filters.dueSoon}
                onChange={e => setFilters({
                  ...filters,
                  dueSoon: e.target.checked,
                  overdue: e.target.checked ? false : filters.overdue,
                })}
                className="w-4 h-4 rounded-sm border-border text-indigo-600 focus:ring-indigo-500 focus:ring-offset-0 transition-all"
              />
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground group-hover:text-foreground transition-colors">Due Soon</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer group">
              <input
                type="checkbox"
                checked={filters.overdue}
                onChange={e => setFilters({
                  ...filters,
                  overdue: e.target.checked,
                  dueSoon: e.target.checked ? false : filters.dueSoon,
                })}
                className="w-4 h-4 rounded-sm border-border text-red-600 focus:ring-red-500 focus:ring-offset-0 transition-all"
              />
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground group-hover:text-foreground transition-colors">Overdue</span>
            </label>
          </div>
          {(filters.search || filters.category || filters.priority || filters.dueSoon || filters.overdue) && (
            <button
              type="button"
              onClick={() => setFilters({
                category: '',
                priority: '',
                search: '',
                dueSoon: false,
                overdue: false,
              })}
              className="min-h-9 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-screen-2xl px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <div className="mb-5 flex flex-col gap-4 rounded-2xl border border-indigo-500/15 bg-gradient-to-br from-indigo-500/10 via-card to-card p-4 sm:mb-6 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Learning Goals</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Turn academic priorities into measurable goals, then track what needs attention next.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/study-planner"
            className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            Open Study Planner
          </Link>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex min-h-11 items-center space-x-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            <span>Create Goal</span>
          </button>
        </div>
      </div>



      {renderAnalyticsCards()}

      <details className="mb-8 rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold text-foreground">
          Personalize study preferences
          <span className="ml-2 font-normal text-muted-foreground">
            Optional — tailor learning path suggestions
          </span>
        </summary>
        <div className="pt-4">
          <StudyPreferencesPanel />
        </div>
      </details>
      {analyticsLoadError && (
        <p role="alert" className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          Goal analytics could not be loaded.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void fetchAnalytics()}>
            Retry
          </button>
        </p>
      )}
      {goalsLoadError && (
        <p role="alert" className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          Learning goals could not be loaded.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void fetchGoals()}>
            Retry
          </button>
        </p>
      )}

      {goals.some(goal => isGoalNeedingAttention(goal)) && (
        <section
          aria-labelledby="goal-attention-heading"
          className="mb-6 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/20"
        >
          <h2 id="goal-attention-heading" className="text-sm font-semibold text-foreground">
            Needs attention
          </h2>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {goals
              .filter(goal => isGoalNeedingAttention(goal))
              .slice(0, 4)
              .map(goal => {
                const daysRemaining = goal.targetDate
                  ? daysUntilDateOnly(goal.targetDate)
                  : null;
                const reason =
                  goal.status === 'blocked'
                    ? 'Blocked'
                    : daysRemaining !== null && daysRemaining < 0
                      ? 'Overdue'
                      : 'Due soon';
                return (
                  <div key={goal.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{goal.title}</p>
                      <p className="text-xs text-muted-foreground">{reason}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (goal.status === 'planned' || goal.status === 'blocked') {
                          setGoalToEdit(goal);
                          setRecommendationToAccept(null);
                          setShowCreateModal(true);
                        } else {
                          setProgressGoal(goal);
                          setProgressValue(String(goal.targetCriteria?.currentValue ?? 0));
                          setProgressNotes('');
                        }
                      }}
                      className="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                    >
                      {goal.status === 'planned' || goal.status === 'blocked'
                        ? 'Review goal'
                        : 'Update progress'}
                    </button>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      <div className="mb-10 grid w-full max-w-sm grid-cols-2 gap-1.5 rounded-2xl border border-border bg-muted p-1.5 shadow-xs backdrop-blur-md sm:flex sm:w-fit sm:max-w-none sm:items-center">
        {( [
          { id: 'active', label: 'Active', count: analytics?.activeGoals },
          { id: 'planned', label: 'Planned', count: analytics?.plannedGoals },
          { id: 'completed', label: 'Completed', count: analytics?.completedGoals },
          { id: 'all', label: 'All', count: analytics?.totalGoals },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`
              min-w-0 flex flex-col items-center justify-center gap-0.5 px-2 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all sm:flex-row sm:gap-0 sm:px-6
              ${
                activeTab === tab.id
                  ? 'bg-card text-indigo-600 shadow-sm ring-1 ring-border'
                  : 'text-muted-foreground hover:text-foreground hover:bg-background/50'
              }
            `}
          >
            <span className="whitespace-nowrap">{tab.label}</span>
            {tab.count !== undefined && (
              <span className={`ml-0 px-1.5 py-0.5 rounded text-[10px] sm:ml-2 ${
                activeTab === tab.id ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'bg-secondary text-muted-foreground'
              }`}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {renderFilters()}

      <div className="flex flex-col lg:flex-row gap-8">
        <div className="flex-1">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-4">
              {goals.map(goal => renderGoalCard(goal))}
            </div>
          )}

          {goals.length === 0 && !loading && !goalsLoadError && (
            <div className="text-center py-20 bg-card rounded-3xl border border-dashed border-border shadow-xs">
              <div className="w-20 h-20 bg-muted rounded-full flex items-center justify-center mx-auto mb-6">
                <Target className="w-10 h-10 text-muted-foreground/50" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Focus on what matters</h3>
              <p className="text-muted-foreground mb-8 max-w-sm mx-auto">
                {activeTab === 'active'
                  ? "Set structured goals to track your progress and stay motivated on your academic journey."
                  : 'No goals found matching your selected criteria.'}
              </p>
              {activeTab === 'active' && (
                <button
                  onClick={() => {
                    setRecommendationToAccept(null);
                    setShowCreateModal(true);
                  }}
                  className="bg-gray-900 text-white px-8 py-3 rounded-2xl hover:bg-gray-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 transition-all font-bold shadow-md active:scale-95"
                >
                  Create Your First Goal
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sidebar for Recommendations */}
        <div className="lg:w-80 space-y-8">
          <RecommendedGoals 
            onAccept={(rec) => {
              setRecommendationToAccept({
                title: rec.title,
                description: rec.description,
                category: rec.category,
                type: rec.type,
                learningPathId: rec.category === 'learning_path' ? rec.relatedId : undefined,
              });
              setShowCreateModal(true);
            }} 
          />
        </div>
      </div>

      {progressGoal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-card p-6 shadow-xl">
            <h3 className="text-lg font-bold">Update progress</h3>
            <p className="mt-1 text-sm text-muted-foreground">{progressGoal.title}</p>
            <label className="mt-4 block text-sm font-medium">
              Current value
              <input
                type="number"
                min="0"
                value={progressValue}
                onChange={(event) => setProgressValue(event.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"
              />
            </label>
            <label className="mt-3 block text-sm font-medium">
              Notes
              <textarea
                value={progressNotes}
                onChange={(event) => setProgressNotes(event.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setProgressGoal(null)} className="rounded-lg px-4 py-2 text-sm">Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  const value = Number(progressValue);
                  if (!Number.isFinite(value) || value < 0) return;
                  await updateGoalProgress(progressGoal.id, value, progressNotes);
                  setProgressGoal(null);
                }}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Save progress
              </button>
            </div>
          </div>
        </div>
      )}

      {goalAnalytics && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-xl">
            <h3 className="text-lg font-bold">Goal analytics</h3>
            {typeof goalAnalytics.error === 'string' ? (
              <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                {goalAnalytics.error}
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-border bg-muted/40 p-4">
                    <div className="text-xs text-muted-foreground">Progress</div>
                    <div className="mt-1 text-2xl font-bold">
                      {typeof goalAnalytics.progress === 'number'
                        ? `${Math.round(goalAnalytics.progress)}%`
                        : 'Unavailable'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-muted/40 p-4">
                    <div className="text-xs text-muted-foreground">Status</div>
                    <div className="mt-1 text-lg font-semibold capitalize">
                      {typeof goalAnalytics.status === 'string'
                        ? goalAnalytics.status
                        : 'Unavailable'}
                    </div>
                  </div>
                </div>
                {Array.isArray(goalAnalytics.history) && goalAnalytics.history.length > 0 ? (
                  <div>
                    <h4 className="mb-2 text-sm font-semibold">Progress history</h4>
                    <div className="max-h-48 space-y-2 overflow-auto">
                      {goalAnalytics.history.map((entry, index) => {
                        const item = entry as Record<string, unknown>;
                        const progress = typeof item.progress === 'number'
                          ? `${Math.round(item.progress)}%`
                          : typeof item.progressValue === 'number'
                            ? `${Math.round(item.progressValue)}%`
                            : 'No value';
                        const date = typeof item.createdAt === 'string'
                          ? formatDateOnly(item.createdAt)
                          : 'Date unavailable';
                        return (
                          <div key={typeof item.id === 'string' ? item.id : index} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                            <span>{date}</span>
                            <span className="font-semibold">{progress}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
                    No progress history has been recorded.
                  </p>
                )}
              </div>
            )}
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={() => setGoalAnalytics(null)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Close</button>
            </div>
          </div>
        </div>
      )}

      <GoalCreationWizard 
        isOpen={showCreateModal}
        onClose={() => {
          setShowCreateModal(false);
          setRecommendationToAccept(null);
          setGoalToEdit(null);
        }}
        onGoalCreated={(status) => {
          if (status && status !== activeTab) {
            setActiveTab(status);
          } else {
            void fetchGoals();
            void fetchAnalytics();
          }
        } }
        initialData={goalToEdit || recommendationToAccept || undefined}
      />
    </div>
  );
};
