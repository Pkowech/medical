// frontend/src/app/(app)/gamification/page.tsx

'use client';

import React from 'react';
import { UserPointsWidget } from '@/features/community/gamification/components/UserPointsWidget';
import { BadgesDisplay } from '@/features/community/gamification/components/BadgesDisplay';
import { Leaderboard } from '@/features/community/gamification/components/Leaderboard';
import Link from 'next/link';
import { ArrowRight, BookOpen, CalendarDays, Trophy } from 'lucide-react';

export default function GamificationPage() {
  return (
    <div className="space-y-5 sm:space-y-8">
      <section className="rounded-2xl bg-gradient-to-br from-indigo-700 via-blue-700 to-cyan-700 p-5 text-white shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Trophy aria-hidden="true" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-blue-100">Your learning momentum</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">
              Small study sessions add up.
            </h2>
            <p className="mt-2 max-w-xl text-sm text-blue-100">
              Keep building knowledge one focused session at a time.
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:flex">
          <Link
            href="/courses"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-white px-4 text-sm font-semibold text-indigo-800 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-indigo-700"
          >
            <BookOpen aria-hidden="true" className="h-4 w-4" />
            Continue studying
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link
            href="/study-planner/schedule"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/40 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <CalendarDays aria-hidden="true" className="h-4 w-4" />
            Plan a session
          </Link>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3 lg:gap-8">
        <div className="lg:col-span-1">
          <UserPointsWidget />
        </div>
        <div className="lg:col-span-2">
          <BadgesDisplay />
        </div>
      </div>

      <Leaderboard />
    </div>
  );
}
