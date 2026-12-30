'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BookOpen,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  Library,
  ShieldCheck,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import type { User } from '@/shared/types/authInterface';
import type { NavigationItem } from '@/shared/types/navigationInterface';
import { mobilePrimaryNavigation } from './mobileNavigationConfig';
import { UserMenu } from './UserMenu';
import { getRoleSwitchItems } from './roleSwitchItems';

const adminPrimaryNavigation = [
  { href: '/admin', label: 'Home' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/content', label: 'Content' },
  { href: '/admin/analytics', label: 'Insights' },
  { href: '/admin/settings', label: 'Settings' },
] as const;

const instructorPrimaryNavigation = [
  { href: '/instructor', label: 'Home', icon: LayoutDashboard },
  { href: '/instructor/content', label: 'Courses', icon: BookOpen },
  { href: '/instructor/quiz-authoring', label: 'Assessments', icon: ClipboardList },
  { href: '/instructor/materials', label: 'Materials', icon: Library },
];

const moderatorPrimaryNavigation = [
  { href: '/moderator', label: 'Review', icon: ShieldCheck },
  { href: '/dashboard', label: 'Student', icon: GraduationCap },
  { href: '/courses', label: 'Courses', icon: BookOpen },
  { href: '/progress', label: 'Progress', icon: TrendingUp },
];

interface MobileNavigationTab {
  href: string;
  label: string;
  icon: NavigationItem['icon'];
}

function findNavigationItem(items: NavigationItem[], href: string): NavigationItem | undefined {
  for (const item of items) {
    if (item.href === href) return item;
    const childMatch = item.children && findNavigationItem(item.children, href);
    if (childMatch) return childMatch;
  }
}

interface MobileTabBarProps {
  navigationItems: NavigationItem[];
  user: User | null;
}

export function MobileTabBar({ navigationItems, user }: MobileTabBarProps) {
  const pathname = usePathname();
  const { logout } = useAuth();
  const { allRoles } = usePermissions();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const isAdminWorkspace = pathname === '/admin' || pathname.startsWith('/admin/');
  const isInstructorWorkspace = pathname === '/instructor' || pathname.startsWith('/instructor/');
  const isModeratorWorkspace = pathname === '/moderator' || pathname.startsWith('/moderator/');
  const availableTabs: MobileNavigationTab[] = isAdminWorkspace
    ? adminPrimaryNavigation.flatMap(tab => {
        const item = findNavigationItem(navigationItems, tab.href);
        return item ? [{ ...tab, icon: item.icon }] : [];
      })
    : isInstructorWorkspace
      ? instructorPrimaryNavigation
      : isModeratorWorkspace
        ? moderatorPrimaryNavigation
        : mobilePrimaryNavigation
            .filter(tab => tab.href !== '/profile')
            .flatMap(tab => {
              const item = navigationItems.find(candidate => candidate.href === tab.href);
              return item ? [{ ...tab, icon: item.icon }] : [];
            });
  const roleSwitchItems = getRoleSwitchItems(allRoles, pathname);
  const showAccountTab = Boolean(user);
  const isAccountRoute = ['/profile', '/settings', '/gamification', '/rewards'].some(
    route => pathname === route || pathname.startsWith(`${route}/`)
  );

  if (!availableTabs.length) return null;

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[60] px-3 lg:hidden"
    >
      <div
        className="mx-auto grid h-[4.25rem] max-w-lg rounded-full border border-border/80 bg-card/90 px-2 shadow-[0_8px_28px_rgba(15,23,42,0.22)] backdrop-blur-xl dark:bg-card/90"
        style={{
          gridTemplateColumns: `repeat(${availableTabs.length + Number(showAccountTab)}, minmax(0, 1fr))`,
        }}
      >
        {availableTabs.map(({ href, label, icon: Icon }) => {
          const isWorkspaceTabActive = isAdminWorkspace
            ? pathname === href ||
              (href !== '/admin' && pathname.startsWith(`${href}/`)) ||
              (href === '/admin/content' &&
                ['/admin/materials/', '/admin/assessment/'].some(prefix =>
                  pathname.startsWith(prefix)
                )) ||
              (href === '/admin/analytics' && pathname === '/admin/performance')
            : pathname === href ||
              (href !== '/instructor' && href !== '/moderator' && pathname.startsWith(`${href}/`));
          const isLearnerRouteActive =
            !isAdminWorkspace &&
            !isInstructorWorkspace &&
            !isModeratorWorkspace &&
            ((href === '/courses' && pathname.startsWith('/learning-paths')) ||
              (href === '/study-planner' &&
                (pathname.startsWith('/knowledge-vault') || pathname.startsWith('/assessment'))));
          const isActive = isWorkspaceTabActive || isLearnerRouteActive;

          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-full px-1 text-[11px] font-medium transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary motion-reduce:transition-none ${
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              }`}
            >
              <Icon
                aria-hidden="true"
                className="h-[18px] w-[18px] transition-transform motion-reduce:transition-none"
              />
              <span className="max-w-full truncate">{label}</span>
            </Link>
          );
        })}
        {showAccountTab && user && (
          <div className="relative flex min-w-0 items-center justify-center">
            <button
              type="button"
              aria-label="Account"
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              onClick={() => setAccountMenuOpen(open => !open)}
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-full px-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                accountMenuOpen || isAccountRoute
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              }`}
            >
              <UserRound aria-hidden="true" className="h-[18px] w-[18px]" />
              <span>Account</span>
            </button>
            <UserMenu
              user={user}
              logout={logout}
              isOpen={accountMenuOpen}
              setIsOpen={setAccountMenuOpen}
              direction="up"
              roleSwitchItems={roleSwitchItems}
              className="right-0"
            />
          </div>
        )}
      </div>
    </nav>
  );
}
