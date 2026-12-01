import type { LearningGoal } from '@/shared/types/learningGoalsInterface';
import type { LearningPathProgress } from '@/shared/types/learningInterface';
import type { ScheduleEvent } from '@/shared/types/studyInterface';

export interface WeakTopic {
  id: string;
  title: string;
  failedAttempts: number;
}

interface TopicChapter {
  title: string;
  lessons?: Array<{
    id: string | number;
    title: string;
    failedAttempts?: number;
  }>;
}

export function getMissedStudySessions(
  events: ScheduleEvent[],
  unitId: string,
  topicIds: Set<string>,
  now: Date = new Date(),
): ScheduleEvent[] {
  return events
    .filter((event) => {
      const eventTime = event.endDate instanceof Date ? event.endDate.getTime() : Number.NaN;
      const isForUnit =
        String(event.unitId ?? '') === unitId ||
        (event.topicId != null && topicIds.has(String(event.topicId)));
      const isStudySession =
        event.type === 'study' ||
        event.type === 'study_session' ||
        event.type === 'review' ||
        event.sourceType === 'study_session' ||
        event.sourceType === 'review';
      return (
        isForUnit &&
        isStudySession &&
        Number.isFinite(eventTime) &&
        eventTime < now.getTime() &&
        event.completed !== true &&
        event.status !== 'completed' &&
        event.status !== 'cancelled'
      );
    })
    .sort((left, right) => left.date.getTime() - right.date.getTime());
}

export function getWeakTopics(chapters: TopicChapter[]): WeakTopic[] {
  return chapters.flatMap((chapter) => {
    const topic = chapter.lessons?.[0];
    if (!topic || !Number.isFinite(topic.failedAttempts) || (topic.failedAttempts ?? 0) < 1) {
      return [];
    }
    return [{
      id: String(topic.id),
      title: topic.title || chapter.title,
      failedAttempts: topic.failedAttempts ?? 0,
    }];
  });
}

export function findLearningPathForUnit(
  progressList: LearningPathProgress[],
  unitId: string,
): LearningPathProgress | undefined {
  return progressList.find((progress) => {
    if (progress.status === 'completed' || progress.status === 'dropped') return false;
    const phases = progress.learningPath?.phases ?? progress.learningPath?.pathStructure?.phases ?? [];
    return phases.some((phase) =>
      phase.modules.some((module) =>
        module.type === 'unit' &&
        String(module.unitId ?? module.resourceId ?? '') === unitId,
      ),
    );
  });
}

export function findRelatedLearningGoal(
  goals: LearningGoal[],
  courseId?: string,
  learningPathId?: string,
): LearningGoal | undefined {
  const activeGoals = goals.filter((goal) => goal.status === 'active' || goal.status === 'planned');
  if (learningPathId) {
    const pathGoal = activeGoals.find((goal) => goal.learningPathId === learningPathId);
    if (pathGoal) return pathGoal;
  }
  return courseId
    ? activeGoals.find((goal) => goal.courseId === courseId)
    : undefined;
}
