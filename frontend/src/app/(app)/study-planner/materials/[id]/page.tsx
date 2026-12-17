import { redirect } from 'next/navigation';

type LegacyMaterialRouteProps = {
  params: Promise<{ id: string }>;
};

export default async function LegacyMaterialRoute({ params }: LegacyMaterialRouteProps) {
  const { id } = await params;
  redirect(`/knowledge-vault/${encodeURIComponent(id)}`);
}
