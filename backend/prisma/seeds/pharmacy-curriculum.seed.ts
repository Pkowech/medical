import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  AcademicContentStatus,
  CourseDifficulty,
  CourseStatus,
  MaterialType,
} from '@prisma/client';
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createSeedPrisma } from './seed-db';

if (process.env.NODE_ENV === 'production') {
  throw new Error('The pharmacy curriculum seed is disabled in production.');
}

const LEVELS = ['LEVEL 3', 'LEVEL 4', 'LEVEL 5'] as const;
const SOURCE_ROOT =
  process.env.PHARMACY_SOURCE_ROOT ?? 'C:\\Users\\user\\PHARMACY';
const SUPPORTED_FILES: Record<
  string,
  { mimeType: string; materialType: MaterialType }
> = {
  '.doc': { mimeType: 'application/msword', materialType: MaterialType.notes },
  '.docx': {
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    materialType: MaterialType.notes,
  },
  '.jpeg': { mimeType: 'image/jpeg', materialType: MaterialType.other },
  '.jpg': { mimeType: 'image/jpeg', materialType: MaterialType.other },
  '.pdf': { mimeType: 'application/pdf', materialType: MaterialType.pdf },
  '.ppt': {
    mimeType: 'application/vnd.ms-powerpoint',
    materialType: MaterialType.slide,
  },
  '.pptm': {
    mimeType: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
    materialType: MaterialType.slide,
  },
  '.pptx': {
    mimeType:
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    materialType: MaterialType.slide,
  },
};

const DISCIPLINES = {
  PPA: { name: 'Pharmaceutics', slug: 'pharmaceutics' },
  PPB: { name: 'Pharmacology', slug: 'pharmacology' },
  PPC: {
    name: 'Pharmaceutical Chemistry',
    slug: 'pharmaceutical-chemistry',
  },
  PPD: { name: 'Pharmacognosy', slug: 'pharmacognosy' },
  PPF: { name: 'Clinical Pharmacy', slug: 'clinical-pharmacy' },
} as const;

type DisciplineCode = keyof typeof DISCIPLINES;

interface CourseMaterial {
  absolutePath: string;
  relativePath: string;
  filename: string;
  size: number;
  mimeType: string;
  materialType: MaterialType;
  courseCode: string;
  explicitCourseCode?: string;
  discipline: DisciplineCode;
  level: number;
  courseTitle?: string;
}

interface ScanResult {
  materials: CourseMaterial[];
  ignoredExtensions: Record<string, number>;
  excludedDirectories: number;
  excludedFiles: number;
  unclassifiedFiles: number;
}

interface FileMapping {
  key: string;
  fileId?: string;
}

type ExistingMaterial = {
  id: string;
  fileId: string | null;
  metadata: unknown;
  file: {
    id: string;
    hash: string | null;
    key: string | null;
    size: number;
  } | null;
};

function normalizeRelativePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function normalizeAbsolutePath(value: string): string {
  return path.resolve(value).replace(/\\/g, '/').toLowerCase();
}

function parseCourseFolder(segment: string): {
  discipline: DisciplineCode;
  number: number;
  title: string;
} | null {
  const match = /^(PPA|PPB|PPC|PPD|PPF)[\s_-]*(\d{3})\b(.*)$/i.exec(
    segment.trim(),
  );
  if (!match) return null;

  const discipline = match[1].toUpperCase() as DisciplineCode;
  return {
    discipline,
    number: Number(match[2]),
    title: match[3].replace(/^[\s._:-]+/, '').trim(),
  };
}

function courseDetails(segments: string[]): {
  courseCode: string;
  explicitCourseCode?: string;
  discipline: DisciplineCode;
  title?: string;
} | null {
  const folders = segments
    .map((segment) => parseCourseFolder(segment))
    .filter((folder): folder is NonNullable<typeof folder> => folder !== null);

  const block = folders.find((folder) => folder.number % 10 === 0);
  const source = block ?? folders[0];
  if (source) {
    const courseNumber = Math.floor(source.number / 10) * 10;
    const explicitCourse = folders.find(
      (folder) =>
        folder.discipline === source.discipline && folder.number % 10 !== 0,
    );
    const title = folders.find(
      (folder) =>
        folder.discipline === source.discipline &&
        folder.number === courseNumber &&
        folder.title.length > 0,
    )?.title;
    return {
      courseCode: `${source.discipline}-${String(courseNumber).padStart(3, '0')}`,
      explicitCourseCode: explicitCourse
        ? `${explicitCourse.discipline}-${String(explicitCourse.number).padStart(3, '0')}`
        : undefined,
      discipline: source.discipline,
      title,
    };
  }

  const aliases: Record<string, string> = {
    diuretics: 'PPB-330',
    'endocrine pharmacology': 'PPB-330',
    'git pharmacology': 'PPB-330',
  };
  for (const segment of segments) {
    const courseCode = aliases[segment.trim().toLowerCase()];
    if (courseCode) {
      return {
        courseCode,
        discipline: 'PPB',
      };
    }
  }

  return null;
}

async function scanSource(root: string): Promise<ScanResult> {
  const materials: CourseMaterial[] = [];
  const ignoredExtensions: Record<string, number> = {};
  let excludedDirectories = 0;
  let excludedFiles = 0;
  let unclassifiedFiles = 0;

  for (const levelFolder of LEVELS) {
    const levelRoot = path.join(root, levelFolder);
    const rootStat = await fs.stat(levelRoot);
    if (!rootStat.isDirectory()) {
      throw new Error(`Expected a curriculum directory at ${levelRoot}.`);
    }

    async function walk(directory: string): Promise<void> {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      entries.sort((left, right) => left.name.localeCompare(right.name));

      for (const entry of entries) {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (
            /textbooks?|past[\s_-]*papers?|group[\s_-]*work|student[\s_-]*submissions?/i.test(
              entry.name,
            )
          ) {
            excludedDirectories += 1;
            continue;
          }
          await walk(absolutePath);
          continue;
        }
        if (!entry.isFile()) continue;
        if (
          /past[\s_-]*papers?|group[\s_-]*work|student|registration|marks?\s*list|attendance/i.test(
            entry.name,
          )
        ) {
          excludedFiles += 1;
          continue;
        }

        const extension = path.extname(entry.name).toLowerCase();
        const supported = SUPPORTED_FILES[extension];
        if (!supported) {
          ignoredExtensions[extension || '(no extension)'] =
            (ignoredExtensions[extension || '(no extension)'] ?? 0) + 1;
          continue;
        }

        const relativePath = path.relative(root, absolutePath);
        const segments = relativePath.split(path.sep);
        const details = courseDetails(segments);
        if (!details) {
          unclassifiedFiles += 1;
          continue;
        }

        const fileStat = await fs.stat(absolutePath);
        if (fileStat.size <= 0) {
          throw new Error(`Source material is empty: ${relativePath}`);
        }
        if (fileStat.size > 2_147_483_647) {
          throw new Error(
            `Source material exceeds the database file-size limit: ${relativePath}`,
          );
        }

        const levelMatch = /^LEVEL ([345])$/i.exec(segments[0]);
        if (!levelMatch) continue;

        materials.push({
          absolutePath,
          relativePath,
          filename: entry.name,
          size: fileStat.size,
          mimeType: supported.mimeType,
          materialType: supported.materialType,
          courseCode: details.courseCode,
          explicitCourseCode: details.explicitCourseCode,
          discipline: details.discipline,
          level: Number(levelMatch[1]),
          courseTitle: details.title,
        });
      }
    }

    await walk(levelRoot);
  }

  materials.sort((left, right) =>
    normalizeRelativePath(left.relativePath).localeCompare(
      normalizeRelativePath(right.relativePath),
    ),
  );
  return {
    materials,
    ignoredExtensions,
    excludedDirectories,
    excludedFiles,
    unclassifiedFiles,
  };
}

function sourceHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(hash.digest('hex')));
  });
}

function deterministicId(prefix: string, value: string): string {
  return `${prefix}-${createHash('sha256').update(value).digest('hex').slice(0, 32)}`;
}

function safeObjectName(filename: string): string {
  return filename
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for the pharmacy seed.`);
  return value;
}

function isMissingObject(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const awsError = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    awsError.name === 'NotFound' || awsError.$metadata?.httpStatusCode === 404
  );
}

function existingRelativePath(content: string | null): string | undefined {
  if (!content) return undefined;
  const normalized = content
    .replace(/^file:\/\/\/?/i, '')
    .replace(/\\/g, '/')
    .toLowerCase();
  const marker = '/pharmacy/';
  const markerIndex = normalized.indexOf(marker);
  if (markerIndex < 0) return undefined;
  return normalizeRelativePath(normalized.slice(markerIndex + marker.length));
}

function metadataRelativePath(metadata: unknown): string | undefined {
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    Array.isArray(metadata)
  ) {
    return undefined;
  }
  const sourcePath = (metadata as Record<string, unknown>).sourceRelativePath;
  return typeof sourcePath === 'string'
    ? normalizeRelativePath(sourcePath)
    : undefined;
}

function metadataObject(metadata: unknown): Record<string, unknown> {
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    Array.isArray(metadata)
  ) {
    return {};
  }
  return metadata as Record<string, unknown>;
}

async function loadFileMappings(
  materials: CourseMaterial[],
): Promise<Map<string, FileMapping>> {
  const mappingsPath = path.resolve(__dirname, 'file-mappings.json');
  let raw: string;
  try {
    raw = await fs.readFile(mappingsPath, 'utf8');
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return new Map();
    }
    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid file-mappings.json structure at ${mappingsPath}.`);
  }

  const sourcePaths = new Set(
    materials.map((material) => normalizeAbsolutePath(material.absolutePath)),
  );
  const mappings = new Map<string, FileMapping>();
  for (const [sourcePath, value] of Object.entries(parsed)) {
    if (
      typeof value !== 'object' ||
      value === null ||
      !('key' in value) ||
      typeof value.key !== 'string' ||
      !value.key
    ) {
      continue;
    }
    const normalizedPath = normalizeAbsolutePath(sourcePath);
    if (!sourcePaths.has(normalizedPath)) continue;
    const fileId =
      'fileId' in value && typeof value.fileId === 'string'
        ? value.fileId
        : undefined;
    mappings.set(normalizedPath, { key: value.key, fileId });
  }
  return mappings;
}

function courseTitle(materials: CourseMaterial[]): string {
  const namedCourse = materials.find((material) => material.courseTitle);
  if (namedCourse?.courseTitle) return namedCourse.courseTitle;
  const first = materials[0];
  return `${DISCIPLINES[first.discipline].name} (${first.courseCode})`;
}

async function ensureAdminUser(
  prisma: ReturnType<typeof createSeedPrisma>['prisma'],
): Promise<string> {
  const adminRole = await prisma.role.findFirst({
    where: { name: 'admin' },
    select: { id: true },
  });
  if (!adminRole)
    throw new Error('Admin role not found. Run role seeding first.');

  const admin = await prisma.user.upsert({
    where: { email: 'admin@medical.edu' },
    update: {},
    create: {
      email: 'admin@medical.edu',
      firstName: 'System',
      lastName: 'Administrator',
      isActive: true,
    },
    select: { id: true },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
    update: {},
    create: { userId: admin.id, roleId: adminRole.id },
  });
  return admin.id;
}

async function importMaterials(
  scannedMaterials: CourseMaterial[],
  prisma: ReturnType<typeof createSeedPrisma>['prisma'],
  s3: S3Client,
  bucket: string,
): Promise<void> {
  const adminId = await ensureAdminUser(prisma);
  const explicitCodes = [
    ...new Set(
      scannedMaterials
        .map((material) => material.explicitCourseCode)
        .filter((code): code is string => Boolean(code)),
    ),
  ];
  const existingExplicitCourses = await prisma.course.findMany({
    where: { code: { in: explicitCodes } },
    select: { code: true },
  });
  const existingExplicitCodes = new Set(
    existingExplicitCourses
      .map((course) => course.code)
      .filter((code): code is string => code !== null),
  );
  const materials = scannedMaterials.map((material) => ({
    ...material,
    courseCode:
      material.explicitCourseCode &&
      existingExplicitCodes.has(material.explicitCourseCode)
        ? material.explicitCourseCode
        : material.courseCode,
  }));
  const courseIds = new Map<string, string>();
  const groups = new Map<string, CourseMaterial[]>();
  for (const material of materials) {
    const group = groups.get(material.courseCode) ?? [];
    group.push(material);
    groups.set(material.courseCode, group);
  }

  for (const [code, courseMaterials] of groups) {
    const first = courseMaterials[0];
    const discipline = DISCIPLINES[first.discipline];
    const category = await prisma.courseCategory.upsert({
      where: { slug: discipline.slug },
      update: { name: discipline.name, isActive: true },
      create: {
        name: discipline.name,
        slug: discipline.slug,
        description: `${discipline.name} course materials for the pharmacy programme.`,
        isActive: true,
      },
      select: { id: true },
    });

    const existingCourse = await prisma.course.findUnique({
      where: { code },
      select: { id: true },
    });
    const course =
      existingCourse ??
      (await prisma.course.create({
        data: {
          code,
          name: courseTitle(courseMaterials),
          title: courseTitle(courseMaterials),
          description: `Pharmacy course materials imported from the Level ${first.level} source folders.`,
          difficulty: CourseDifficulty.intermediate,
          status: CourseStatus.draft,
          categoryId: category.id,
          createdById: adminId,
          estimatedHours: 0,
          tags: [
            'pharmacy',
            discipline.slug,
            `level-${first.level}`,
            'source-materials-import',
          ],
        },
        select: { id: true },
      }));
    courseIds.set(code, course.id);
  }

  const existingMaterials = await prisma.material.findMany({
    where: { courseId: { in: [...courseIds.values()] } },
    select: {
      id: true,
      courseId: true,
      content: true,
      fileId: true,
      metadata: true,
      file: {
        select: { id: true, hash: true, key: true, size: true },
      },
    },
  });
  const existingByCourseAndPath = new Map<string, ExistingMaterial>();
  const existingFilesByHash = new Map<string, ExistingMaterial['file']>();
  for (const material of existingMaterials) {
    const existing = material as ExistingMaterial & {
      courseId: string | null;
      content: string | null;
    };
    if (existing.file?.hash && existing.file.key) {
      existingFilesByHash.set(existing.file.hash, existing.file);
    }
    const relativePath =
      metadataRelativePath(existing.metadata) ??
      existingRelativePath(existing.content);
    if (relativePath && existing.courseId) {
      existingByCourseAndPath.set(
        `${existing.courseId}\u0000${relativePath}`,
        existing,
      );
    }
  }

  const sourceMappings = await loadFileMappings(materials);
  let completed = 0;
  let uploaded = 0;
  const concurrency = 4;
  let nextIndex = 0;
  let failed = false;
  let failure: unknown;
  const workers = Array.from({ length: concurrency }, async () => {
    while (!failed) {
      const index = nextIndex++;
      if (index >= materials.length) return;
      const material = materials[index];
      try {
        const hash = await sourceHash(material.absolutePath);
        const extension = path.extname(material.filename).toLowerCase();
        const mapping = sourceMappings.get(
          normalizeAbsolutePath(material.absolutePath),
        );
        const reusableFile = existingFilesByHash.get(hash);
        const objectKey =
          mapping?.key ??
          reusableFile?.key ??
          `pharmacy/${hash.slice(0, 2)}/${hash}${extension}`;

        let stored = false;
        try {
          const head = await s3.send(
            new HeadObjectCommand({ Bucket: bucket, Key: objectKey }),
          );
          if (head.ContentLength !== material.size) {
            throw new Error(
              `R2 object size does not match source file ${material.relativePath}.`,
            );
          }
          if (head.Metadata?.sha256 && head.Metadata.sha256 !== hash) {
            throw new Error(
              `R2 object hash does not match source file ${material.relativePath}.`,
            );
          }
          stored = true;
        } catch (error) {
          if (!isMissingObject(error)) throw error;
        }

        if (!stored) {
          await s3.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: objectKey,
              Body: createReadStream(material.absolutePath),
              ContentLength: material.size,
              ContentType: material.mimeType,
              Metadata: { sha256: hash },
            }),
          );
          uploaded += 1;
        }

        const courseId = courseIds.get(material.courseCode);
        if (!courseId) {
          throw new Error(`Course ${material.courseCode} was not initialized.`);
        }
        const sourcePathKey = `${courseId}\u0000${normalizeRelativePath(material.relativePath)}`;
        const existing = existingByCourseAndPath.get(sourcePathKey);
        const fileId =
          mapping?.fileId ??
          existing?.fileId ??
          reusableFile?.id ??
          deterministicId('pharmacy-file', `${hash}:${extension}`);
        await prisma.file.upsert({
          where: { id: fileId },
          update: {
            filename: material.filename,
            mimetype: material.mimeType,
            size: material.size,
            key: objectKey,
            hash,
            uploadedById: adminId,
            updatedAt: new Date(),
          },
          create: {
            id: fileId,
            filename: material.filename,
            mimetype: material.mimeType,
            size: material.size,
            key: objectKey,
            hash,
            uploadedById: adminId,
          },
        });

        const materialId =
          existing?.id ??
          deterministicId(
            'pharmacy-material',
            `${material.courseCode}:${normalizeRelativePath(material.relativePath)}`,
          );
        const sourceRelativePath = material.relativePath.replace(/\\/g, '/');
        const metadata = {
          ...metadataObject(existing?.metadata),
          source: 'PHARMACY',
          sourceRelativePath,
          sourceLevel: material.level,
          sourceDiscipline: material.discipline,
        };
        await prisma.material.upsert({
          where: { id: materialId },
          update: {
            fileId,
            content: null,
            status: AcademicContentStatus.under_review,
            sourceCitation: `PHARMACY/${sourceRelativePath}`,
            metadata,
            updatedAt: new Date(),
          },
          create: {
            id: materialId,
            title: path.parse(material.filename).name,
            type: material.materialType,
            fileId,
            description: `Source folder: ${path.dirname(sourceRelativePath)}`,
            status: AcademicContentStatus.under_review,
            tags: [
              'pharmacy',
              material.discipline.toLowerCase(),
              `level-${material.level}`,
            ],
            sourceCitation: `PHARMACY/${sourceRelativePath}`,
            metadata,
            courseId,
            userId: adminId,
          },
        });

        completed += 1;
        if (completed % 50 === 0 || completed === materials.length) {
          console.log(
            `Imported ${completed}/${materials.length} materials (${uploaded} uploaded to R2).`,
          );
        }
      } catch (error) {
        failure = error;
        failed = true;
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw failure;
}

async function main(): Promise<void> {
  const root = path.resolve(SOURCE_ROOT);
  const {
    materials,
    ignoredExtensions,
    excludedDirectories,
    excludedFiles,
    unclassifiedFiles,
  } = await scanSource(root);
  const groups = new Map<string, CourseMaterial[]>();
  for (const material of materials) {
    const group = groups.get(material.courseCode) ?? [];
    group.push(material);
    groups.set(material.courseCode, group);
  }
  const summary = [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, courseMaterials]) => ({
      code,
      materials: courseMaterials.length,
      explicitCourseCodes: [
        ...new Set(
          courseMaterials
            .map((material) => material.explicitCourseCode)
            .filter((explicitCode): explicitCode is string =>
              Boolean(explicitCode),
            ),
        ),
      ],
      bytes: courseMaterials.reduce(
        (total, material) => total + material.size,
        0,
      ),
    }));
  console.log(
    JSON.stringify(
      {
        sourceRoot: root,
        levels: LEVELS,
        disciplines: Object.keys(DISCIPLINES),
        totalMaterials: materials.length,
        totalBytes: materials.reduce(
          (total, material) => total + material.size,
          0,
        ),
        excludedDirectories,
        excludedFiles,
        unclassifiedFiles,
        ignoredExtensions,
        courses: summary,
      },
      null,
      2,
    ),
  );

  if (!process.argv.includes('--apply')) {
    console.log(
      'Preflight only. Review source files for personal or patient identifiers before importing.',
    );
    return;
  }
  if (!process.argv.includes('--confirm-no-personal-data')) {
    throw new Error(
      'Review the selected materials for personal and patient identifiers, then pass --confirm-no-personal-data to upload them.',
    );
  }
  if (materials.length === 0) {
    throw new Error('No eligible pharmacy course materials were found.');
  }

  const s3 = new S3Client({
    region: 'auto',
    endpoint: requiredEnv('R2_ENDPOINT'),
    credentials: {
      accessKeyId: requiredEnv('R2_ACCESS_KEY_ID'),
      secretAccessKey: requiredEnv('R2_SECRET_ACCESS_KEY'),
    },
  });
  const bucket = requiredEnv('R2_BUCKET_NAME');
  const { pool, prisma } = createSeedPrisma();
  try {
    await importMaterials(materials, prisma, s3, bucket);
    console.log(
      `Seeded ${materials.length} pharmacy course materials across ${groups.size} course blocks.`,
    );
  } finally {
    s3.destroy();
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
