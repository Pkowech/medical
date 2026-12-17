import UploadMaterialPage from '@/features/materials/components/UploadMaterialPage';
import { getPageMetadata } from '@/core/metadata/pageMetadata';
import type { Metadata } from 'next';

export const metadata: Metadata = getPageMetadata('/knowledge-vault/upload');

export default function KnowledgeVaultUploadPage() {
  return <UploadMaterialPage />;
}
