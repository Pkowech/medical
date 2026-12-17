import { redirect } from 'next/navigation';

type LegacyQuizRouteProps = {
  params: Promise<{ unitId: string }>;
};

export default async function LegacyQuizRoute({ params }: LegacyQuizRouteProps) {
  const { unitId } = await params;
  redirect(`/quiz/unit/${encodeURIComponent(unitId)}`);
}
