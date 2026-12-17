'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BookOpen,
  CalendarDays,
  ClipboardList,
  FileText,
  GraduationCap,
  Lightbulb,
  Search,
  Settings,
  Star,
  Target,
  TrendingUp,
  Trophy,
  UserRound,
  Users,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';

type DashboardSection = 'home' | 'courses' | 'study' | 'progress' | 'profile';
type SubNavigationItem = { href: string; label: string; icon: typeof BookOpen };

const sectionNavigation: Record<DashboardSection, SubNavigationItem[]> = {
  home: [
    { href: '/dashboard#home-learning', label: 'Learning', icon: GraduationCap },
    { href: '/dashboard#home-quick-actions', label: 'Quick actions', icon: ClipboardList },
    { href: '/dashboard#home-workspace', label: 'All areas', icon: Search },
  ],
  courses: [
    { href: '/courses#course-progress', label: 'Mine', icon: BookOpen },
    { href: '/courses#courses-discover', label: 'Discover', icon: Search },
    { href: '/courses#courses-recommended', label: 'For you', icon: Star },
  ],
  study: [
    { href: '/study-planner/schedule', label: 'Schedule', icon: CalendarDays },
    { href: '/study-planner/goals', label: 'Goals', icon: Target },
    { href: '/knowledge-vault', label: 'Materials', icon: BookOpen },
    { href: '/knowledge-vault/upload', label: 'Upload', icon: Upload },
  ],
  progress: [
    { href: '/progress#course-progress', label: 'Course progress', icon: TrendingUp },
    { href: '/progress#peer-comparison', label: 'Peer comparison', icon: Users },
    { href: '/progress#progress-insights', label: 'Insights', icon: Lightbulb },
    { href: '/progress#progress-mastery', label: 'Mastery', icon: Target },
    { href: '/progress#progress-activity', label: 'Activity', icon: Activity },
  ],
  profile: [
    { href: '/profile#profile-overview', label: 'Overview', icon: UserRound },
    { href: '/profile/edit', label: 'Edit profile', icon: FileText },
    { href: '/profile/sessions', label: 'Sessions', icon: Activity },
    { href: '/settings', label: 'Settings', icon: Settings },
    { href: '/gamification', label: 'Achievements', icon: Trophy },
  ],
};

const sectionBasePaths: Record<DashboardSection, string> = {
  home: '/dashboard',
  courses: '/courses',
  study: '/study-planner',
  progress: '/progress',
  profile: '/profile',
};

function getDashboardSection(pathname: string): DashboardSection | null {
  if (pathname === '/dashboard') return 'home';
  if (pathname.startsWith('/courses') || pathname.startsWith('/learning-paths')) return 'courses';
  if (
    pathname.startsWith('/study-planner') ||
    pathname.startsWith('/knowledge-vault') ||
    pathname.startsWith('/assessment') ||
    pathname.startsWith('/quiz/')
  ) {
    return 'study';
  }
  if (pathname.startsWith('/progress')) return 'progress';
  if (
    pathname.startsWith('/profile') ||
    pathname === '/settings' ||
    pathname.startsWith('/gamification') ||
    pathname.startsWith('/rewards')
  ) {
    return 'profile';
  }
  return null;
}

export function MobileCategoryNav() {
  const pathname = usePathname() ?? '/dashboard';
  const [currentHash, setCurrentHash] = useState('');
  const section = getDashboardSection(pathname);

  useEffect(() => {
    const updateHash = () => setCurrentHash(window.location.hash);
    updateHash();
    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, [pathname]);

  // Home already has the persistent primary tab bar and is designed to scroll
  // through its sections, so a second navigation strip only adds clutter.
  const isStudyPlannerLanding = pathname === '/study-planner' || pathname === '/study-planner/';
  if (!section || section === 'home' || isStudyPlannerLanding) return null;

  const items = sectionNavigation[section];

  return (
    <nav
      aria-label={`${section} section navigation`}
      className="border-t border-border/50 px-3 py-2.5 lg:hidden"
    >
      <div
        className="mx-auto grid max-w-xl rounded-full border border-border/70 bg-background/40 p-1"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item, index) => {
          const [itemPath, hash] = item.href.split('#');
          const itemHash = hash ? `#${hash}` : '';
          const isSectionBasePath =
            pathname === sectionBasePaths[section] ||
            pathname.startsWith(`${sectionBasePaths[section]}/`);
          const isActive =
            (itemPath === pathname && itemHash === currentHash) ||
            (itemPath === sectionBasePaths[section] && !currentHash && index === 0 && isSectionBasePath) ||
            (!itemHash && itemPath === pathname);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              title={item.label}
              className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-full px-1 py-1.5 text-[10px] leading-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                isActive
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              }`}
            >
              <Icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
              <span className="line-clamp-2 text-center">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
