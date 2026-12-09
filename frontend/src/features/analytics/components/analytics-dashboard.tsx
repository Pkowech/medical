'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
// Progress component not used
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import { BarChart } from '@/shared/components/charts/BarChart';
import { LineChart } from '@/shared/components/charts/LineChart';
// PieChart not used
import { Lightbulb, BookOpen, Target, Clock, Flame, FlaskConical } from 'lucide-react';
import { useSession } from 'next-auth/react';
import type {
  UserAnalytics,
  PerformanceData,
} from '@/shared/types/analyticsInterface';
import type { LearningPath } from '@/shared/types/learningInterface';
import { userService } from '@/features/profile/services/userService';
import { getLearningPathRecommendations } from '@/features/learning-management/services/learningManagementService';
import { PerformanceAnalyticsContent } from '@/features/assessment/components/PerformanceAnalytics'; // Renamed to avoid conflict
import { usePageHeader } from '@/core/providers/HeaderContext';
import { useLearningStreak } from '@/shared/hooks/useProgress';
import { apiService } from '@/features/auth/services/apiClient';
import Link from 'next/link';

function AnalyticsErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <Card className="border-destructive/30 bg-destructive/5">
      <CardHeader>
        <CardTitle className="text-destructive">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">{message}</p>
      </CardContent>
    </Card>
  );
}

export default function AnalyticsDashboard() {
  const { data: session } = useSession();
  const { setHeader } = usePageHeader();
  const userId = session?.user?.id;
  const {
    streak: learningStreak,
    isLoading: isLoadingLearningStreak,
    error: learningStreakError,
  } = useLearningStreak();

  useEffect(() => {
    setHeader({
      title: 'My Analytics',
      description: 'Review your learning progress and assessment results',
      icon: '📊',
    });

    return () => setHeader(null);
  }, [setHeader]);

  const {
    data: userAnalytics,
    isLoading: isLoadingUserAnalytics,
    error: errorUserAnalytics,
  } = useQuery<UserAnalytics | null>({
    queryKey: ['userAnalytics', userId],
    queryFn: () => {
      if (!userId) throw new Error('User is not authenticated');
      return userService.getUserAnalytics(userId);
    },
    enabled: !!userId,
    throwOnError: false,
  });

  const {
    data: learningPathRecommendations,
    isLoading: isLoadingLearningPathRecommendations,
    error: errorLearningPathRecommendations,
  } = useQuery<LearningPath[]>({
    queryKey: ['learningPathRecommendations', userId],
    queryFn: async () => (await getLearningPathRecommendations()) ?? [],
    enabled: !!userId,
    throwOnError: false,
  });

  const {
    data: performanceData,
    isLoading: isLoadingPerformanceData,
    error: errorPerformanceData,
  } = useQuery<PerformanceData | null>({
    queryKey: ['performanceData', userId, 'summary'],
    queryFn: async () => {
      const response = await apiService.get<PerformanceData>('/assessment-progress/summary');
      return response.data;
    },
    enabled: !!userId && !!session?.user?.accessToken,
    throwOnError: false,
  });

  const progressData = {
    labels: userAnalytics?.progressOverTime?.map(p => {
      const date = new Date(p.date);
      return Number.isNaN(date.getTime()) ? p.date : date.toLocaleDateString();
    }) || [],
    datasets: [
      {
        label: 'Progress',
        data: userAnalytics?.progressOverTime?.map(p => p.progress) || [],
        borderColor: '#3b82f6',
        backgroundColor: 'rgba(59, 130, 246, 0.5)',
      },
    ],
  };

  const moduleCompletionData = {
    labels: userAnalytics?.moduleCompletion?.map(m => m.moduleName) || [],
    datasets: [
      {
        label: 'Completion',
        data: userAnalytics?.moduleCompletion?.map(m => m.completion) || [],
        backgroundColor: '#10b981',
      },
    ],
  };

  if (isLoadingUserAnalytics) {
    return (
      <div className="container mx-auto px-4 py-4" aria-busy="true" aria-live="polite">
        <div className="space-y-6">
          <div className="animate-pulse">
            <div className="h-8 bg-secondary rounded w-1/3 mb-4"></div>
            <div className="h-4 bg-secondary rounded w-2/3 mb-8"></div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...Array(6)].map((_, i) => (
              <Card key={i}>
                <CardHeader>
                  <div className="animate-pulse space-y-2">
                    <div className="h-4 bg-secondary rounded w-3/4"></div>
                    <div className="h-3 bg-secondary rounded w-1/2"></div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="animate-pulse space-y-2">
                    <div className="h-3 bg-secondary rounded"></div>
                    <div className="h-3 bg-secondary rounded w-5/6"></div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-screen-2xl px-0 py-2 sm:px-2 sm:py-4">
      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="grid h-auto w-full min-w-0 grid-cols-2 gap-1 p-1 sm:grid-cols-4">
          <TabsTrigger className="w-full min-w-0 whitespace-normal px-2 py-2 text-center text-xs sm:text-sm" value="overview">Overview</TabsTrigger>
          <TabsTrigger className="w-full min-w-0 whitespace-normal px-2 py-2 text-center text-xs sm:text-sm" value="progress">Learning trends</TabsTrigger>
          <TabsTrigger className="w-full min-w-0 whitespace-normal px-2 py-2 text-center text-xs sm:text-sm" value="performance">Performance</TabsTrigger>
          <TabsTrigger className="w-full min-w-0 whitespace-normal px-2 py-2 text-center text-xs sm:text-sm" value="recommendations">Recommendations</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          {errorUserAnalytics ? (
            <AnalyticsErrorCard
              title="Overview Unavailable"
              message={errorUserAnalytics instanceof Error ? errorUserAnalytics.message : 'Failed to load your analytics.'}
            />
          ) : !userAnalytics ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="text-sm text-muted-foreground">
                  Learning analytics are not available yet. Continue studying to build your progress summary.
                </p>
                <Link
                  href="/progress"
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  View learning progress
                </Link>
              </CardContent>
            </Card>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Courses Completed</CardTitle>
                <BookOpen className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{userAnalytics?.coursesCompleted || 0}</div>
                <p className="text-xs text-muted-foreground">Total courses finished</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Average Score</CardTitle>
                <Target className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {isLoadingPerformanceData
                    ? 'Loading…'
                    : errorPerformanceData
                      ? 'Unavailable'
                      : performanceData &&
                          typeof performanceData.overallScore === 'number' &&
                          Number.isFinite(performanceData.overallScore) &&
                          (performanceData.totalAttempts === undefined || performanceData.totalAttempts > 0)
                        ? `${performanceData.overallScore.toFixed(1)}%`
                        : 'No scores yet'}
                </div>
                <p className="text-xs text-muted-foreground">
                  {errorPerformanceData
                    ? 'Assessment average could not be loaded'
                    : 'Average across completed assessments'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Study Hours</CardTitle>
                <Clock className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {typeof userAnalytics?.totalStudyHours === 'number' &&
                  Number.isFinite(userAnalytics.totalStudyHours)
                    ? userAnalytics.totalStudyHours.toFixed(1)
                    : 'No data yet'}
                </div>
                <p className="text-xs text-muted-foreground">
                  {typeof userAnalytics?.totalStudyHours === 'number'
                    ? 'Total time spent learning'
                    : 'Study time has not been reported'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Assessments Completed</CardTitle>
                <Target className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{userAnalytics?.metrics.quizzesTaken || 0}</div>
                <p className="text-xs text-muted-foreground">Completed quiz attempts</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Course Completion</CardTitle>
                <BookOpen className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {typeof userAnalytics?.completionRate === 'number' &&
                  Number.isFinite(userAnalytics.completionRate)
                    ? `${Math.round(userAnalytics.completionRate * 100)}%`
                    : 'No data yet'}
                </div>
                <p className="text-xs text-muted-foreground">
                  {typeof userAnalytics?.completionRate === 'number' &&
                  Number.isFinite(userAnalytics.completionRate)
                    ? 'Completed enrollments'
                    : 'Course completion has not been reported'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Learning Streak</CardTitle>
                <Flame className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {isLoadingLearningStreak
                    ? 'Loading…'
                    : typeof learningStreak === 'number'
                      ? learningStreak
                      : learningStreakError
                        ? 'Unavailable'
                        : 'No data yet'}
                </div>
                <p className="text-xs text-muted-foreground">
                  {learningStreakError
                    ? `Learning streak unavailable: ${learningStreakError.message}`
                    : typeof learningStreak === 'number'
                      ? 'Consecutive days with learning activity'
                      : 'No streak data has been reported'}
                </p>
              </CardContent>
            </Card>
          </div>
          )}
        </TabsContent>

        <TabsContent value="progress" className="mt-4">
          {errorUserAnalytics ? (
            <AnalyticsErrorCard
              title="Progress Unavailable"
              message={errorUserAnalytics instanceof Error ? errorUserAnalytics.message : 'Failed to load your progress.'}
            />
          ) : (
          <>
          <Card>
            <CardHeader>
              <CardTitle>Learning Progress Over Time</CardTitle>
            </CardHeader>
            <CardContent>
              {userAnalytics?.progressOverTime && userAnalytics.progressOverTime.length > 0 ? (
                <LineChart data={progressData} />
              ) : (
                <p className="text-center text-muted-foreground">No progress data available.</p>
              )}
            </CardContent>
          </Card>
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Course Completion by Course</CardTitle>
            </CardHeader>
            <CardContent>
              {userAnalytics?.moduleCompletion && userAnalytics.moduleCompletion.length > 0 ? (
                <BarChart data={moduleCompletionData} />
              ) : (
                <p className="text-center text-muted-foreground">No module completion data available.</p>
              )}
            </CardContent>
          </Card>
          </>
          )}
        </TabsContent>

        <TabsContent value="performance" className="mt-4">
          {isLoadingPerformanceData ? (
            <Card><CardContent className="p-6 text-center">Loading performance analytics...</CardContent></Card>
          ) : errorPerformanceData ? (
            <AnalyticsErrorCard
              title="Performance Unavailable"
              message={errorPerformanceData instanceof Error ? errorPerformanceData.message : 'Failed to load performance analytics.'}
            />
          ) : performanceData && userId ? (
            <PerformanceAnalyticsContent data={performanceData} />
          ) : (
            <Card>
              <CardContent className="p-8 text-center">
                <FlaskConical className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-lg font-medium mb-2">No Performance Analytics Data</h3>
                <p className="text-muted-foreground">
                  Complete some assessments to see your performance analytics.
                </p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="recommendations" className="mt-4">
          {isLoadingLearningPathRecommendations ? (
            <Card><CardContent className="p-6 text-center">Loading recommendations...</CardContent></Card>
          ) : errorLearningPathRecommendations ? (
            <AnalyticsErrorCard
              title="Recommendations Unavailable"
              message={errorLearningPathRecommendations instanceof Error ? errorLearningPathRecommendations.message : 'Failed to load recommendations.'}
            />
          ) : <div className="space-y-4">
            {learningPathRecommendations && learningPathRecommendations.length > 0 ? (
              learningPathRecommendations.map(rec => (
                <Card key={rec.id}>
                  <CardHeader>
                    <CardTitle>{rec.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p>{rec.description}</p>
                    <p className="text-sm text-muted-foreground">Difficulty: {rec.difficulty}</p>
                  </CardContent>
                </Card>
              ))
            ) : (
              <Card>
                <CardContent className="p-6 text-center text-muted-foreground">
                  <Lightbulb className="h-10 w-10 mx-auto mb-3" />
                  <p>No learning path recommendations available at the moment.</p>
                </CardContent>
              </Card>
            )}
          </div>}
        </TabsContent>
      </Tabs>
    </div>
  );
}
export { AnalyticsDashboard };
