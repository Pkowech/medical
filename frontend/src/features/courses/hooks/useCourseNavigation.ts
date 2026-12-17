import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';

type NavLesson = {
  id: string | number;
  nextTopicUnlocked?: boolean;
};
type NavChapter = { id: string | number; lessons: NavLesson[] };

export const useCourseNavigation = (
  chapters: NavChapter[] = [],
  parentUnitId?: string,
  selectedTopicId?: string,
  courseIdOverride?: string,
) => {
  const params = useParams();
  const router = useRouter();

  const courseId = (params?.courseId as string | undefined) || courseIdOverride;
  const slug = params?.slug as string[] | undefined;

  let unitIdFromUrl: string | undefined;
  let topicIdFromUrl: string | undefined;

  if (slug && slug[0] === 'units' && slug[1]) {
    unitIdFromUrl = slug[1];
    if (slug[2] === 'topics' && slug[3]) {
      topicIdFromUrl = slug[3];
    }
  }
  const activeTopicId = selectedTopicId || topicIdFromUrl;

  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
  const [currentLessonIndex, setCurrentLessonIndex] = useState(0);

  // Sync state from URL
  useEffect(() => {
    if (!chapters.length) return;

    if (parentUnitId && !activeTopicId) {
      setCurrentChapterIndex(0);
      setCurrentLessonIndex(0);
      return;
    }

    let chIdx = 0;
    let lsIdx = 0;
    
    if (parentUnitId && activeTopicId) {
      chIdx = chapters.findIndex(c => String(c.id) === String(activeTopicId));
      if (chIdx === -1) chIdx = 0;
    } else if (topicIdFromUrl) {
      chIdx = chapters.findIndex(c => String(c.id) === String(topicIdFromUrl));
      if (chIdx === -1) chIdx = 0;
    } else if (unitIdFromUrl) {
      chIdx = chapters.findIndex(c => String(c.id) === String(unitIdFromUrl));
      if (chIdx === -1) chIdx = 0;
      
      if (topicIdFromUrl && chapters[chIdx]?.lessons) {
        lsIdx = chapters[chIdx].lessons.findIndex(l => String(l.id) === String(topicIdFromUrl));
        if (lsIdx === -1) lsIdx = 0;
      }
    }
    
    setCurrentChapterIndex(chIdx);
    setCurrentLessonIndex(lsIdx);
  }, [chapters, parentUnitId, unitIdFromUrl, topicIdFromUrl, activeTopicId]);

  const currentChapter = chapters?.[currentChapterIndex];
  const currentLesson = currentChapter?.lessons?.[currentLessonIndex];
  const lessonKey = `${currentChapter?.id ?? '0'}-${currentLesson?.id ?? '0'}`;

  const navigateTo = (chapterIndex: number, lessonIndex: number) => {
    const targetChapter = chapters?.[chapterIndex];
    const targetLesson = targetChapter?.lessons?.[lessonIndex];

    if (!targetChapter) return;

    if (chapterIndex > currentChapterIndex) {
      const previousChapter = chapters[chapterIndex - 1];
      const previousTopic = previousChapter?.lessons?.at(-1);
      if (previousTopic?.nextTopicUnlocked !== true) return;
    } else if (chapterIndex === currentChapterIndex && lessonIndex > currentLessonIndex) {
      const previousLesson = targetChapter.lessons[lessonIndex - 1];
      if (previousLesson?.nextTopicUnlocked !== true) return;
    }

    setCurrentChapterIndex(chapterIndex);
    setCurrentLessonIndex(lessonIndex);

    if (parentUnitId) {
      if (targetLesson && courseId) {
        router.push(
          `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(parentUnitId)}/topics/${encodeURIComponent(String(targetLesson.id))}`,
        );
      } else {
        const unitPath = courseId
          ? `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(parentUnitId)}`
          : `/unit/${encodeURIComponent(parentUnitId)}`;
        router.push(unitPath);
      }
      return;
    }

    if (courseId) {
      if (targetLesson) {
        router.push(`/courses/${courseId}/units/${targetChapter.id}/topics/${targetLesson.id}`);
      } else {
        router.push(`/courses/${courseId}/units/${targetChapter.id}`);
      }
    }
  };

  const navigateNext = () => {
    if (currentLessonIndex < (currentChapter?.lessons?.length || 0) - 1) {
      navigateTo(currentChapterIndex, currentLessonIndex + 1);
    } else if (currentChapterIndex < chapters.length - 1) {
      navigateTo(currentChapterIndex + 1, 0);
    }
  };

  const navigatePrev = () => {
    if (currentLessonIndex > 0) {
      navigateTo(currentChapterIndex, currentLessonIndex - 1);
    } else if (currentChapterIndex > 0) {
      const prevChapter = chapters[currentChapterIndex - 1];
      navigateTo(currentChapterIndex - 1, (prevChapter.lessons?.length || 1) - 1);
    }
  };

  const isFirstLesson = currentChapterIndex === 0 && currentLessonIndex === 0;
  const isLastLesson =
    currentChapterIndex === chapters.length - 1 &&
    currentLessonIndex === (currentChapter?.lessons?.length || 1) - 1;
  const nextLessonInChapter = currentChapter?.lessons?.[currentLessonIndex + 1];
  const isNextTopicLocked = Boolean(
    (nextLessonInChapter
      ? currentLesson?.nextTopicUnlocked !== true
      : currentChapterIndex < chapters.length - 1 &&
        currentChapter?.lessons?.at(-1)?.nextTopicUnlocked !== true),
  );

  return {
    currentChapter,
    currentLesson,
    currentChapterIndex,
    currentLessonIndex,
    lessonKey,
    navigateTo,
    navigateNext,
    navigatePrev,
    isFirstLesson,
    isLastLesson,
    canNavigateNext: !isLastLesson && !isNextTopicLocked,
    isNextTopicLocked,
  };
};
