import { offlineService } from './offlineService';
import type {
  OfflineDirectoryHandle,
  OfflineTopicBundle,
} from './db';

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode: 'readwrite';
  }) => Promise<OfflineDirectoryHandle>;
};

export type OfflineFileExportResult =
  | 'saved'
  | 'not-configured'
  | 'permission-required';

function getDirectoryPicker(): DirectoryPickerWindow['showDirectoryPicker'] {
  if (typeof window === 'undefined') return undefined;
  return (window as DirectoryPickerWindow).showDirectoryPicker?.bind(window);
}

function safePathSegment(value: string, fallback: string): string {
  const safe = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 120);
  return safe && safe !== '.' && safe !== '..' ? safe : fallback;
}

async function writeFile(
  directory: OfflineDirectoryHandle,
  filename: string,
  content: Blob | string,
): Promise<void> {
  const file = await directory.getFileHandle(filename, { create: true });
  const writable = await file.createWritable();
  try {
    await writable.write(content);
    await writable.close();
  } catch (error) {
    await writable.abort?.();
    throw error;
  }
}

async function getTopicDirectory(
  root: OfflineDirectoryHandle,
  bundle: OfflineTopicBundle,
): Promise<OfflineDirectoryHandle> {
  const appDirectory = await root.getDirectoryHandle('MedTrack Hub', { create: true });
  const coursesDirectory = await appDirectory.getDirectoryHandle('Courses', { create: true });
  const courseDirectory = await coursesDirectory.getDirectoryHandle(
    safePathSegment(
      `${bundle.courseTitle || 'Course'} (${bundle.courseId})`,
      `Course ${bundle.courseId}`,
    ),
    { create: true },
  );
  const unitDirectory = await courseDirectory.getDirectoryHandle(
    safePathSegment(`${bundle.unitTitle || 'Unit'} (${bundle.unitId})`, `Unit ${bundle.unitId}`),
    { create: true },
  );
  return unitDirectory.getDirectoryHandle(
    safePathSegment(`${bundle.title} (${bundle.topicId})`, `Topic ${bundle.topicId}`),
    { create: true },
  );
}

async function writeBundle(
  userId: string,
  root: OfflineDirectoryHandle,
  bundle: OfflineTopicBundle,
): Promise<void> {
  const topicDirectory = await getTopicDirectory(root, bundle);
  const [materials, quiz] = await Promise.all([
    offlineService.getOfflineTopicMaterials(userId, bundle.topicId),
    offlineService.getOfflineTopicQuiz(userId, bundle.topicId),
  ]);
  for (const material of materials) {
    const filename = `${safePathSegment(material.title, 'material')}-${safePathSegment(material.materialId, 'file')}.pdf`;
    await writeFile(topicDirectory, filename, material.content);
  }
  await writeFile(
    topicDirectory,
    'quiz.json',
    new Blob([JSON.stringify(quiz?.questions ?? [], null, 2)], {
      type: 'application/json',
    }),
  );
}

export function supportsOfflineFileExport(): boolean {
  return typeof window !== 'undefined' && Boolean(getDirectoryPicker());
}

export async function chooseOfflineExportFolder(
  userId: string,
): Promise<{ name: string; cancelled: boolean }> {
  const picker = getDirectoryPicker();
  if (!picker) throw new Error('Folder access is not supported by this browser.');

  let directory: OfflineDirectoryHandle;
  try {
    directory = await picker({ mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { name: '', cancelled: true };
    }
    throw error;
  }

  await offlineService.saveOfflineFileAccess(userId, directory);
  return { name: directory.name, cancelled: false };
}

export async function getOfflineExportFolderStatus(
  userId: string,
): Promise<{ name: string; permission: PermissionState } | undefined> {
  const access = await offlineService.getOfflineFileAccess(userId);
  if (!access) return undefined;
  const permission = await access.directory.queryPermission({ mode: 'readwrite' });
  return { name: access.directory.name, permission };
}

export async function exportOfflineTopicBundle(
  userId: string,
  bundle: OfflineTopicBundle,
): Promise<OfflineFileExportResult> {
  const access = await offlineService.getOfflineFileAccess(userId);
  if (!access) return 'not-configured';
  const permission = await access.directory.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return 'permission-required';
  await writeBundle(userId, access.directory, bundle);
  return 'saved';
}

export async function exportAllOfflineTopicBundles(userId: string): Promise<void> {
  const access = await offlineService.getOfflineFileAccess(userId);
  if (!access) throw new Error('Choose a folder for offline files first.');
  const permission = await access.directory.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') {
    const requested = await access.directory.requestPermission({ mode: 'readwrite' });
    if (requested !== 'granted') {
      throw new Error('Folder permission was not granted. Offline downloads remain in browser storage.');
    }
  }
  const bundles = await offlineService.listOfflineTopicBundles(userId);
  for (const bundle of bundles) {
    await writeBundle(userId, access.directory, bundle);
  }
}
