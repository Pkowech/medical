import { useState, useEffect, useCallback } from 'react';
import {
  Assessment,
  AssessmentHistory,
  fetchAssessments,
  fetchAssessmentHistory,
  fetchUserAssessmentSummary,
} from '@/features/assessment/services/assessmentService';
import { courseService } from '@/features/courses/services/courseService';
import { learningPathService } from '@/features/learning-management/services/learningPathService';
import type { CourseEnrollment } from '@/shared/types/courseInterface';
import type { LearningPathProgress } from '@/shared/types/learningInterface';
import type { PerformanceData } from '@/shared/types/analyticsInterface';

export interface AssessmentCourseContext {
  id: string;
  title: string;
}

export const useAssessments = () => {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [activeCourses, setActiveCourses] = useState<AssessmentCourseContext[]>([]);
  const [activePaths, setActivePaths] = useState<LearningPathProgress[]>([]);
  const [summary, setSummary] = useState<PerformanceData | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [history, setHistory] = useState<AssessmentHistory['attempts']>([]);
  const [assessmentError, setAssessmentError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [contextError, setContextError] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      setSummary(await fetchUserAssessmentSummary());
    } catch (error) {
      console.error('Failed to load assessment summary:', error);
      setSummary(null);
      setSummaryError(
        error instanceof Error
          ? error.message
          : 'Assessment analytics could not be loaded.',
      );
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    const summaryPromise = loadSummary();
    const [
      assessmentsResult,
      historyResult,
      coursesResult,
      pathsResult,
    ] =
      await Promise.allSettled([
        fetchAssessments(),
        fetchAssessmentHistory(),
        courseService.getEnrolledCourses({ status: 'active', page: 1, limit: 100 }),
        learningPathService.getMyProgress(),
      ]);
    await summaryPromise;

    if (assessmentsResult.status === 'fulfilled') {
      setAssessments(assessmentsResult.value);
      setAssessmentError(false);
    } else {
      console.error('Failed to load assessments:', assessmentsResult.reason);
      setAssessments([]);
      setAssessmentError(true);
    }

    if (historyResult.status === 'fulfilled') {
      setHistory(historyResult.value);
      setHistoryError(false);
    } else {
      console.error('Failed to load assessment history:', historyResult.reason);
      setHistory([]);
      setHistoryError(true);
    }

    let failedToLoadContext = false;
    if (coursesResult.status === 'fulfilled') {
      const enrollments = coursesResult.value.items as CourseEnrollment[];
      setActiveCourses(
        enrollments
          .filter(enrollment => enrollment.status === 'active')
          .flatMap(enrollment => {
            const id = enrollment.course?.id ?? enrollment.courseId;
            if (!id) return [];
            return [{
              id,
              title: enrollment.course?.title || enrollment.course?.name || 'Enrolled course',
            }];
          }),
      );
    } else {
      console.error('Failed to load active course enrollments:', coursesResult.reason);
      setActiveCourses([]);
      failedToLoadContext = true;
    }

    if (pathsResult.status === 'fulfilled') {
      setActivePaths(
        pathsResult.value.filter(path => {
          const status = path.status.toLowerCase().replace(/[_-]/g, '');
          return status === 'active' || status === 'inprogress' || status === 'notstarted';
        }),
      );
    } else {
      console.error('Failed to load active learning paths:', pathsResult.reason);
      setActivePaths([]);
      failedToLoadContext = true;
    }
    setContextError(failedToLoadContext);

    setLoading(false);
  }, [loadSummary]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return {
    assessments,
    assessmentError,
    activeCourses,
    activePaths,
    summary,
    summaryError,
    summaryLoading,
    history,
    historyError,
    contextError,
    loading,
    refreshAssessments: loadData,
    retrySummary: loadSummary,
  };
};
