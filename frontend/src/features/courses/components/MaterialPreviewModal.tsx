'use client';

import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/shared/components/ui/dialog';
import { Button } from '@/shared/components/ui/button';
import {
  AlertCircle,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  Youtube,
} from 'lucide-react';
import { VideoPlayer } from './VideoPlayer';
import PDFViewer from '@/shared/components/pdf/PDFViewer';
import materialService from '@/features/courses/services/materialService';
import useMaterialProgressTracker from '@/features/learning-management/hooks/useMaterialProgressTracker';
import { Material, MaterialType } from '@/shared/types/materialInterface';
import URLS from '@/lib/urls';
import { offlineService } from '@/lib/core/offline/offlineService';
import { useXapi } from '@/lib/xapi/useXapi';
import { usePageHeader, type PageHeader } from '@/core/providers/HeaderContext';
import { getPageMetadata } from '@/core/metadata/pageMetadata';
import { toast } from 'sonner';

interface MaterialPreviewModalProps {
  materialId: string | null;
  isOpen: boolean;
  onClose: () => void | Promise<void>;
  materials?: Array<{ id: string | number }>;
  onNavigate?: (id: string) => void;
  inline?: boolean;
  topicId?: string;
  unitId?: string;
  courseId?: string;
  userId?: string;
  studySessionId?: string;
  fallbackMaterial?: Material;
}

const MATERIAL_METADATA_TIMEOUT_MS = 20_000;
const MATERIAL_CONTENT_TIMEOUT_MS = 120_000;

const getDriveFileUrl = (fileId?: string): string | undefined =>
  fileId && /^[A-Za-z0-9_-]+$/.test(fileId)
    ? `https://drive.google.com/file/d/${fileId}/view`
    : undefined;

const getDrivePreviewUrl = (fileId?: string): string | undefined => {
  const fileUrl = getDriveFileUrl(fileId);
  return fileUrl ? `${fileUrl.replace(/\/view$/, '')}/preview` : undefined;
};

type MaterialPreviewKind = 'pdf' | 'video' | 'drive-embed' | 'other';

const resolveMaterialPreviewKind = (
  material: Material | null | undefined
): MaterialPreviewKind => {
  if (!material) return 'other';

  const driveMimeType = material.metadata?.driveMimeType?.toLowerCase() || '';
  const isVideo =
    material.type?.toLowerCase().includes('video') ||
    material.contentType?.toLowerCase().includes('video') ||
    driveMimeType.startsWith('video/') ||
    material.url?.includes('youtube.com') ||
    material.url?.includes('youtu.be');
  if (isVideo) return 'video';

  if (
    material.metadata?.sourceProvider === 'google-drive' &&
    material.metadata.deliveryMode === 'drive-embed'
  ) {
    return 'drive-embed';
  }

  const officeMimeTypes = new Set([
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ]);
  const isPdf =
    material.type?.toLowerCase() === 'pdf' ||
    material.contentType?.toLowerCase() === 'application/pdf' ||
    material.file?.mimetype?.toLowerCase() === 'application/pdf' ||
    material.previewFile?.mimetype?.toLowerCase() === 'application/pdf' ||
    Boolean(material.previewFileUrl) ||
    Boolean(material.metadata?.drivePreviewFileId) ||
    [material.fileUrl, material.url].some(url =>
      url?.split('?')[0].toLowerCase().endsWith('.pdf')
    ) ||
    driveMimeType === 'application/pdf' ||
    driveMimeType.startsWith('application/vnd.google-apps.') ||
    officeMimeTypes.has(driveMimeType);
  return isPdf ? 'pdf' : 'other';
};

export const MaterialPreviewModal = ({
  materialId,
  isOpen,
  onClose,
  materials = [],
  onNavigate,
  inline = false,
  topicId,
  unitId,
  courseId,
  userId,
  studySessionId,
  fallbackMaterial,
}: MaterialPreviewModalProps) => {
  const [material, setMaterial] = useState<Material | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [pdfCurrentPage, setPdfCurrentPage] = useState<number>(1);
  const [pdfNumPages, setPdfNumPages] = useState<number | null>(null);
  const [pdfPagesViewed, setPdfPagesViewed] = useState(0);
  const [videoProgressPercent, setVideoProgressPercent] = useState(0);
  const [pdfContent, setPdfContent] = useState<Uint8Array | null>(null);
  const [driveFileUrl, setDriveFileUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const viewerRef = useRef<HTMLDivElement>(null);
  const trackedViewKeyRef = useRef<string | null>(null);
  const viewedPdfPagesRef = useRef(new Set<number>());
  const fallbackMaterialRef = useRef(fallbackMaterial);
  const hadInlineOpenRef = useRef(false);
  const previousHeaderRef = useRef<PageHeader | null>(null);
  const immersiveOwner = useId();
  const pathname = usePathname();
  const { header, setHeader, setImmersive } = usePageHeader();
  const xapiContext = useMemo(
    () => ({
      extensions: {
        [URLS.XAPI_EXTENSIONS.COURSE_ID]: material?.courseId,
        [URLS.XAPI_EXTENSIONS.UNIT_ID]: material?.unitId,
        [URLS.XAPI_EXTENSIONS.TOPIC_ID]: material?.topicId,
        [URLS.XAPI_EXTENSIONS.STUDY_SESSION_ID]: studySessionId,
      },
    }),
    [material?.courseId, material?.topicId, material?.unitId, studySessionId]
  );
  const { trackAction, XAPI_VERBS } = useXapi(xapiContext);

  useEffect(() => {
    const updateFullscreenState = () => {
      setIsFullscreen(document.fullscreenElement === viewerRef.current);
    };
    document.addEventListener('fullscreenchange', updateFullscreenState);
    return () => document.removeEventListener('fullscreenchange', updateFullscreenState);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    try {
      if (document.fullscreenElement === viewer) {
        await document.exitFullscreen();
      } else {
        await viewer.requestFullscreen();
      }
    } catch (error) {
      console.error('Unable to change material fullscreen mode:', error);
      toast.error('Full screen is unavailable. Try your browser controls instead.');
    }
  }, []);

  useLayoutEffect(() => {
    const enabled = isOpen && !inline;
    setImmersive(immersiveOwner, enabled);
    return () => setImmersive(immersiveOwner, false);
  }, [immersiveOwner, inline, isOpen, setImmersive]);

  useEffect(() => {
    if (!isOpen) setIsHeaderCollapsed(false);
  }, [isOpen]);

  useEffect(() => {
    fallbackMaterialRef.current = fallbackMaterial;
  }, [fallbackMaterial]);

  useEffect(() => {
    if (!inline || !isOpen || !material) return;

    if (!hadInlineOpenRef.current) {
      previousHeaderRef.current = header;
      hadInlineOpenRef.current = true;
    }

    const materialHeader: PageHeader = {
      title: material.title || 'Study Material',
      description: material.description || 'Review this study material.',
      presentation: 'metadata',
    };
    if (
      header?.title !== materialHeader.title ||
      header.description !== materialHeader.description ||
      header.presentation !== materialHeader.presentation
    ) {
      setHeader(materialHeader);
    }
  }, [
    header?.description,
    header?.presentation,
    header?.title,
    inline,
    isOpen,
    material,
    setHeader,
  ]);

  useEffect(
    () => () => {
      if (!hadInlineOpenRef.current) return;

      hadInlineOpenRef.current = false;
      const routeMetadata = getPageMetadata(pathname ?? '/');
      setHeader(
        previousHeaderRef.current ?? {
          ...routeMetadata,
          presentation: 'metadata',
        }
      );
      previousHeaderRef.current = null;
    },
    [pathname, setHeader]
  );

  useEffect(() => {
    if (!isOpen || !materialId) {
      if (!isOpen) {
        setMaterial(null);
      }
      return;
    }

    const controller = new AbortController();
    let isActive = true;
    let temporaryDriveUrl: string | null = null;
    let didTimeout = false;
    const abortOnTimeout = () => {
      didTimeout = true;
      controller.abort();
    };
    let timeoutId = window.setTimeout(abortOnTimeout, MATERIAL_METADATA_TIMEOUT_MS);

    const fetchMaterial = async () => {
      setIsLoading(true);
      setMaterial(null);
      setPdfContent(null);
      setDriveFileUrl(null);
      setPreviewError(null);
      setPdfCurrentPage(1);
      setPdfNumPages(null);
      viewedPdfPagesRef.current = new Set();
      setPdfPagesViewed(0);
      setVideoProgressPercent(0);
      const loadCachedPdf = async () => {
        if (!userId || !topicId) return false;
        const cached = await offlineService.getOfflineMaterial(userId, topicId, materialId);
        if (!cached || !isActive || (controller.signal.aborted && !didTimeout)) return false;
        const data: Material = fallbackMaterialRef.current ?? {
          id: cached.materialId,
          materialId: cached.materialId,
          title: cached.title,
          description: cached.description || '',
          contentType: MaterialType.DOCUMENT,
          content: '',
          type: 'pdf',
          topicId,
          createdAt: new Date(cached.cachedAt).toISOString(),
          updatedAt: new Date(cached.cachedAt).toISOString(),
        };
        const buffer = await cached.content.arrayBuffer();
        if (!isActive || (controller.signal.aborted && !didTimeout)) return false;
        setMaterial(data);
        setPdfContent(new Uint8Array(buffer));
        return true;
      };

      try {
        if (!navigator.onLine) {
          if (await loadCachedPdf()) return;
          if (!controller.signal.aborted) {
            setPreviewError('This PDF is not saved on this device for offline use.');
          }
          return;
        }

        const data = await materialService.getMaterialWithFileUrl(materialId, controller.signal);
        if (!isActive) return;
        setMaterial(data);
        window.clearTimeout(timeoutId);
        timeoutId = window.setTimeout(abortOnTimeout, MATERIAL_CONTENT_TIMEOUT_MS);
        const driveMimeType = data.metadata?.driveMimeType || '';
        const previewKind = resolveMaterialPreviewKind(data);
        const canLoadDrivePreview =
          previewKind === 'drive-embed' && data.canPreviewDriveFile === true;
        if (previewKind === 'pdf' || canLoadDrivePreview) {
          try {
            const content = await materialService.getMaterialPreviewContent(
              materialId,
              controller.signal
            );
            if (isActive) setPdfContent(content);
          } catch (error) {
            if (!canLoadDrivePreview) throw error;
            if (controller.signal.aborted && !didTimeout) return;
          }
        } else if (
          data.metadata?.sourceProvider === 'google-drive' &&
          driveMimeType.startsWith('video/')
        ) {
          const content = await materialService.getMaterialFileContent(
            materialId,
            controller.signal
          );
          if (!isActive) return;
          const arrayBuffer = content.buffer.slice(
            content.byteOffset,
            content.byteOffset + content.byteLength
          ) as ArrayBuffer;
          temporaryDriveUrl = URL.createObjectURL(new Blob([arrayBuffer], { type: driveMimeType }));
          setDriveFileUrl(temporaryDriveUrl);
        }
      } catch (error) {
        if (!isActive) return;
        if (controller.signal.aborted && !didTimeout) return;
        if (didTimeout) {
          if (!(await loadCachedPdf()) && isActive) {
            if (fallbackMaterialRef.current) setMaterial(fallbackMaterialRef.current);
            setPreviewError(
              'This preview took too long to load. Check your connection and try again.'
            );
          }
          return;
        }
        console.error('Error fetching material for preview:', error);
        const status =
          (error as { status?: number; rawResponse?: { statusCode?: number } })?.status ??
          (error as { rawResponse?: { statusCode?: number } })?.rawResponse?.statusCode;
        if (status === 403 || status === 404) {
          if (userId && topicId) {
            await offlineService.removeOfflineTopicMaterial(userId, topicId, materialId);
          }
          if (!isActive) return;
          setPreviewError(
            status === 403
              ? 'Access to this material has been revoked.'
              : 'This material is no longer available.'
          );
        } else if (status === 401) {
          setPreviewError('Sign in again while online to access this material.');
        } else if (status && status >= 500) {
          setPreviewError(
            'The preview service could not retrieve this material. Try again later or ask the instructor to check file access and storage.'
          );
        } else if (!(await loadCachedPdf()) && isActive) {
          if (fallbackMaterialRef.current) setMaterial(fallbackMaterialRef.current);
          setPreviewError('Unable to load this material preview.');
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (isActive) setIsLoading(false);
      }
    };

    void fetchMaterial();
    return () => {
      isActive = false;
      window.clearTimeout(timeoutId);
      controller.abort();
      if (temporaryDriveUrl) URL.revokeObjectURL(temporaryDriveUrl);
    };
  }, [isOpen, materialId, topicId, userId, fallbackMaterial?.id, retryAttempt]);

  useEffect(() => {
    if (!isOpen) {
      trackedViewKeyRef.current = null;
      return;
    }
    if (!material || String(material.id) !== String(materialId)) return;

    const trackingKey = `${studySessionId ?? ''}:${material.id}`;
    if (trackedViewKeyRef.current === trackingKey) return;
    trackedViewKeyRef.current = trackingKey;
    if (userId && topicId) {
      void offlineService
        .markOfflineMaterialOpened(userId, topicId, material.id)
        .catch(error => {
          console.warn('[OfflineCache] Could not record the material open:', error);
        });
    }
    void trackAction(
      XAPI_VERBS.EXPERIENCED,
      {
        id: `${URLS.BASE}/materials/${material.id}`,
        definition: {
          name: { 'en-US': material.title },
          type: 'http://adlnet.gov/expapi/activities/media',
        },
      },
      undefined,
      xapiContext
    );
  }, [isOpen, material, materialId, studySessionId, trackAction, XAPI_VERBS, xapiContext]);

  const previewKind = resolveMaterialPreviewKind(material);
  const isVideo = previewKind === 'video';
  const computePercent = useCallback(() => {
    if (previewKind === 'pdf' && pdfNumPages && pdfNumPages > 0) {
      return Math.min(100, Math.round((pdfPagesViewed / pdfNumPages) * 100));
    }
    if (isVideo) return Math.min(100, videoProgressPercent);
    return 0;
  }, [isVideo, pdfNumPages, pdfPagesViewed, previewKind, videoProgressPercent]);

  const { startTracking, stopTracking, markComplete, currentPercent } = useMaterialProgressTracker({
    materialId: material?.id,
    topicId: material?.topicId ?? topicId,
    unitId: material?.unitId ? String(material.unitId) : unitId,
    courseId: material?.courseId ?? courseId,
    studySessionId,
    materialTitle: material?.title,
    computePercent,
    intervalMs: 120000,
  });
  const closeMaterial = async () => {
    await stopTracking();
    await onClose();
  };

  useEffect(() => {
    if (material) {
      startTracking();
    }
    return () => {
      stopTracking();
    };
  }, [material, startTracking, stopTracking]);

  const materialIndex = materials.findIndex(item => String(item.id) === String(materialId));
  const navigateMaterial = (offset: number) => {
    const nextMaterial = materials[materialIndex + offset];
    if (nextMaterial) onNavigate?.(String(nextMaterial.id));
  };

  const trackDownload = () => {
    if (!material) return;
    void trackAction(
      XAPI_VERBS.DOWNLOADED,
      {
        id: `${URLS.BASE}/materials/${material.id}`,
        definition: {
          name: { 'en-US': material.title },
          type: 'http://adlnet.gov/expapi/activities/media',
        },
      },
      undefined,
      xapiContext
    );
  };

  const isDriveBackedMaterial = material?.metadata?.sourceProvider === 'google-drive';

  const downloadOriginal = async () => {
    if (!material) return;
    trackDownload();
    const driveUrl = getDriveFileUrl(material.metadata?.driveFileId);
    if (driveUrl) {
      window.open(driveUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (isDriveBackedMaterial) {
      try {
        const content = await materialService.getMaterialFileContent(material.id);
        const driveMimeType = material.metadata?.driveMimeType || 'application/octet-stream';
        const isGoogleDocument = driveMimeType.startsWith('application/vnd.google-apps.');
        const arrayBuffer = content.buffer.slice(
          content.byteOffset,
          content.byteOffset + content.byteLength
        ) as ArrayBuffer;
        const objectUrl = URL.createObjectURL(
          new Blob([arrayBuffer], {
            type: isGoogleDocument ? 'application/pdf' : driveMimeType,
          })
        );
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = isGoogleDocument
          ? `${(material.metadata?.driveFileName || material.title).replace(/\.[^.]+$/, '')}.pdf`
          : material.metadata?.driveFileName || material.title;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not download this material.');
      }
      return;
    }
    if (!material.fileUrl) return;
    const safeUrl = material.fileUrl.startsWith('/')
      ? `${window.location.origin}${material.fileUrl}`
      : material.fileUrl;
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  };

  const retryPreview = () => {
    setPreviewError(null);
    setRetryAttempt(attempt => attempt + 1);
  };

  const renderPreviewError = () => {
    const driveFileUrl = getDriveFileUrl(material?.metadata?.driveFileId);
    return (
      <div className="flex h-full min-h-[16rem] items-center justify-center p-6">
        <div
          role="alert"
          className="max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-sm"
        >
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-destructive" />
          <h3 className="text-lg font-semibold text-foreground">Unable to open this material</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {previewError || 'Check your connection and try again.'}
          </p>
          <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
            <Button type="button" onClick={retryPreview}>
              Try again
            </Button>
            {driveFileUrl && (
              <Button asChild type="button" variant="outline">
                <a href={driveFileUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Open in Drive
                </a>
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => void closeMaterial()}>
              Back to topic
            </Button>
          </div>
        </div>
      </div>
    );
  };

  const renderContent = () => {
    if (isLoading) {
      return (
        <div
          role="status"
          aria-live="polite"
          className="flex h-full min-h-[16rem] flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <Loader2 className="h-10 w-10 animate-spin text-primary" />
          <p className="font-medium text-foreground">Preparing your study material...</p>
          <p className="text-sm text-muted-foreground">Loading securely from storage.</p>
        </div>
      );
    }

    if (previewError && !pdfContent && !driveFileUrl) return renderPreviewError();
    if (!material) return null;

    const effectiveUrl =
      driveFileUrl ||
      material.previewFileUrl ||
      material.fileUrl ||
      material.url ||
      material.content;
    const resolvedEffectiveUrl = effectiveUrl?.startsWith('/api/materials/')
      ? `${URLS.API_BASE}${effectiveUrl.replace(/^\/api/, '')}`
      : effectiveUrl;
    const drivePreviewUrl = getDrivePreviewUrl(material.metadata?.driveFileId);
    const isPdfRenderable = Boolean(pdfContent) || previewKind === 'pdf';

    if (
      previewKind === 'drive-embed' &&
      !pdfContent &&
      drivePreviewUrl &&
      !isVideo
    ) {
      return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden">
          <iframe
            title={material.title}
            src={drivePreviewUrl}
            className="min-h-[16rem] w-full flex-1 border-0 bg-background"
            loading="eager"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="autoplay"
          />
          <div className="shrink-0 border-t bg-card px-4 py-2 text-right text-xs text-muted-foreground">
            Preview not loading?{' '}
            <a
              href={getDriveFileUrl(material.metadata?.driveFileId)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Open in Drive
            </a>
          </div>
        </div>
      );
    }

    if (isVideo && resolvedEffectiveUrl) {
      return (
        <div className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-[#0b0b0b] p-2 sm:p-6">
          <div
            className="aspect-video w-full max-w-full overflow-hidden rounded-md shadow-2xl"
            style={{ maxWidth: 'min(100%, calc((100dvh - 14rem) * 16 / 9))' }}
          >
            <VideoPlayer
              url={resolvedEffectiveUrl}
              title={material.title}
              lessonId={material.id}
              theaterMode
              onProgress={setVideoProgressPercent}
            />
          </div>
        </div>
      );
    }

    if (drivePreviewUrl && !isVideo && !isPdfRenderable) {
      return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden">
          <iframe
            title={material.title}
            src={drivePreviewUrl}
            className="min-h-[16rem] w-full flex-1 border-0 bg-background"
            loading="eager"
            referrerPolicy="strict-origin-when-cross-origin"
          />
          <div className="shrink-0 border-t bg-card px-4 py-2 text-right text-xs text-muted-foreground">
            Preview not loading?{' '}
            <a
              href={getDriveFileUrl(material.metadata?.driveFileId)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Open in Drive
            </a>
          </div>
        </div>
      );
    }

    if (material.metadata?.driveWebViewLink && !isVideo && !isPdfRenderable) {
      return (
        <div className="flex h-full min-h-[16rem] items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <FileText className="h-6 w-6" />
            </div>
            <h3 className="text-lg font-semibold text-foreground">{material.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Open this PDF in Google Drive to view it.
            </p>
            <Button asChild className="mt-5 w-full">
              <a
                href={material.metadata.driveWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="mr-2 h-4 w-4" />
                Open in Google Drive
              </a>
            </Button>
          </div>
        </div>
      );
    }

    if (isPdfRenderable && previewError) {
      return renderPreviewError();
    }

    if (isPdfRenderable && pdfContent) {
      return (
        <div className="h-full min-h-0 w-full overflow-hidden bg-muted dark:bg-card">
          <PDFViewer
            file={pdfContent}
            onPageChange={(current, total) => {
              setPdfCurrentPage(current);
              setPdfNumPages(total);
              if (!viewedPdfPagesRef.current.has(current)) {
                viewedPdfPagesRef.current.add(current);
                setPdfPagesViewed(viewedPdfPagesRef.current.size);
              }
            }}
          />
        </div>
      );
    }

    return (
      <div className="flex h-full min-h-[16rem] items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <FileText className="h-6 w-6" />
          </div>
          <h3 className="text-lg font-semibold text-foreground">{material.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {material.description || 'This file opens outside the built-in PDF reader.'}
          </p>
          {resolvedEffectiveUrl && (
            <Button asChild className="mt-5 w-full">
              <a
                href={resolvedEffectiveUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={trackDownload}
              >
                <ExternalLink className="mr-2 h-4 w-4" /> Open file
              </a>
            </Button>
          )}
        </div>
      </div>
    );
  };

  if (inline) {
    return (
      <section className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-card dark:bg-card">
        <header className="flex flex-col gap-3 border-b p-4 dark:border-border sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`rounded-lg p-2 ${isVideo ? 'bg-red-50 text-red-600 dark:bg-red-500/10' : 'bg-blue-50 text-blue-600 dark:bg-blue-500/10'}`}
            >
              {isVideo ? <Youtube className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              {inline ? (
                <h1 className="truncate text-lg font-bold text-foreground dark:text-foreground">
                  {material?.title || 'Loading material...'}
                </h1>
              ) : (
                <h2 className="truncate text-lg font-bold text-foreground dark:text-foreground">
                  {material?.title || 'Loading material...'}
                </h2>
              )}
              <p className="text-xs font-medium uppercase text-muted-foreground">
                {material?.type || 'Study material'}
                {material?.size ? ` • ${material.size}` : ''}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void closeMaterial()}
              title="Back to topic"
              aria-label="Back to topic"
              className="gap-2 border-border bg-card text-muted-foreground shadow-sm hover:bg-background dark:border-border dark:bg-card dark:text-muted-foreground dark:hover:bg-card"
            >
              <ChevronLeft className="h-4 w-4" />
              Back
            </Button>
            {materials.length > 1 && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => navigateMaterial(-1)}
                  disabled={materialIndex <= 0}
                  aria-label="Open previous material"
                  title="Previous material"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="whitespace-nowrap text-xs text-muted-foreground">
                  {materialIndex >= 0 ? `${materialIndex + 1} / ${materials.length}` : ''}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => navigateMaterial(1)}
                  disabled={materialIndex < 0 || materialIndex >= materials.length - 1}
                  aria-label="Open next material"
                  title="Next material"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </>
            )}
            {(material?.fileUrl || (isDriveBackedMaterial && !material?.metadata?.driveFileId)) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={downloadOriginal}
                title="Download"
              >
                <Download className="h-4 w-4" />
              </Button>
            )}
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden">{renderContent()}</div>
        {!isLoading && material && (
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t bg-background p-3 text-xs text-muted-foreground dark:border-border dark:bg-card/30">
            <span>
              {material.metadata?.driveFileId
                ? 'Active study time and completion are tracked. Drive does not provide page-level reading data.'
                : material.type?.toLowerCase() === 'pdf' && pdfNumPages
                  ? `Page ${pdfCurrentPage} of ${pdfNumPages} · progress saves automatically`
                  : isVideo
                    ? 'Progress saves automatically; finishing the video marks it complete.'
                    : 'Progress saves while you study. Mark complete when you finish.'}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void markComplete()}
              disabled={currentPercent >= 100}
            >
              <CheckCircle className="mr-1.5 h-4 w-4" />
              {currentPercent >= 100 ? 'Completed' : 'Mark complete'}
            </Button>
          </footer>
        )}
      </section>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && void closeMaterial()}>
      <DialogContent
        ref={viewerRef}
        showCloseButton={false}
        className={`fixed inset-0 left-0 top-0 right-0 bottom-0 z-[70] grid h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 ${
          isHeaderCollapsed
            ? 'grid-rows-[auto_minmax(0,1fr)]'
            : 'grid-rows-[auto_minmax(0,1fr)_auto]'
        } gap-0 overflow-hidden rounded-none border-none bg-card p-0 shadow-2xl dark:bg-card`}
      >
        {isHeaderCollapsed ? (
          <div className="z-10 flex min-w-0 items-center justify-between gap-2 border-b bg-card/95 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] shadow-sm backdrop-blur dark:border-border dark:bg-card/95">
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-semibold">
                {material?.title || 'Loading material...'}
              </DialogTitle>
              <DialogDescription className="sr-only">Focus mode</DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void closeMaterial()}
                title="Back to topic"
                aria-label="Back to topic"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              {(material?.fileUrl ||
                (isDriveBackedMaterial && !material?.metadata?.driveFileId)) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={downloadOriginal}
                  title="Download original file"
                  aria-label="Download original file"
                >
                  <Download className="h-4 w-4" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
                aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setIsHeaderCollapsed(false)}
                title="Show viewer controls"
                aria-label="Show viewer controls"
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ) : (
          <DialogHeader className="sticky top-0 z-10 flex flex-col items-stretch justify-between space-y-2 border-b bg-card p-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] dark:border-border dark:bg-card sm:flex-row sm:items-center sm:space-y-0 sm:p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`p-2 rounded-lg ${isVideo ? 'bg-red-50 dark:bg-red-500/10 text-red-600' : 'bg-blue-50 dark:bg-blue-500/10 text-blue-600'}`}
              >
                {isVideo ? <Youtube className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <DialogTitle className="max-w-full break-words text-base font-bold leading-snug sm:line-clamp-2 sm:max-w-[min(50vw,36rem)] sm:text-lg">
                  {material?.title ||
                    (previewError ? 'Unable to open material' : 'Loading material...')}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  {material?.description || `${material?.type || 'Study'} resource`}
                </DialogDescription>
                <p className="text-[10px] text-muted-foreground uppercase tracking-widest font-bold">
                  {material?.type || 'Material'} • {material?.size || 'Study Resource'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void closeMaterial()}
                title="Back to topic"
                aria-label="Back to topic"
                className="gap-2 border-border bg-card text-muted-foreground shadow-sm hover:bg-background dark:border-border dark:bg-card dark:text-muted-foreground dark:hover:bg-card"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Back</span>
              </Button>
              {materials.length > 1 && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => navigateMaterial(-1)}
                    disabled={materialIndex <= 0}
                    aria-label="Open previous material"
                    title="Previous material"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {materialIndex >= 0 ? `${materialIndex + 1} / ${materials.length}` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => navigateMaterial(1)}
                    disabled={materialIndex < 0 || materialIndex >= materials.length - 1}
                    aria-label="Open next material"
                    title="Next material"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </>
              )}
              {(material?.fileUrl ||
                (isDriveBackedMaterial && !material?.metadata?.driveFileId)) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={downloadOriginal}
                  title="Download original file"
                  aria-label="Download original file"
                  className="gap-2"
                >
                  <Download className="h-4 w-4" />
                  <span className="hidden sm:inline">Download</span>
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
                aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setIsHeaderCollapsed(true)}
                title="Enter focus mode"
                aria-label="Enter focus mode"
              >
                <ChevronUp className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>
        )}

        <div className="relative h-full min-h-0 min-w-0 overflow-hidden">{renderContent()}</div>

        {/* Footer with basic info */}
        {!isHeaderCollapsed && !isLoading && material && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-background p-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] text-[10px] text-muted-foreground dark:border-border dark:bg-card/30 sm:p-4 sm:text-xs">
            <div className="flex items-center gap-4">
              <span>Added on {new Date(material.createdAt).toLocaleDateString()}</span>
              {material.difficulty && (
                <span className="bg-secondary dark:bg-secondary px-2 py-0.5 rounded capitalize">
                  {material.difficulty}
                </span>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void markComplete()}
              disabled={currentPercent >= 100}
            >
              <CheckCircle className="mr-1.5 h-4 w-4" />
              {currentPercent >= 100 ? 'Completed' : 'Mark complete'}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
