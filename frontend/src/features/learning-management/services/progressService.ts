import api from '../../auth/services/apiClient';
import { isOfflineQueuedError } from '@/lib/core/offline/offlineQueuedError';
import type {
  ProgressData,
  ProgressStats,
  ProgressActivity,
  CourseProgress,
  Deadline,
  Achievement,
  PeerComparison,
  FlashcardCard,
  UnknownRecord,
  RawActivity,
  RawCourseProgress,
  QuizScores,
  StudySessionSummary,
  StudyStatistics,
  LearningPathProgressSummary,
  UnitProgressSummary,
  RecommendedPathSummary,
  ExtendedProgressStats,
  LearningStreakSummary,
  MasteryTopic,
  ProgressDashboardStatus,
  ProgressSection,
  ProgressSectionState,
} from '@/shared/types/progressInterface';
import { toast } from 'sonner';
import { flashcardApi } from '@/features/assessment/services/flashcardApi';

/**
 * Format error for logging - handles various error types
 */
const formatError = (error: unknown): string => {
  if (error instanceof Error) {
    let cause = '';
    const typedError = error as Error & { cause?: unknown };
    if (typedError.cause != null) {
      if (typedError.cause instanceof Error) {
        cause = typedError.cause.message;
      } else if (typeof typedError.cause === 'string') {
        cause = typedError.cause;
      } else if (typeof typedError.cause === 'number' || typeof typedError.cause === 'boolean') {
        cause = String(typedError.cause);
      } else {
        try {
          cause = JSON.stringify(typedError.cause);
        } catch {
          cause = '[object]';
        }
      }
    }
    return `${error.message}${cause ? ` (${cause})` : ''}`;
  }
  if (typeof error === 'object' && error !== null) {
    const err = error as Record<string, unknown>;
    // Check for Axios error structure
    if (err.response) {
      const response = err.response as Record<string, unknown>;
      const statusVal = response.status;
      const status =
        typeof statusVal === 'number' || typeof statusVal === 'string'
          ? String(statusVal)
          : 'unknown';
      const data = (response.data as Record<string, unknown>) || {};
      const messageVal = data.message ?? data.error;
      const message = typeof messageVal === 'string' ? messageVal : 'API Error';
      return `HTTP ${status}: ${message}`;
    }
    if (err.message) {
      const msg = err.message;
      if (typeof msg === 'string') {
        return msg;
      } else if (typeof msg === 'number' || typeof msg === 'boolean') {
        return String(msg);
      } else {
        try {
          return JSON.stringify(msg);
        } catch {
          return '[object]';
        }
      }
    }
    if (err.code) {
      const codeVal = err.code;
      const code =
        typeof codeVal === 'string' || typeof codeVal === 'number' ? String(codeVal) : 'unknown';
      const msgVal = err.message;
      const msg = typeof msgVal === 'string' ? msgVal : 'Network error';
      return `Error ${code}: ${msg}`;
    }
    // Try to stringify the error object
    try {
      return JSON.stringify(error);
    } catch {
      return '[object Object]';
    }
  }
  return typeof error === 'string' ? error : '[object Object]';
};

/**
 * Get current client timestamp for offline conflict resolution
 * Returns milliseconds since epoch (matches backend lastUpdated field)
 */
const getClientTimestamp = (): number => Date.now();

const asString = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

const asRecord = (value: unknown): UnknownRecord | undefined =>
  typeof value === 'object' && value !== null ? (value as UnknownRecord) : undefined;

const normalizeDashboardActivity = (item: RawActivity): ProgressActivity => {
  const details = asRecord(item.details);
  const metadata = asRecord(item.metadata);
  const durationMinutes =
    asNumber(item.durationMinutes) ??
    (details
      ? (asNumber(details.studyTimeDeltaMinutes) ?? asNumber(details.timeSpent))
      : undefined) ??
    (metadata ? asNumber(metadata.duration) : undefined);
  const score = asNumber(item.score) ?? (details ? asNumber(details.score) : undefined);

  return {
    id: asString(item.id, '') || asString(item._id, '') || generateId(),
    type: asString(item.type, '') || asString(item.kind, '') || 'activity',
    title: asString(item.title, '') || asString(item.description, '') || 'Activity',
    date:
      asString(item.date, '') || asString(item.createdAt, '') || asString(item.timestamp, '') || '',
    durationMinutes,
    score,
  };
};

const generateId = (): string => `${Math.random().toString(36).slice(2)}${Date.now()}`;

interface DashboardApiResponse {
  status?: ProgressDashboardStatus;
  sectionStates?: Partial<Record<ProgressSection, ProgressSectionState>>;
  overview?: UnknownRecord;
  unavailableSections?: string[];
  streaks?: LearningStreakSummary | null;
  courses?: RawCourseProgress[];
  activities?: RawActivity[];
  weeklyStudyTime?: Array<{ date: string; minutes: number }> | null;
  achievements?: Achievement[];
  peerComparison?: PeerComparison;
  deadlines?: UnknownRecord[];
  dueReviews?: UnknownRecord[];
  enrolledUnits?: UnknownRecord[];
}

const progressService = {
  async getProgressStats(userId: string): Promise<ProgressStats> {
    const response = await api.get<ProgressStats>(`/progress/overview/${userId}`);
    return response.data;
  },

  async getUserProgress(userId: string): Promise<UnknownRecord[]> {
    try {
      const response = await api.get<UnknownRecord[]>('/progress/sync', {
        params: { userId },
      });
      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      console.error('Error fetching user progress:', formatError(error));
      throw error;
    }
  },

  async getCourseProgress(userId: string): Promise<CourseProgress[]> {
    try {
      const response = await api.get<CourseProgress[]>(`/progress/courses/${userId}`);
      return response.data;
    } catch (error) {
      console.error('Error fetching course progress:', formatError(error));
      throw error;
    }
  },

  async getRecentActivities(): Promise<ProgressActivity[]> {
    try {
      const response = await api.get<RawActivity[]>('/progress/activities');
      const raw = response.data;
      const normalize = (item: RawActivity): ProgressActivity => {
        // Accept multiple backend shapes and normalize to the frontend ProgressActivity type
        const date =
          asString(item.date, '') ||
          asString(item.createdAt, '') ||
          asString(item.timestamp, '') ||
          '';
        const title =
          asString(item.title, '') ||
          asString(item.name, '') ||
          asString(item.description, '') ||
          'Activity';
        const type = asString(item.type, '') || asString(item.kind, '') || 'activity';
        // duration might be in minutes or seconds or nested
        let durationMinutes: number | undefined = undefined;
        if (typeof item.durationMinutes === 'number') durationMinutes = item.durationMinutes;
        else if (typeof item.duration === 'number') durationMinutes = item.duration;
        else {
          const session = asRecord(item.session);
          const metadata = asRecord(item.metadata);
          const sessionDuration = session ? asNumber(session.duration) : undefined;
          const metadataDuration = metadata ? asNumber(metadata.duration) : undefined;
          durationMinutes = sessionDuration ?? metadataDuration;
        }
        // if duration looks like seconds and large, try normalize to minutes
        if (typeof durationMinutes === 'number' && durationMinutes > 1000) {
          durationMinutes = Math.round(durationMinutes / 60);
        }

        let score: number | undefined = undefined;
        if (typeof item.score === 'number') score = item.score;
        else {
          const session = asRecord(item.session);
          const metadata = asRecord(item.metadata);
          const sessionScore = session ? asNumber(session.score) : undefined;
          const metadataScore = metadata ? asNumber(metadata.score) : undefined;
          score = sessionScore ?? metadataScore;
        }

        return {
          id: asString(item.id, '') || asString(item._id, '') || generateId(),
          type,
          title,
          date,
          durationMinutes,
          score,
        } as ProgressActivity;
      };

      return Array.isArray(raw) ? raw.map(normalize) : [];
    } catch (error) {
      console.error('Error fetching recent activities:', formatError(error));
      throw error;
    }
  },

  async getAchievements(): Promise<Achievement[]> {
    try {
      const response = await api.get<Achievement[]>('/progress/achievements');
      return response.data as Achievement[];
    } catch (error) {
      console.error('Error fetching achievements:', formatError(error));
      throw error;
    }
  },

  async getAllProgressData(userId: string): Promise<ProgressData> {
    try {
      void userId;
      const [progressResult, masteryResult, flashcardResult] = await Promise.allSettled([
        api.get<DashboardApiResponse>('/progress/dashboard/me'),
        api.get<MasteryTopic[]>('/blueprint/mastery/me'),
        flashcardApi.getCardStats(userId),
      ]);

      const dashboardRes = progressResult.status === 'fulfilled' ? progressResult.value : null;
      const masteryRes = masteryResult.status === 'fulfilled' ? masteryResult.value : null;

      if (progressResult.status === 'rejected') {
        console.warn('Dashboard data is currently unavailable:', formatError(progressResult.reason));
      }
      if (masteryResult.status === 'rejected') {
        console.warn('Mastery data is currently unavailable:', formatError(masteryResult.reason));
      }
      if (flashcardResult.status === 'rejected') {
        console.warn('Flashcard statistics are currently unavailable:', formatError(flashcardResult.reason));
      }

      const dashboardData = dashboardRes?.data || ({} as DashboardApiResponse);
      const {
        overview: overviewRes,
        courses: coursesRes,
        activities: activitiesRes,
        achievements: achievementsRes,
        peerComparison: peerRes,
        streaks: streaksRes,
        deadlines: deadlinesRes,
        dueReviews: dueReviewsRes,
        enrolledUnits: enrolledUnitsRes,
        weeklyStudyTime,
      } = dashboardData;

      const overviewData = overviewRes;
      const activitiesData = activitiesRes;
      const coursesData = Array.isArray(coursesRes) ? coursesRes : [];
      const achievementsData = achievementsRes;
      const peerData = peerRes;
      // streaksRes is the data
      const deadlinesData = deadlinesRes;
      const dueReviewsData = dueReviewsRes;
      const backendUnavailable = new Set(
        Array.isArray(dashboardData.unavailableSections)
          ? dashboardData.unavailableSections
          : []
      );
      const serverSectionStates = dashboardData.sectionStates ?? {};
      const inferSectionState = (
        section: ProgressSection,
        value: unknown,
        legacyName?: string,
      ): ProgressSectionState => {
        const serverState = serverSectionStates[section];
        if (serverState) return serverState;
        if (
          backendUnavailable.has(section) ||
          (legacyName !== undefined && backendUnavailable.has(legacyName))
        ) {
          return 'unavailable';
        }
        if (value === undefined) return 'unavailable';
        if (value === null) return 'empty';
        if (Array.isArray(value)) return value.length > 0 ? 'available' : 'empty';
        return 'available';
      };

      // Normalize overview response
      let statsObj: UnknownRecord | null = null;
      if (overviewData) {
        const data = overviewData as UnknownRecord;
        if (data.stats && typeof data.stats === 'object') {
          statsObj = data.stats as UnknownRecord;
        } else {
          statsObj = data;
        }
      }

      const stats: ExtendedProgressStats | undefined =
        statsObj
          ? (statsObj as unknown as ExtendedProgressStats)
          : undefined;
      const streakUnavailable =
        !streaksRes ||
        backendUnavailable.has('streaks');
      const streak =
        streakUnavailable
          ? undefined
          : typeof streaksRes.currentStreak === 'number'
            ? streaksRes.currentStreak
            : undefined;

      const enrolledUnitsRaw: UnknownRecord[] = Array.isArray(enrolledUnitsRes)
        ? (enrolledUnitsRes as UnknownRecord[])
        : [];
      const recentActivities = Array.isArray(activitiesData)
        ? activitiesData.map(activity => normalizeDashboardActivity(activity as RawActivity))
        : [];
      const achievements = Array.isArray(achievementsData)
        ? (achievementsData as Achievement[])
        : [];
      const dueReviews = Array.isArray(dueReviewsData) ? (dueReviewsData as UnknownRecord[]) : [];
      const mastery = masteryResult.status === 'fulfilled'
        ? (masteryRes?.data ?? [])
        : [];
      const deadlines = Array.isArray(deadlinesData) ? (deadlinesData as UnknownRecord[]) : [];
      const dataWarnings = new Set(backendUnavailable);
      if (progressResult.status === 'rejected') dataWarnings.add('dashboard data');
      if (masteryResult.status === 'rejected') dataWarnings.add('mastery');
      if (flashcardResult.status === 'rejected') dataWarnings.add('flashcards');

      const sectionStates: Partial<Record<ProgressSection, ProgressSectionState>> = {
        overview: inferSectionState('overview', overviewData),
        courses: inferSectionState('courses', coursesRes, 'courses'),
        enrolledUnits: inferSectionState('enrolledUnits', enrolledUnitsRes, 'enrolled units'),
        activities: inferSectionState('activities', activitiesData),
        assessmentTrends: inferSectionState(
          'assessmentTrends',
          statsObj?.analyticsAvailable === false ? undefined : statsObj?.progressTrends,
        ),
        studyTime: inferSectionState(
          'studyTime',
          typeof stats?.totalStudyTime === 'number' ? stats.totalStudyTime : undefined,
        ),
        weeklyStudyTime: inferSectionState(
          'weeklyStudyTime',
          weeklyStudyTime,
          'weekly study time',
        ),
        achievements: inferSectionState('achievements', achievementsData),
        peerComparison: inferSectionState('peerComparison', peerRes, 'peer comparison'),
        streaks: inferSectionState('streaks', streaksRes),
        deadlines: inferSectionState('deadlines', deadlinesData),
        dueReviews: inferSectionState('dueReviews', dueReviewsData, 'due reviews'),
        mastery:
          masteryResult.status === 'rejected'
            ? 'unavailable'
            : mastery.length > 0
              ? 'available'
              : 'empty',
        flashcards:
          flashcardResult.status === 'rejected'
            ? 'unavailable'
            : flashcardResult.value.totalCards > 0
              ? 'available'
              : 'empty',
      };
      for (const [section, state] of Object.entries(sectionStates)) {
        if (state === 'unavailable') dataWarnings.add(section);
      }

      // Map progressTrends to performanceTrends
      interface RawTrend {
        date?: string;
        type?: string;
        value?: number | string;
      }
      const rawTrends =
        stats?.analyticsAvailable === false
          ? []
          : ((stats as unknown as Record<string, unknown>)['progressTrends'] as
              RawTrend[] | undefined) || [];
      const monthlyData = new Map<
        string,
        {
          month: string;
          totalScore: number;
          scoreCount: number;
          totalHours: number;
          hoursCount: number;
        }
      >();

      const getMonthBucket = (date: Date) => {
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        let bucket = monthlyData.get(key);
        if (!bucket) {
          bucket = {
            month: date.toLocaleString('default', { month: 'short', year: '2-digit' }),
            totalScore: 0,
            scoreCount: 0,
            totalHours: 0,
            hoursCount: 0,
          };
          monthlyData.set(key, bucket);
        }
        return bucket;
      };

      rawTrends.forEach(trend => {
        if (!trend || !trend.date) return;
        const date = new Date(trend.date);
        if (Number.isNaN(date.getTime())) return;
        const bucket = getMonthBucket(date);
        const value = Number(trend.value);
        if (!Number.isFinite(value)) return;

        // Aggregate based on trend type
        const type = String(trend.type || '').toLowerCase();
        if (['score', 'assessment', 'assessment_score', 'average_score'].includes(type)) {
          bucket.totalScore += value;
          bucket.scoreCount++;
        } else if (['hours', 'study_time', 'study_duration'].includes(type)) {
          bucket.totalHours += value;
          bucket.hoursCount++;
        }
      });

      const hasTrendMetrics = Array.from(monthlyData.values()).some(
        month => month.scoreCount > 0 || month.hoursCount > 0
      );
      if (!hasTrendMetrics) {
        monthlyData.clear();
      }

      const performanceTrends = Array.from(monthlyData.entries())
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
        .map(([, month]) => month)
        .map(month => ({
          month: month.month,
          score: month.scoreCount > 0 ? Math.round(month.totalScore / month.scoreCount) : 0,
          hours: Math.round(month.totalHours * 10) / 10,
          scoreCount: month.scoreCount,
          hoursCount: month.hoursCount,
        }));

      const courseProgress: CourseProgress[] = coursesData.flatMap(course => {
        const courseId = asString(course.courseId, '') || asString(course.id, '');
        if (!courseId) return [];
        const progressPercentage =
          asNumber(course.progressPercentage) ?? asNumber(course.progress);
        if (progressPercentage === undefined || !Number.isFinite(progressPercentage)) {
          return [];
        }
        return [
          {
            id: courseId,
            title:
              asString(course.title, '') || asString(course.courseName, '') || 'Untitled Course',
            progressPercentage,
            completed: course.completed === true || progressPercentage >= 100,
            lastAccessedAt: asString(course.lastAccessedAt, '') || undefined,
          },
        ];
      });
      const overallProgress =
        sectionStates.courses === 'unavailable' || courseProgress.length === 0
          ? null
          : Math.round(
              courseProgress.reduce((total, course) => total + course.progressPercentage, 0) /
                courseProgress.length
            );
      const weeklyProgress =
        sectionStates.weeklyStudyTime !== 'unavailable' &&
        Array.isArray(weeklyStudyTime)
          ? weeklyStudyTime.map(studyDay => {
              const [year, month, day] = studyDay.date.split('-').map(Number);
              const date = new Date(Date.UTC(year, month - 1, day));
              return {
                day: date.toLocaleString('default', { weekday: 'short', timeZone: 'UTC' }),
                hours: Math.round((studyDay.minutes / 60) * 10) / 10,
              };
            })
          : undefined;
      const sectionStatesList = Object.values(sectionStates);
      const status: ProgressDashboardStatus =
        sectionStatesList.every(state => state === 'unavailable')
          ? 'unavailable'
          : sectionStatesList.some(state => state === 'unavailable')
            ? 'partial'
            : dashboardData.status === 'empty'
              ? 'empty'
              : 'available';

      const masteryTopics =
        masteryResult.status === 'fulfilled'
          ? mastery
          : null;

      const result: ProgressData = {
        status,
        sectionStates,
        overallProgress,
        masteryTopics: masteryTopics ?? undefined,
        dataWarnings: Array.from(dataWarnings),
        stats: {
          overallProgress,
          coursesCompleted: stats?.coursesCompleted,
          totalCourses: stats?.totalCourses,
          totalStudyTime:
            typeof stats?.totalStudyTime === 'number' && Number.isFinite(stats.totalStudyTime)
              ? stats.totalStudyTime
              : undefined,
          studyHours:
            typeof stats?.studyHours === 'number' && Number.isFinite(stats.studyHours)
              ? stats.studyHours
              : typeof stats?.totalStudyTime === 'number' && Number.isFinite(stats.totalStudyTime)
                ? Math.round((stats.totalStudyTime / 60) * 10) / 10
                : undefined,
          averageScore:
            typeof stats?.averageScore === 'number' && Number.isFinite(stats.averageScore)
              ? Math.round(stats.averageScore)
              : undefined,
          streak: streak,
          lastActivity: streak === undefined ? undefined : streaksRes?.lastActivityDate ?? null,
        },
        coursesCompleted: stats?.coursesCompleted,
        totalCourses: stats?.totalCourses,
        streak,
        lastActivity: streak === undefined ? undefined : streaksRes?.lastActivityDate ?? null,
        courseProgress,
        recentActivities: Array.isArray(recentActivities)
          ? (recentActivities as unknown as ProgressActivity[])
          : [],
        recentActivity: [],
        achievements: Array.isArray(achievements) ? achievements : [],
        upcomingDeadlines: Array.isArray(deadlines)
          ? deadlines.map((d: UnknownRecord) => {
              const courseObj = d.course as UnknownRecord | undefined;
              let courseTitle = 'General';
              if (courseObj && typeof courseObj === 'object' && 'title' in courseObj) {
                const title = courseObj.title;
                courseTitle = typeof title === 'string' ? title : 'General';
              }

              const dueDateVal = d.dueDate;
              const dueDate = typeof dueDateVal === 'string' ? dueDateVal : '';

              const priorityVal = d.priority;
              let priorityStr: 'medium' | 'high' | 'low' = 'medium';
              if (typeof priorityVal === 'string') {
                const normalized = priorityVal.toLowerCase();
                if (normalized === 'high' || normalized === 'low') {
                  priorityStr = normalized;
                }
              }

              const idVal = d.id;
              const id = typeof idVal === 'string' ? idVal : '';

              const courseIdVal = d.courseId;
              const courseId = typeof courseIdVal === 'string' ? courseIdVal : undefined;

              const titleVal = d.title;
              const title = typeof titleVal === 'string' ? titleVal : '';

              const typeVal = d.type;
              let type: 'exam' | 'assignment' | 'quiz' | 'goal' | 'schedule' = 'assignment';
              if (typeof typeVal === 'string') {
                const normalized = typeVal.toLowerCase();
                if (['exam', 'assignment', 'quiz', 'goal', 'schedule'].includes(normalized)) {
                  type = normalized as 'exam' | 'assignment' | 'quiz' | 'goal' | 'schedule';
                } else if (normalized === 'deadline') {
                  type = 'assignment';
                }
              }

              return {
                id,
                courseId,
                title,
                course: courseTitle,
                date: dueDate,
                daysLeft: dueDate
                  ? Math.ceil((new Date(dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
                  : 0,
                priority: priorityStr,
                type,
              } as Deadline;
            })
          : [],
        weeklyProgress,
        studyGroups: [],
        flashcards: {
          due:
            flashcardResult.status === 'fulfilled'
              ? flashcardResult.value.dueToday
              : 0,
          mastered:
            flashcardResult.status === 'fulfilled'
              ? flashcardResult.value.mastered
              : 0,
          learning:
            flashcardResult.status === 'fulfilled'
              ? flashcardResult.value.needsReview
              : 0,
          status:
            flashcardResult.status === 'fulfilled'
              ? flashcardResult.value.totalCards > 0
                ? 'measured'
                : 'empty'
              : 'unavailable',
          decks: [], // Decks would need another endpoint or mapping
          stats: undefined,
          cards: [],
        },

        performanceTrends,
        recommendedStudy: [],
        peerComparison: peerData ?? undefined,
        aiInsights: [],
      };

      // Course-level progress comes from `courses`; use enrolled units only to
      // attach a convenient next-unit hint for the dashboard.
      const courseProgressList: CourseProgress[] = result.courseProgress || [];
      result.courseData = courseProgressList.map((cp, idx) => {
        const enrolledUnit = enrolledUnitsRaw.find(unit => unit.courseId === cp.id);
        const colors = [
          'from-blue-500 to-indigo-600',
          'from-emerald-500 to-teal-600',
          'from-rose-500 to-red-600',
          'from-purple-500 to-fuchsia-600',
        ];
        return {
          id: cp.id,
          unitId: asString(enrolledUnit?.unitId, '') || undefined,
          nextTopicId: asString(enrolledUnit?.nextTopicId, '') || undefined,
          name: cp.title,
          progressPercentage: cp.progressPercentage,
          color: colors[idx % colors.length] || 'from-gray-500 to-slate-600',
          nextTopic: 'Continue Learning',
          timeLeft: 'N/A',
        };
      });

      return result;
    } catch (error) {
      console.error('Error fetching all progress data:', error);
      toast.error('Failed to load progress data.');
      throw error;
    }
  },

  async updateUnitProgress(
    unitId: string,
    status: 'notStarted' | 'inProgress' | 'completed' | 'failed',
    expectedRevision: number,
    completionPercentage?: number,
    timeSpentMinutes?: number,
    notes?: string,
    quizScores?: QuizScores,
  ): Promise<void> {
    await this.updateContentProgress({
      unitId,
      status,
      progressPercentage: completionPercentage,
      timeSpentMinutes,
      expectedRevision,
      notes,
      quizScores,
    });
  },

  async updateContentProgress(progress: {
    courseId?: string | null;
    unitId?: string | null;
    topicId?: string | null;
    materialId?: string | null;
    status: 'notStarted' | 'inProgress' | 'completed' | 'failed';
    progressPercentage?: number;
    timeSpentMinutes?: number;
    expectedRevision: number;
    notes?: string;
    quizScores?: QuizScores;
  }, idempotencyKey = crypto.randomUUID()): Promise<void> {
    if (!progress.topicId && !progress.materialId) {
      throw new Error('Progress updates require a topic or material ID.');
    }

    try {
      await api.post<void>(
        '/progress/sync',
        {
          ...progress,
        },
        {
          headers: {
            'X-Client-Timestamp': `${getClientTimestamp()}`, // Milliseconds for conflict resolution
            'X-Idempotency-Key': idempotencyKey,
          },
        }
      );
    } catch (error) {
      if (isOfflineQueuedError(error)) return;
      if ((error as { response?: { status?: number } })?.response?.status === 409) {
        console.warn('Progress sync conflict: server has newer data.');
      }
      console.error('Error updating content progress:', formatError(error));
      throw error;
    }
  },

  /**
   * Get study sessions for user
   */
  async getStudySessions(
    userId: string,
    options?: { courseId?: string; period?: string }
  ): Promise<StudySessionSummary[]> {
    try {
      const params = new URLSearchParams();
      if (options?.courseId) params.append('courseId', options.courseId);
      if (options?.period) params.append('period', options.period);

      const response = await api.get<StudySessionSummary[]>(`/study/sessions?${params.toString()}`);
      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      console.error('Error fetching study sessions:', formatError(error));
      return [];
    }
  },

  /**
   * Get study statistics
   */
  async getStudyStatistics(period: 'week' | 'month' | 'year' = 'month'): Promise<StudyStatistics> {
    try {
      const response = await api.get<StudyStatistics>(`/study/data/summary?period=${period}`);
      return response.data || {};
    } catch (error) {
      console.error('Error fetching study statistics:', error);
      return {};
    }
  },

  /**
   * Get learning path progress
   */
  async getLearningPathProgress(_userId: string): Promise<LearningPathProgressSummary[]> {
    try {
      const response = await api.get<LearningPathProgressSummary[]>(`/learning-paths/my-progress`);
      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      console.error('Error fetching learning path progress:', formatError(error));
      return [];
    }
  },

  /**
   * Get unit progress
   */
  async getUnitProgress(userId: string, courseId?: string): Promise<UnitProgressSummary[]> {
    if (!userId || userId === 'undefined') {
      return [];
    }
    try {
      const response = await api.get<{ enrolledUnits?: UnitProgressSummary[] }>(
        `/progress/dashboard/${userId}`
      );
      let progressList = response.data?.enrolledUnits || [];

      if (courseId) {
        progressList = progressList.filter(p => p.courseId === courseId);
      }

      return Array.isArray(progressList) ? progressList : [];
    } catch (error) {
      console.error('Error fetching unit progress:', formatError(error));
      throw error;
    }
  },

  /**
   * Get peer comparison and analytics
   */
  async getPeerComparison(userId: string): Promise<PeerComparison | null> {
    try {
      const response = await api.get<PeerComparison>(`/progress/peer-comparison/${userId}`);
      return response.data ?? null;
    } catch (error) {
      console.error('Error fetching peer comparison:', formatError(error));
      throw error;
    }
  },

  /**
   * Get user streak information
   */
  async getUserStreaks(userId: string): Promise<LearningStreakSummary> {
    if (!userId || userId === 'undefined') {
      throw new Error('getUserStreaks: userId is required');
    }
    try {
      const response = await api.get<LearningStreakSummary>(`/progress/streaks/${userId}`);
      return response.data;
    } catch (error) {
      console.error('Error fetching user streaks:', error);
      throw error;
    }
  },

  /**
   * Get recommended learning paths
   */
  async getRecommendedPaths(limit: number = 5): Promise<RecommendedPathSummary[]> {
    try {
      const response = await api.get<RecommendedPathSummary[]>(
        `/learning-paths/recommendations?limit=${limit}`
      );
      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      console.error('Error fetching recommended paths:', formatError(error));
      return [];
    }
  },

  /**
   * Fetches the complete enriched progress data for a user
   */
  async getEnrichedProgressData(userId: string): Promise<ProgressData> {
    // Basic aggregated data which already calls the dashboard endpoint
    const progressData = await this.getAllProgressData(userId);

    const enriched: ProgressData = {
      ...progressData,
      studySessions: [], // Replaced by recentActivities logic
      featuredSpecializations: [], // Fetched dynamically where needed
      pathProgress: [],
      unitProgress: [],
      peerComparison: progressData.peerComparison,
      recommendedStudy: progressData.recommendedStudy || [],
    };

    return enriched;
  },
};

export function isProgressConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    response?: { status?: number };
    status?: number;
    rawResponse?: { statusCode?: number };
  };
  return (
    candidate.response?.status === 409 ||
    candidate.status === 409 ||
    candidate.rawResponse?.statusCode === 409
  );
}

export default progressService;
