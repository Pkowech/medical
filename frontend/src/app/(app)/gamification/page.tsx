import { AchievementsPanel } from '@/features/community/gamification/components/AchievementsPanel';

export default function AchievementsPage() {
  return (
    <div className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-4 sm:space-y-5">
      <header className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">Your learning milestones</p>
        <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground sm:text-2xl">Achievements</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          See the milestones you have earned and what you are working toward next.
        </p>
      </header>
      <AchievementsPanel />
    </div>
  );
}
