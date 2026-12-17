'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiService } from '@/features/auth/services/apiClient';
import { Card, CardContent } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { AlertCircle, Clock, Star, Target, Trophy } from 'lucide-react';

interface Achievement {
  id: string;
  title: string;
  description: string;
  progress: number;
  isUnlocked: boolean;
  unlockedAt?: string;
}

interface AchievementStats {
  totalEarned: number;
  totalPossible: number;
  points: number;
  rank: string;
  nextRankProgress: number;
}

const initialStats: AchievementStats = {
  totalEarned: 0,
  totalPossible: 0,
  points: 0,
  rank: 'Beginner',
  nextRankProgress: 0,
};

const unwrapResponse = (value: unknown): unknown => {
  let payload = value;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!payload || typeof payload !== 'object' || !('data' in payload)) break;
    payload = (payload as { data?: unknown }).data;
  }
  return payload;
};

export function AchievementsPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [stats, setStats] = useState<AchievementStats>(initialStats);

  const loadAchievements = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const [achievementsResponse, statsResponse] = await Promise.all([
        apiService.get<Achievement[]>('/users/achievements'),
        apiService.get<AchievementStats>('/users/achievement-summary'),
      ]);
      const achievementPayload = unwrapResponse(achievementsResponse.data);
      const statsPayload = unwrapResponse(statsResponse.data);
      setAchievements(Array.isArray(achievementPayload) ? achievementPayload as Achievement[] : []);
      setStats(statsPayload && typeof statsPayload === 'object'
        ? { ...initialStats, ...(statsPayload as Partial<AchievementStats>) }
        : initialStats);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAchievements();
  }, [loadAchievements]);

  if (loading) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading achievements">
        <span className="sr-only">Loading achievements</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-20 animate-pulse rounded-xl bg-muted sm:h-24" />
          ))}
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
          {Array.from({ length: 2 }, (_, index) => (
            <div key={index} className="h-36 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100" role="alert">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            Achievements could not be loaded.
          </p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadAchievements()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const summaryCards = [
    { label: 'Points', value: stats.points, icon: Star },
    { label: 'Current rank', value: stats.rank, icon: Trophy },
    { label: 'Milestones', value: `${stats.totalEarned}/${stats.totalPossible}`, icon: Target },
    { label: 'Next rank', value: `${Math.round(stats.nextRankProgress)}%`, icon: Clock },
  ];

  const trackingUnavailable = achievements.length === 0
    && stats.totalEarned === 0
    && stats.totalPossible === 10
    && stats.points === 0
    && stats.rank === 'Beginner'
    && stats.nextRankProgress === 0;

  if (trackingUnavailable) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-8">
          <Trophy aria-hidden="true" className="h-10 w-10 text-muted-foreground" />
          <div>
            <h3 className="font-semibold text-foreground">Achievement tracking isn’t available yet</h3>
            <p className="mt-1 max-w-lg text-sm text-muted-foreground">Your learning activity is available in Progress. Achievement points and milestones will appear here once tracking is enabled.</p>
          </div>
          <Button asChild className="min-h-11">
            <Link href="/progress">View learning progress</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <section aria-label="Achievement progress" className="space-y-4 sm:space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {summaryCards.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="min-w-0">
            <CardContent className="p-3 sm:p-4">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{label}</p>
                  <p className="mt-1 break-words text-xl font-bold leading-tight text-foreground sm:text-2xl">{value}</p>
                </div>
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-primary/70" />
              </div>
              {label === 'Next rank' && <p className="mt-1 text-xs text-muted-foreground">Progress to next rank</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      {achievements.length ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3 sm:gap-4">
          {achievements.map(achievement => {
            const progress = Math.min(100, Math.max(0, achievement.progress));
            return (
              <Card key={achievement.id} className={achievement.isUnlocked ? 'border-emerald-500/40' : undefined}>
                <CardContent className="flex h-full min-w-0 gap-3 p-4 sm:p-5">
                  <Trophy aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="font-semibold text-foreground">{achievement.title}</h3>
                      {achievement.isUnlocked && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                          Earned
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{achievement.description}</p>
                    <div className="mt-4">
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{achievement.isUnlocked ? 'Completed' : 'Progress'}</span>
                        <span>{Math.round(progress)}%</span>
                      </div>
                      <div
                        className="h-2 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-label={`${achievement.title} progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progress}
                      >
                        <div className="h-full rounded-full bg-blue-600" style={{ width: `${progress}%` }} />
                      </div>
                    </div>
                    {achievement.isUnlocked && achievement.unlockedAt && (
                      <p className="mt-3 text-xs text-muted-foreground">
                        Earned {new Date(achievement.unlockedAt).toLocaleDateString()}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-8">
            <Trophy aria-hidden="true" className="h-10 w-10 text-amber-500" />
            <div>
              <h3 className="font-semibold text-foreground">Your milestones start with learning</h3>
              <p className="mt-1 text-sm text-muted-foreground">Complete lessons and assessments to unlock achievements.</p>
            </div>
            <Button asChild className="min-h-11">
              <Link href="/courses">Browse courses</Link>
            </Button>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
