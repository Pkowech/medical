export interface TopicProgressValues {
  masteryUnlocked?: boolean;
  progressPercentage?: number;
  completionPercentage?: number;
}

function boundedPercentage(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : 0;
}

export function getTopicCompletionPercentage(
  progress: TopicProgressValues | undefined,
): number {
  if (!progress) return 0;

  return Math.max(
    progress.masteryUnlocked ? 100 : 0,
    boundedPercentage(progress.progressPercentage),
    boundedPercentage(progress.completionPercentage),
  );
}

export function getUnitCompletionPercentage(
  topicProgress: readonly (TopicProgressValues | undefined)[],
  completedWithoutTopics = false,
): number {
  if (topicProgress.length === 0) return completedWithoutTopics ? 100 : 0;
  const total = topicProgress.reduce(
    (sum, progress) => sum + getTopicCompletionPercentage(progress),
    0,
  );
  return Math.round(total / topicProgress.length);
}
