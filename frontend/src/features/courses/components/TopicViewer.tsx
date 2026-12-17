'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FileText,
  Play,
  Download,
  ChevronLeft,
  Bookmark,
  CheckCircle,
  AlertCircle,
  Lightbulb,
  BookOpen,
  Brain,
  WifiOff,
  HardDriveDownload,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { apiService } from '@/features/auth/services/apiClient';
import { topicService, Topic } from '@/features/courses/services/topicService';
import { courseService } from '@/features/courses/services/courseService';
import { unitService } from '@/features/courses/services/unitService';
import materialService from '@/features/courses/services/materialService';
import { Material, MaterialType } from '@/shared/types/materialInterface';
import { usePageHeader } from '@/core/providers/HeaderContext';
import { useCourseProgressStore } from '@/features/courses/hooks/useCourseProgressStore';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import { MaterialPreviewModal } from './MaterialPreviewModal';
import { TopicQuiz } from './TopicQuiz';
import { NotesPanel } from './NotesPanel';
import { Button } from '@/shared/components/ui/button';
import { Badge } from '@/shared/components/ui/badge';
import { toast } from 'sonner';
import { offlineService } from '@/lib/core/offline/offlineService';
import { exportOfflineTopicBundle } from '@/lib/core/offline/offlineFileExport';
import {
  markBundleStaleIfOutdated,
  revisionFromTopicContent,
} from '@/lib/core/offline/reconcileOfflineRevision';
import { StoragePersistenceNotice } from '@/lib/core/offline/StoragePersistenceNotice';
import type { OfflineQuizQuestion, OfflineTopicBundle } from '@/lib/core/offline/db';
import { TOPIC_MASTERY_PASSING_SCORE } from '@/shared/types/mastery.types';
import { useCourseStudySession } from '@/features/learning-management/study/components/CourseStudySessionProvider';

interface TopicViewerProps {
  courseId: string;
  unitId: string;
  topicId: string;
}

type TopicQuizResponseQuestion = {
  id: string;
  text: string;
  updatedAt?: string | number | Date | null;
  type?: string;
  difficulty?: string;
  options?: Array<{ id: string; text: string }>;
  explanation?: string | null;
  points?: number;
};

function isPdfMaterial(material: Material): boolean {
  const driveMimeType = material.metadata?.driveMimeType?.toLowerCase();
  const fileMimeType = material.file?.mimetype?.toLowerCase();
  const previewMimeType = material.previewFile?.mimetype?.toLowerCase();
  return (
    material.type?.toLowerCase() === 'pdf' ||
    material.contentType?.toLowerCase() === 'application/pdf' ||
    driveMimeType === 'application/pdf' ||
    fileMimeType === 'application/pdf' ||
    previewMimeType === 'application/pdf'
  );
}

async function prepareTopicOfflineContent(
  topic: Topic,
  materials: Material[],
  userId: string,
  courseId: string,
  unitId: string,
  materialsMetadataComplete: boolean,
  cacheMode: 'download' | 'session',
  sessionId?: string,
  folderTitles?: { courseTitle: string; unitTitle: string }
): Promise<{ bundle: OfflineTopicBundle; complete: boolean }> {
  const pdfMaterials = materials.filter(isPdfMaterial);
  const [quizResult, ...materialResults] = await Promise.allSettled([
    apiService.get<TopicQuizResponseQuestion[]>(`/quizzes/topic/${encodeURIComponent(topic.id)}`),
    ...pdfMaterials.map(async material => {
      const bytes = await materialService.getMaterialPreviewContent(material.id);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return {
        materialId: material.id,
        title: material.title,
        description: material.description,
        content: new Blob([copy.buffer], { type: 'application/pdf' }),
      };
    }),
  ]);

  const downloadedMaterials = materialResults.flatMap(result =>
    result.status === 'fulfilled' ? [result.value] : []
  );
  const questions: OfflineQuizQuestion[] =
    quizResult.status === 'fulfilled'
      ? quizResult.value.data.map(question => ({
          id: question.id,
          text: question.text,
          type:
            question.type === 'multiple_select' || question.type === 'true_false'
              ? question.type
              : 'multiple_choice',
          difficulty:
            question.difficulty === 'easy' || question.difficulty === 'hard'
              ? question.difficulty
              : 'medium',
          options: (question.options || []).map(option => ({ id: option.id, text: option.text })),
          explanation: question.explanation || undefined,
          points: question.points || 1,
        }))
      : [];
  const complete =
    materialsMetadataComplete &&
    quizResult.status === 'fulfilled' &&
    materialResults.every(result => result.status === 'fulfilled');

  if (downloadedMaterials.length === 0 && questions.length === 0) {
    throw new Error('No topic PDFs or practice questions could be cached.');
  }
  if (cacheMode === 'download' && !complete) {
    throw new Error('Some topic content could not be downloaded.');
  }

  const bundle = await offlineService.cacheTopicBundle({
    userId,
    courseId,
    courseTitle: folderTitles?.courseTitle,
    unitId,
    unitTitle: folderTitles?.unitTitle,
    topicId: topic.id,
    title: topic.title,
    description: topic.description,
    cacheMode,
    sessionId,
    isComplete: complete,
    preserveCachedQuiz: quizResult.status === 'rejected',
    materials: downloadedMaterials,
    questions,
    contentRevision: revisionFromTopicContent(
      topic.id,
      pdfMaterials,
      quizResult.status === 'fulfilled' ? quizResult.value.data : []
    ),
  });
  return { bundle, complete };
}

const MATERIAL_ICONS: Record<string, React.ReactNode> = {
  VIDEO: <Play className="w-5 h-5" />,
  PDF: <FileText className="w-5 h-5" />,
  DOCUMENT: <FileText className="w-5 h-5" />,
  ARTICLE: <FileText className="w-5 h-5" />,
  INTERACTIVE: <Lightbulb className="w-5 h-5" />,
  QUIZ: <BookOpen className="w-5 h-5" />,
};

const getMaterialIcon = (type: string) =>
  MATERIAL_ICONS[type?.toUpperCase()] || <Download className="w-5 h-5" />;

export const TopicViewer: React.FC<TopicViewerProps> = ({ courseId, unitId, topicId }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scheduledEventId = searchParams.get('scheduledEventId') || undefined;
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { data: session } = useSession();
  const { setHeader } = usePageHeader();
  const { toggleBookmark, bookmarks, markLessonComplete, progress, notes, saveNote } =
    useCourseProgressStore();
  const { activeSession, ensureCourseSession, pauseCourseSession, recordCourseActivity } =
    useCourseStudySession();

  const refreshLearningCaches = async () => {
    if (!userId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['userProgress', userId] }),
      queryClient.invalidateQueries({ queryKey: ['userLearningStreak', userId] }),
      queryClient.invalidateQueries({ queryKey: ['studyPlanner', userId] }),
      queryClient.invalidateQueries({ queryKey: ['course-progress-dashboard', userId] }),
      queryClient.invalidateQueries({ queryKey: ['courseStatistics', userId] }),
      queryClient.invalidateQueries({ queryKey: ['studyResume', userId] }),
      queryClient.invalidateQueries({ queryKey: ['courses'] }),
      queryClient.invalidateQueries({ queryKey: ['unit'] }),
      queryClient.invalidateQueries({
        queryKey: ['course-overview-progress', courseId, userId],
      }),
      queryClient.invalidateQueries({
        queryKey: ['course-overview-active-units', courseId, userId],
      }),
    ]);
  };

  const [topic, setTopic] = useState<Topic | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [showMaterialModal, setShowMaterialModal] = useState(false);
  const [showQuiz, setShowQuiz] = useState(searchParams.get('panel') === 'quiz');
  const [showNotes, setShowNotes] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineUserId, setOfflineUserId] = useState<string>();
  const [offlineBundle, setOfflineBundle] = useState<OfflineTopicBundle>();
  const [isDownloading, setIsDownloading] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    if (!topic || String(topic.id) !== topicId) return;
    void ensureCourseSession(courseId, topicId, topic.title, scheduledEventId);
    return () => pauseCourseSession('navigation');
  }, [courseId, ensureCourseSession, pauseCourseSession, scheduledEventId, topic, topicId]);
  const [materialsLoaded, setMaterialsLoaded] = useState(false);
  const [materialsMetadataComplete, setMaterialsMetadataComplete] = useState(true);
  const [offlineBundleLoaded, setOfflineBundleLoaded] = useState(false);
  const [sessionCacheStatus, setSessionCacheStatus] = useState<
    'idle' | 'preparing' | 'ready' | 'partial' | 'unavailable'
  >('idle');
  const sessionCacheRequestRef = useRef<string | undefined>(undefined);
  const sessionCachePromiseRef = useRef<Promise<unknown> | null>(null);
  const sessionCacheIdRef = useRef(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  const isBookmarked = bookmarks.includes(topicId);
  const isCompleted = progress[topicId];

  // Fetch topic data
  useEffect(() => {
    const userId = session?.user?.id || offlineService.getActiveOfflineUserId();
    setOfflineUserId(userId);
    const updateOfflineStatus = () => setIsOffline(!navigator.onLine);
    updateOfflineStatus();
    window.addEventListener('online', updateOfflineStatus);
    window.addEventListener('offline', updateOfflineStatus);

    const fetchTopic = async () => {
      try {
        setIsLoading(true);
        setMaterialsLoaded(false);
        setMaterialsMetadataComplete(true);
        setOfflineBundleLoaded(false);
        sessionCacheRequestRef.current = undefined;
        setTopic(null);
        setMaterials([]);
        setOfflineBundle(undefined);
        setSessionCacheStatus('idle');
        setLoadError(null);
        const topicData = await topicService.getTopicById(courseId, unitId, topicId);
        setTopic(topicData);
        let currentMaterials: Material[] = [];
        let currentMaterialsComplete = true;

        // Set page header
        setHeader({
          title: topicData.title || 'Topic',
          description: topicData.description || 'Learning material',
          icon: '📖',
          canResumeStudySession: true,
          presentation: 'metadata',
        });

        // Fetch materials for this topic
        if (topicData.materials && Array.isArray(topicData.materials)) {
          currentMaterials = topicData.materials;
          setMaterials(currentMaterials);
        } else {
          // Try to fetch materials separately
          try {
            const mats = await materialService.getMaterialsByTopicId(topicId);
            currentMaterials = mats || [];
            setMaterials(currentMaterials);
          } catch (err) {
            currentMaterialsComplete = false;
            setMaterialsMetadataComplete(false);
            console.warn('Could not fetch materials:', err);
          }
        }
        setMaterialsLoaded(true);

        if (userId) {
          const bundle = await offlineService.getOfflineTopicBundle(userId, topicId);
          if (bundle && navigator.onLine && currentMaterialsComplete) {
            setOfflineBundle(await markBundleStaleIfOutdated(userId, bundle, currentMaterials));
          } else {
            setOfflineBundle(bundle);
          }
        }
      } catch (error) {
        console.error('Error fetching topic:', error);
        const details = error as {
          status?: number;
          message?: string;
          rawResponse?: { statusCode?: number; message?: string };
        };
        const status = details?.status ?? details?.rawResponse?.statusCode;
        const message = details?.message ?? details?.rawResponse?.message;
        if (userId && status !== 401 && status !== 403 && status !== 404) {
          try {
            const [bundle, cachedMaterials, cachedQuiz] = await Promise.all([
              offlineService.getOfflineTopicBundle(userId, topicId),
              offlineService.getOfflineTopicMaterials(userId, topicId),
              offlineService.getOfflineTopicQuiz(userId, topicId),
            ]);
            if (bundle && cachedQuiz) {
              const cachedTopic: Topic = {
                id: bundle.topicId,
                unitId: bundle.unitId,
                courseId: bundle.courseId,
                title: bundle.title,
                description: bundle.description,
              };
              setTopic(cachedTopic);
              setMaterials(
                cachedMaterials.map(material => ({
                  id: material.materialId,
                  materialId: material.materialId,
                  title: material.title,
                  description: material.description || '',
                  contentType: MaterialType.DOCUMENT,
                  content: '',
                  type: 'pdf',
                  courseId: bundle.courseId,
                  unitId: bundle.unitId,
                  topicId: bundle.topicId,
                  createdAt: new Date(material.cachedAt).toISOString(),
                  updatedAt: new Date(material.cachedAt).toISOString(),
                }))
              );
              setMaterialsLoaded(true);
              setOfflineBundle(bundle);
              if (bundle.cacheMode === 'session' && bundle.sessionId) {
                sessionCacheIdRef.current = bundle.sessionId;
              }
              setHeader({
                title: bundle.title,
                description: bundle.description || 'Learning material',
                icon: '📖',
                canResumeStudySession: true,
                presentation: 'metadata',
              });
              return;
            }
          } catch (cacheError) {
            console.error('[OfflineCache] Failed to open the cached topic:', cacheError);
          }
        } else if (userId && (status === 403 || status === 404)) {
          await offlineService.removeOfflineTopic(userId, topicId);
          setOfflineBundle(undefined);
        }
        setMaterialsLoaded(true);
        setLoadError(
          status === 403
            ? message || 'Pass the previous topic quiz to unlock this topic.'
            : status === 404
              ? 'This topic is no longer available.'
              : status === 401
                ? 'Sign in again while online to access this topic.'
                : 'Failed to load topic'
        );
      } finally {
        setOfflineBundleLoaded(true);
        setIsLoading(false);
      }
    };

    if (topicId) {
      void fetchTopic();
    }
    return () => {
      window.removeEventListener('online', updateOfflineStatus);
      window.removeEventListener('offline', updateOfflineStatus);
      setHeader(null);
    };
  }, [courseId, unitId, topicId, setHeader, session?.user?.id]);

  const downloadTopicForOffline = async () => {
    if (!topic || !offlineUserId) {
      toast.error('Sign in online before downloading offline materials.');
      return;
    }

    setIsDownloading(true);
    try {
      await sessionCachePromiseRef.current?.catch(() => undefined);
      const [courseResult, unitResult] = await Promise.allSettled([
        courseService.getCourseById(courseId),
        unitService.getUnitById(unitId),
      ]);
      if (courseResult.status === 'rejected') {
        console.warn('[OfflineCache] Could not load the course folder name:', courseResult.reason);
      }
      if (unitResult.status === 'rejected') {
        console.warn('[OfflineCache] Could not load the unit folder name:', unitResult.reason);
      }
      const folderTitles = {
        courseTitle:
          courseResult.status === 'fulfilled'
            ? courseResult.value.title || courseResult.value.name || `Course ${courseId}`
            : `Course ${courseId}`,
        unitTitle:
          unitResult.status === 'fulfilled'
            ? unitResult.value.title || unitResult.value.name || `Unit ${unitId}`
            : `Unit ${unitId}`,
      };
      const { bundle } = await prepareTopicOfflineContent(
        topic,
        materials,
        offlineUserId,
        courseId,
        unitId,
        materialsMetadataComplete,
        'download',
        undefined,
        folderTitles
      );
      setOfflineBundle(bundle);
      try {
        const exportResult = await exportOfflineTopicBundle(offlineUserId, bundle);
        toast.success(
          exportResult === 'saved'
            ? `Available offline and saved to your folder (${formatOfflineSize(bundle.totalBytes)})`
            : exportResult === 'permission-required'
              ? `Available offline in browser storage (${formatOfflineSize(bundle.totalBytes)}). Reconnect your folder to copy files.`
              : `Available offline (${formatOfflineSize(bundle.totalBytes)})`
        );
      } catch (exportError) {
        console.error('[OfflineCache] Could not copy the download to the selected folder:', exportError);
        toast.error('Saved for offline use in this browser, but could not copy files to your folder.');
      }
    } catch (error) {
      console.error('[OfflineCache] Failed to download this topic:', error);
      toast.error(
        'Could not download this topic. Check your connection and access, then try again.'
      );
    } finally {
      setIsDownloading(false);
    }
  };

  useEffect(() => {
    if (isOffline) {
      sessionCacheRequestRef.current = undefined;
      return;
    }
    if (!topic || !offlineUserId || !materialsLoaded || !offlineBundleLoaded) return;
    if (offlineBundle?.cacheMode !== 'session' && offlineBundle) {
      setSessionCacheStatus('ready');
      return;
    }
    if (
      offlineBundle?.cacheMode === 'session' &&
      offlineBundle.expiresAt > Date.now() &&
      offlineBundle.isComplete !== false &&
      offlineBundle.sessionId === sessionCacheIdRef.current
    ) {
      setSessionCacheStatus('ready');
      return;
    }

    const requestKey = `${offlineUserId}:${topicId}`;
    if (sessionCacheRequestRef.current === requestKey) return;
    sessionCacheRequestRef.current = requestKey;
    setSessionCacheStatus('preparing');
    const cachePromise = prepareTopicOfflineContent(
      topic,
      materials,
      offlineUserId,
      courseId,
      unitId,
      materialsMetadataComplete,
      'session',
      sessionCacheIdRef.current
    );
    sessionCachePromiseRef.current = cachePromise;
    void cachePromise
      .then(({ bundle, complete }) => {
        if (sessionCacheRequestRef.current !== requestKey) return;
        setOfflineBundle(bundle);
        setSessionCacheStatus(complete ? 'ready' : 'partial');
      })
      .catch(error => {
        console.warn('[OfflineCache] Could not prepare this topic for interruptions:', error);
        if (sessionCacheRequestRef.current === requestKey) {
          setSessionCacheStatus('unavailable');
        }
      });
  }, [
    courseId,
    isOffline,
    materials,
    materialsLoaded,
    materialsMetadataComplete,
    offlineBundle,
    offlineBundleLoaded,
    offlineUserId,
    topic,
    topicId,
    unitId,
  ]);

  useEffect(() => {
    const sessionId = sessionCacheIdRef.current;
    return () => {
      if (offlineUserId) {
        const pendingCache = sessionCachePromiseRef.current;
        void (async () => {
          await pendingCache?.catch(() => undefined);
          await offlineService.removeSessionOfflineTopic(offlineUserId, topicId, sessionId);
        })().catch(error => {
          console.warn('[OfflineCache] Could not clear temporary topic content:', error);
        });
      }
    };
  }, [offlineUserId, topicId]);

  const removeTopicFromOffline = async () => {
    if (!offlineUserId) return;
    try {
      await offlineService.removeOfflineTopic(offlineUserId, topicId);
      setOfflineBundle(undefined);
      toast.success('Topic removed from offline downloads.');
    } catch (error) {
      console.error('[OfflineCache] Failed to remove this topic:', error);
      toast.error('Could not remove this topic from offline downloads.');
    }
  };

  const offlinePdfCount = materials.filter(isPdfMaterial).length;

  const handleOpenMaterial = (materialId: string) => {
    recordCourseActivity('material_opened', courseId, topicId, undefined, materialId);
    setSelectedMaterialId(materialId);
    setShowMaterialModal(true);
  };

  const handleCloseMaterial = async () => {
    setShowMaterialModal(false);
    if (offlineUserId) {
      try {
        setOfflineBundle(await offlineService.getOfflineTopicBundle(offlineUserId, topicId));
      } catch (error) {
        console.error('[OfflineCache] Could not refresh the saved-topic status:', error);
      }
    }
    try {
      await refreshLearningCaches();
    } catch (error) {
      console.error('Could not refresh learning data after material progress changed:', error);
    }

    setSelectedMaterialId(null);
  };

  const handleToggleBookmark = () => {
    toggleBookmark(topicId);
    toast.success(isBookmarked ? 'Removed from bookmarks' : 'Added to bookmarks');
  };

  const handleTopicQuizComplete = async (result: { masteryUnlocked: boolean; score: number }) => {
    if (!result.masteryUnlocked) {
      toast.error(
        `You scored ${result.score}%. At least ${TOPIC_MASTERY_PASSING_SCORE}% is required to pass.`
      );
      return;
    }
    await refreshLearningCaches();
    markLessonComplete(topicId);
    toast.success(`Topic assessment passed with ${result.score}%`);
  };

  const handleNavigateToUnit = () => {
    router.push(`/courses/${courseId}/units/${unitId}`);
  };

  if (isLoading) {
    return (
      <div className="min-h-full bg-gradient-to-br from-slate-50 to-slate-100 p-4 dark:from-slate-900 dark:to-slate-800 md:p-8">
        <div className="max-w-5xl mx-auto">
          <div className="flex min-h-[40vh] items-center justify-center">
            <div className="text-center space-y-4">
              <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent mx-auto" />
              <p className="text-muted-foreground dark:text-muted-foreground font-medium">
                Loading topic...
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!topic) {
    return (
      <div className="min-h-full bg-gradient-to-br from-slate-50 to-slate-100 p-4 dark:from-slate-900 dark:to-slate-800 md:p-8">
        <div className="max-w-5xl mx-auto">
          <div className="flex min-h-[40vh] flex-col items-center justify-center space-y-4">
            <AlertCircle className="w-12 h-12 text-red-500" />
            <h2 className="text-2xl font-bold text-foreground dark:text-foreground">
              {loadError || 'Topic not found'}
            </h2>
            <p className="text-muted-foreground dark:text-muted-foreground">
              {loadError
                ? 'Complete the preceding topic quiz before opening this topic.'
                : "The topic you're looking for doesn't exist."}
            </p>
            <Button onClick={handleNavigateToUnit} variant="outline">
              Back to unit topics
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800">
      {/* Header with Navigation */}
      <div className="sticky top-0 z-40 bg-card dark:bg-card border-b border-border dark:border-border shadow-sm">
        <div className="max-w-5xl mx-auto px-4 md:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
              <Button
                variant="ghost"
                size="icon"
                onClick={handleNavigateToUnit}
                aria-label="Back to unit topics"
                className="flex-shrink-0"
              >
                <ChevronLeft className="w-5 h-5" />
              </Button>
              <div className="min-w-0">
                <h1 className="text-xl font-bold text-foreground dark:text-foreground truncate">
                  {topic.title}
                </h1>
                {topic.isMandatory && (
                  <Badge variant="secondary" className="mt-1">
                    Mandatory
                  </Badge>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
              {isCompleted && (
                <div className="flex items-center gap-1 text-green-600 dark:text-green-400 px-3 py-1.5 bg-green-50 dark:bg-green-950 rounded-lg">
                  <CheckCircle className="w-4 h-4" />
                  <span className="text-sm font-medium">Done</span>
                </div>
              )}
              <Button
                variant={showNotes ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  if (showMaterialModal) void handleCloseMaterial();
                  setShowNotes(current => !current);
                }}
                aria-expanded={showNotes}
                aria-controls="topic-notes"
                className="min-h-11 flex-shrink-0"
              >
                <FileText className="mr-2 h-4 w-4" />
                {showNotes ? 'Back to topic' : 'Notes'}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setShowNotes(false);
                  setShowQuiz(true);
                }}
                className="min-h-11 shrink-0"
              >
                <Brain aria-hidden="true" className="mr-2 h-4 w-4" />
                {isCompleted ? 'Review quiz' : 'Start quiz'}
              </Button>
              <Button
                variant={isBookmarked ? 'default' : 'outline'}
                size="icon"
                onClick={handleToggleBookmark}
                className="min-h-11 min-w-11 flex-shrink-0"
                aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark topic'}
              >
                <Bookmark className={`w-5 h-5 ${isBookmarked ? 'fill-current' : ''}`} />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 md:px-8 md:py-8">
        {isOffline && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <WifiOff className="h-4 w-4 shrink-0" />
            Offline mode: showing this device&apos;s saved topic content. Quiz attempts remain
            provisional until they sync.
          </div>
        )}
        <StoragePersistenceNotice />
        {!isOffline &&
          (sessionCacheStatus === 'preparing' ||
            sessionCacheStatus === 'partial' ||
            sessionCacheStatus === 'unavailable' ||
            offlineBundle?.cacheMode === 'session') && (
            <div
              role="status"
              className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900"
            >
              {sessionCacheStatus === 'preparing'
                ? 'Preparing this topic for connection interruptions. Keep this page open until preparation finishes.'
                : sessionCacheStatus === 'partial'
                  ? 'Some content is ready for interruptions, but not all PDFs or quiz content could be cached. Check your connection.'
                  : sessionCacheStatus === 'unavailable'
                    ? 'Automatic interruption protection is unavailable. Use “Download for offline” to save this topic and check for any errors.'
                    : 'This topic is ready for brief interruptions. Its temporary cache is cleared when you leave; use “Download for offline” to keep it.'}
            </div>
          )}
        {offlineBundle?.stale && (
          <div
            role="status"
            className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
          >
            <p>This offline copy is out of date. Update it before studying this topic offline.</p>
            <Button
              type="button"
              variant="outline"
              disabled={isDownloading || isOffline}
              onClick={() => void downloadTopicForOffline()}
            >
              {isDownloading ? 'Updating…' : 'Update offline copy'}
            </Button>
          </div>
        )}

        {showNotes ? (
          <section id="topic-notes" aria-labelledby="topic-notes-heading" className="mx-auto w-full max-w-4xl">
            <div className="mb-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Active recall</p>
              <h2 id="topic-notes-heading" className="mt-1 text-xl font-semibold text-foreground">Notes for {topic.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">Write what you remember before reopening the source material.</p>
            </div>
            <NotesPanel
              topicId={topicId}
              lessonKey={`${topicId}-${topicId}`}
              notes={notes}
              saveNote={saveNote}
              onNoteSaved={() => recordCourseActivity('notes', courseId, topicId)}
            />
          </section>
        ) : (
          <>

        {/* Topic overview */}
        {topic.description && (
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Topic overview
            </p>
            <p className="mt-3 max-w-3xl text-base leading-7 text-foreground/85">{topic.description}</p>
          </section>
        )}

        <section className="space-y-4" aria-labelledby="topic-materials-heading">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Study resources</p>
              <h2 id="topic-materials-heading" className="mt-1 flex items-center gap-2 text-xl font-semibold text-foreground">
                <BookOpen aria-hidden="true" className="h-5 w-5 text-primary" />Learning materials
              </h2>
            </div>
            <Badge variant="outline">{materials.length} {materials.length === 1 ? 'resource' : 'resources'}</Badge>
          </div>
          {materials.length > 0 ? (
            <ul className="grid min-w-0 gap-3 sm:grid-cols-2">
              {materials.map(material => (
                <li
                  key={material.id}
                  className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md sm:p-5"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      {getMaterialIcon(material.type || 'DOCUMENT')}
                    </span>
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold text-foreground">{material.title}</h3>
                      {material.description && (
                        <p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">{material.description}</p>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {(material.type || 'DOCUMENT').replace(/_/g, ' ')}
                        {material.duration ? ` · ${material.duration} min read` : ''}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-full sm:w-auto"
                    onClick={() => handleOpenMaterial(material.id)}
                  >
                    Open material
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-border px-4 py-3 text-sm text-muted-foreground">
              No learning materials are available for this topic yet.
            </p>
          )}
        </section>

        <section
          className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
          aria-labelledby="reading-revision-heading"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">A simple revision loop</p>
              <h2 id="reading-revision-heading" className="mt-1 text-lg font-semibold text-foreground">Read, recall, practise</h2>
              <ol className="mt-3 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li><span className="mr-2 font-semibold text-foreground">1.</span>Study one resource section at a time.</li>
                <li><span className="mr-2 font-semibold text-foreground">2.</span>Recall key ideas in your topic notes.</li>
                <li><span className="mr-2 font-semibold text-foreground">3.</span>Take the assessment and review explanations.</li>
                <li><span className="mr-2 font-semibold text-foreground">4.</span>Revisit missed concepts with flashcards.</li>
              </ol>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:pt-5">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => router.push(`/flashcards/all?topicId=${encodeURIComponent(topicId)}`)}
            >
              Review this topic
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => router.push('/study-planner/schedule')}
            >
              Plan a reading session
            </Button>
            </div>
          </div>
        </section>

        <section
          className="flex flex-col gap-4 rounded-2xl border border-primary/20 bg-primary/[0.03] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
          aria-labelledby="topic-assessment-heading"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Brain aria-hidden="true" className="h-5 w-5" /></span>
              <div>
                <h2 id="topic-assessment-heading" className="font-semibold text-foreground">
                  Check your understanding
                </h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Topic assessment · {TOPIC_MASTERY_PASSING_SCORE}% mastery threshold · Review explanations after submission.
                </p>
              </div>
            </div>
            <Button type="button" className="min-h-11 w-full shrink-0 sm:w-auto" onClick={() => setShowQuiz(true)}>
              {isCompleted ? 'Review assessment' : 'Start assessment'}
            </Button>
          </div>
        </section>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <Button
            variant="outline"
            onClick={handleNavigateToUnit}
            className="flex items-center gap-2"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to Unit
          </Button>
          <div className="flex flex-col gap-2 sm:flex-row">
            {offlineBundle && offlineBundle.cacheMode !== 'session' ? (
              <Button
                variant="outline"
                onClick={() => void removeTopicFromOffline()}
                className="flex items-center gap-2"
              >
                <HardDriveDownload className="h-4 w-4" />
                Available offline · {formatOfflineSize(offlineBundle.totalBytes)} · Remove
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => void downloadTopicForOffline()}
                disabled={isDownloading || isOffline || (!offlinePdfCount && !topic)}
                className="flex items-center gap-2"
              >
                <Download className="h-4 w-4" />
                {isDownloading
                  ? 'Downloading…'
                  : `Download for offline${offlinePdfCount ? ` · ${offlinePdfCount} PDF${offlinePdfCount === 1 ? '' : 's'}${getEstimatedPdfSize(materials)}` : ' · practice quiz'}`}
              </Button>
            )}
          </div>
        </div>
          </>
        )}
      </div>

      {/* Topic Quiz Modal */}
      <TopicQuiz
        topicId={topicId}
        questionCount={topic?.quizQuestionCount ?? 10}
        unitId={unitId}
        courseId={courseId}
        userId={offlineUserId || ''}
        isOpen={showQuiz}
        onClose={() => setShowQuiz(false)}
        onNextTopic={nextTopicId => {
          setShowQuiz(false);
          router.push(`/courses/${courseId}/units/${unitId}/topics/${nextTopicId}`);
        }}
        onComplete={handleTopicQuizComplete}
      />

      {/* Material Preview Modal */}
      <MaterialPreviewModal
        materialId={selectedMaterialId}
        topicId={topicId}
        unitId={unitId}
        courseId={courseId}
        userId={offlineUserId}
        studySessionId={activeSession?.id}
        fallbackMaterial={materials.find(material => material.id === selectedMaterialId)}
        isOpen={showMaterialModal}
        onClose={handleCloseMaterial}
        materials={materials}
        onNavigate={setSelectedMaterialId}
      />
    </div>
  );
};

function formatOfflineSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = bytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function getEstimatedPdfSize(materials: Material[]): string {
  const pdfs = materials.filter(
    material =>
      material.type?.toLowerCase() === 'pdf' ||
      material.contentType?.toLowerCase() === 'application/pdf' ||
      material.metadata?.driveMimeType?.toLowerCase() === 'application/pdf' ||
      material.file?.mimetype?.toLowerCase() === 'application/pdf' ||
      material.previewFile?.mimetype?.toLowerCase() === 'application/pdf'
  );
  const sizes = pdfs.map(material => {
    const match = material.size?.trim().match(/^([\d,.]+)\s*(B|KB|KIB|MB|MIB|GB|GIB)?$/i);
    if (!match) return undefined;
    const size = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(size)) return undefined;
    const unit = (match[2] || 'B').toUpperCase();
    const multiplier =
      unit === 'KB' || unit === 'KIB'
        ? 1024
        : unit === 'MB' || unit === 'MIB'
          ? 1024 ** 2
          : unit === 'GB' || unit === 'GIB'
            ? 1024 ** 3
            : 1;
    return size * multiplier;
  });
  return sizes.some(size => size === undefined)
    ? ' · size calculated as files download'
    : ` · ~${formatOfflineSize(sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0))}`;
}
