import type { Metadata } from 'next';
import { getPageMetadata } from '@/core/metadata/pageMetadata';
import { NotesLibrary } from '@/features/courses/components/NotesLibrary';

export const metadata: Metadata = getPageMetadata('/notes');

export default function NotesPage() {
  return <NotesLibrary />;
}
