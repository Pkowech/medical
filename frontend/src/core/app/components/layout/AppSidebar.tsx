'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  ChevronDown,
  ChevronLeft,
  Flame,
  FileText,
  Moon,
  Sun,
  Stethoscope,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { SidebarProps } from '@/shared/types/navigationInterface';
import { NavigationItemComponent } from './NavigationItem';
import { useLayoutStore } from '@/core/stores/useLayoutStore';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { UserMenu } from './UserMenu';
import { getRoleSwitchItems } from './roleSwitchItems';
import { InstallAppButton } from './InstallAppButton';
import { useMediaQuery } from '@/shared/hooks/useMediaQuery';
import { mobilePrimaryNavigation } from './mobileNavigationConfig';
import { healthcareProfileLabel } from '@/shared/utils/healthcareProfile';
import { markNotificationAsRead } from '@/features/community/notificationService';
import { useLearningStreak } from '@/shared/hooks/useProgress';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'medtrack.sidebar-collapsed.v1';

function cleanName(value: string | null | undefined): string {
  const name = value?.trim() ?? '';
  return /^(undefined|null)(?:\s+(undefined|null))*$/i.test(name) ? '' : name;
}

export function Sidebar({
  theme,
  toggleTheme,
  user,
  navigationItems,
  notifications,
  notificationsOpen,
  setNotificationsOpen,
  onNotificationRefresh,
}: SidebarProps) {
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    sidebarUserMenuOpen,
    setSidebarUserMenuOpen,
  } = useLayoutStore();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const sidebarRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedElement = useRef<HTMLElement | null>(null);
  const hasRestoredSidebarState = useRef(false);
  const notificationsButtonRef = useRef<HTMLButtonElement>(null);
  const notificationsMenuRef = useRef<HTMLDivElement>(null);
  const { logout } = useAuth();
  const { allRoles } = usePermissions();
  const router = useRouter();
  const pathname = usePathname();
  const [notificationActionError, setNotificationActionError] = useState<string | null>(null);
  const {
    streak,
    longestStreak,
    isLoading: isStreakLoading,
    error: streakError,
  } = useLearningStreak();
  const unreadNotifications = notifications.filter(notification => !notification.read);
  const isAdminNavigation = navigationItems.some(item => item.href === '/admin');
  const userDisplayName = user
    ? cleanName(user.fullName) ||
      [cleanName(user.firstName), cleanName(user.lastName)].filter(Boolean).join(' ') ||
      'User'
    : 'User';
  const menuUser = user
    ? {
        ...user,
        fullName: userDisplayName,
        firstName: cleanName(user.firstName) || null,
        lastName: cleanName(user.lastName) || null,
      }
    : user;
  const profileLabel = user ? healthcareProfileLabel(user) : '';
  const profileDetails =
    user && (user.specialization?.trim() || user.healthcareField) ? profileLabel : null;
  const accountRoleLabel = isAdminNavigation ? 'Administrator' : profileLabel;
  const roleSwitchItems = getRoleSwitchItems(allRoles, pathname);
  const visibleNavigationItems = isDesktop
    ? navigationItems.filter(item => item.href !== '/profile')
    : navigationItems.flatMap(item =>
        item.href === '/profile' || mobilePrimaryNavigation.some(tab => tab.href === item.href)
          ? (item.children ?? [])
          : [item]
      );

  useEffect(() => {
    try {
      const savedState = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (savedState !== null) setSidebarCollapsed(savedState === 'true');
    } catch (error) {
      console.warn('Could not restore sidebar preference:', error);
    } finally {
      hasRestoredSidebarState.current = true;
    }
  }, [setSidebarCollapsed]);

  useEffect(() => {
    if (!hasRestoredSidebarState.current) return;
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
    } catch (error) {
      console.warn('Could not save sidebar preference:', error);
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (isDesktop && sidebarOpen) setSidebarOpen(false);
  }, [isDesktop, sidebarOpen, setSidebarOpen]);

  useEffect(() => {
    if (isDesktop || !sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    previouslyFocusedElement.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
        return;
      }

      if (event.key !== 'Tab') return;

      const focusableElements = Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter(element => element.getClientRects().length > 0);
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const focusIsInside = sidebarRef.current?.contains(document.activeElement);

      if (!firstElement || !lastElement) return;
      if (event.shiftKey && (!focusIsInside || document.activeElement === firstElement)) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (!focusIsInside || document.activeElement === lastElement)) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocusedElement.current?.isConnected) {
        previouslyFocusedElement.current.focus();
      }
    };
  }, [isDesktop, setSidebarOpen, sidebarOpen]);

  useEffect(() => {
    if (!notificationsOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !notificationsMenuRef.current?.contains(target) &&
        !notificationsButtonRef.current?.contains(target)
      ) {
        setNotificationsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notificationsOpen, setNotificationsOpen]);

  const openNotification = async (notificationId: string) => {
    setNotificationActionError(null);
    try {
      await markNotificationAsRead(notificationId);
      onNotificationRefresh?.();
      router.push('/notifications');
      setNotificationsOpen(false);
    } catch (error) {
      console.error('Failed to open notification:', error);
      setNotificationActionError('Could not open this notification. Please try again.');
    }
  };

  return (
    <>
      {sidebarOpen && !isDesktop && (
        <button
          type="button"
          className="fixed inset-x-0 bottom-[calc(4.0625rem+env(safe-area-inset-bottom))] top-0 z-40 bg-slate-950/55 pt-[env(safe-area-inset-top)] backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
        />
      )}

      <nav
        ref={sidebarRef}
        id="app-sidebar"
        role={!isDesktop ? 'dialog' : undefined}
        aria-label={isDesktop ? 'Main navigation' : 'More navigation'}
        aria-modal={!isDesktop && sidebarOpen ? true : undefined}
        aria-hidden={!isDesktop && !sidebarOpen}
        inert={!isDesktop && !sidebarOpen}
        className={cn(
          'fixed inset-x-0 bottom-[calc(4.0625rem+env(safe-area-inset-bottom))] top-0 z-50 flex w-full max-w-none flex-col border-r border-border bg-card pt-[env(safe-area-inset-top)] shadow-2xl transition-[transform,width] duration-300 ease-out dark:border-border dark:bg-card sm:max-w-sm lg:static lg:inset-auto lg:z-auto lg:h-full lg:w-56 lg:max-w-none lg:translate-x-0 lg:pt-0 lg:shadow-none',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
          isDesktop && sidebarCollapsed && 'lg:w-[4.5rem]'
        )}
      >
        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-border dark:border-border',
            isDesktop && sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          )}
        >
          <Link
            href="/"
            aria-label="MedTrack Hub home"
            title={isDesktop && sidebarCollapsed ? 'MedTrack Hub' : undefined}
            className="flex min-w-0 items-center gap-2 text-lg font-bold tracking-tight text-blue-700 dark:text-blue-300"
          >
            <Stethoscope className="h-5 w-5 shrink-0" />
            {(!isDesktop || !sidebarCollapsed) && <span className="truncate">MedTrack Hub</span>}
          </Link>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-muted-foreground dark:hover:bg-card lg:hidden"
            aria-label="Close sidebar"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div
          role="group"
          className={cn(
            'mx-3 mt-2 shrink-0 rounded-xl border border-orange-200 bg-gradient-to-r from-orange-50 to-amber-100 text-orange-950 shadow-sm dark:border-orange-400/20 dark:from-orange-950/40 dark:to-amber-950/30 dark:text-orange-100 lg:mt-3',
            isDesktop && sidebarCollapsed
              ? 'mx-2 flex min-h-12 items-center justify-center p-2'
              : 'px-3 py-1.5 lg:py-2',
            isAdminNavigation && 'hidden'
          )}
          title={
            typeof streak === 'number' && typeof longestStreak === 'number'
              ? `Current learning streak: ${streak} days. Longest: ${longestStreak} days.`
              : (streakError?.message ?? 'Learning streak unavailable')
          }
          aria-label={
            isStreakLoading
              ? 'Learning streak loading'
              : `Learning streak: ${typeof streak === 'number' ? `${streak} days` : streakError ? 'unavailable' : 'not started'}`
          }
        >
          <div
            className={cn(
              'flex min-h-10 items-center gap-3',
              isDesktop && sidebarCollapsed && 'justify-center'
            )}
          >
            <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-200/80 text-orange-700 dark:bg-orange-400/15 dark:text-orange-300">
              <Flame aria-hidden="true" className="h-5 w-5" />
              {isDesktop && sidebarCollapsed && typeof streak === 'number' && streak > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-orange-600 px-1 text-[10px] font-bold text-white">
                  {streak}
                </span>
              )}
            </span>
            {(!isDesktop || !sidebarCollapsed) && (
              <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                <p className="truncate text-sm font-bold">
                  {isStreakLoading
                    ? 'Loading streak…'
                    : typeof streak === 'number'
                      ? `${streak} ${streak === 1 ? 'day' : 'days'}`
                      : streakError
                        ? 'Streak unavailable'
                        : 'No streak yet'}
                </p>
                {typeof streak === 'number' && streak >= 0 && (
                  <span className="shrink-0 text-[11px] font-medium text-orange-800/80 dark:text-orange-100/70">
                    {streak === 0 ? 'Start today' : 'Keep it going'}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain py-2 lg:gap-1 lg:py-4',
            isDesktop && sidebarCollapsed ? 'px-2' : 'px-3'
          )}
        >
          {!isDesktop && (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground">
              {isAdminNavigation ? 'Admin menu' : 'More'}
            </p>
          )}
          {visibleNavigationItems.map(item => (
            <NavigationItemComponent
              key={item.id}
              item={item}
              sidebarCollapsed={isDesktop && sidebarCollapsed}
              onClick={() => {
                if (window.innerWidth < 1024) setSidebarOpen(false);
              }}
              onExpandSidebar={() => setSidebarCollapsed(false)}
            />
          ))}
          <Link
            href="/notes"
            onClick={() => {
              if (window.innerWidth < 1024) setSidebarOpen(false);
            }}
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            title={isDesktop && sidebarCollapsed ? 'My notes' : undefined}
          >
            <FileText aria-hidden="true" className="h-5 w-5 shrink-0" />
            {(!isDesktop || !sidebarCollapsed) && <span>My notes</span>}
          </Link>
        </div>

        <div
          className={cn(
            'shrink-0 border-t border-border py-2 dark:border-border lg:py-3',
            isDesktop && sidebarCollapsed ? 'px-2' : 'px-3'
          )}
        >
          <div className="flex items-center gap-1 lg:flex-col lg:items-stretch">
            <div
              className={cn(
                'relative min-w-0 lg:w-full lg:flex-none',
                isDesktop && sidebarCollapsed ? 'w-full' : 'flex-1'
              )}
            >
              <button
                ref={notificationsButtonRef}
                type="button"
                onClick={() => {
                  setNotificationActionError(null);
                  setNotificationsOpen(!notificationsOpen);
                }}
                className={cn(
                  'relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-secondary',
                  isDesktop && sidebarCollapsed && 'justify-center px-0'
                )}
                aria-label={`Notifications${unreadNotifications.length ? ` (${unreadNotifications.length} unread)` : ''}`}
                aria-expanded={notificationsOpen}
                aria-haspopup="dialog"
                aria-controls="sidebar-notifications"
                title={isDesktop && sidebarCollapsed ? 'Notifications' : undefined}
              >
                <Bell aria-hidden="true" className="h-5 w-5 shrink-0" />
                {(!isDesktop || !sidebarCollapsed) && (
                  <span className="flex-1 text-left">Notifications</span>
                )}
                {unreadNotifications.length > 0 && (
                  <span
                    className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-semibold text-white"
                    aria-live="polite"
                  >
                    {unreadNotifications.length}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div
                  ref={notificationsMenuRef}
                  id="sidebar-notifications"
                  className={cn(
                    'absolute z-[60] overflow-hidden rounded-xl border border-border bg-card shadow-xl dark:bg-card',
                    isDesktop && sidebarCollapsed
                      ? 'left-full top-0 ml-2 w-80'
                      : 'bottom-full left-0 mb-2 w-full'
                  )}
                  role="dialog"
                  aria-label="Unread notifications"
                >
                  <div className="flex items-center justify-between border-b border-border bg-muted/50 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        router.push('/notifications');
                        setNotificationsOpen(false);
                      }}
                      className="font-semibold text-foreground"
                    >
                      Notifications
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="rounded p-1 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      aria-label="Close notifications"
                    >
                      <X aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </div>
                  {notificationActionError && (
                    <p className="px-4 py-2 text-sm text-destructive" role="alert">
                      {notificationActionError}
                    </p>
                  )}
                  <div className="max-h-[50vh] overflow-y-auto">
                    {unreadNotifications.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          router.push('/notifications');
                          setNotificationsOpen(false);
                        }}
                        className="w-full px-4 py-6 text-left text-sm text-muted-foreground hover:bg-muted"
                      >
                        No unread notifications. View all notifications
                      </button>
                    ) : (
                      unreadNotifications.map(notification => (
                        <button
                          key={notification.id}
                          type="button"
                          onClick={() => void openNotification(notification.id)}
                          className="w-full border-b border-border bg-blue-50/60 px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-blue-900/20"
                        >
                          <span className="block truncate text-sm font-medium text-foreground">
                            {notification.title}
                          </span>
                          <span className="mt-1 block line-clamp-2 text-sm text-muted-foreground">
                            {notification.message}
                          </span>
                          <span className="mt-2 block text-xs text-muted-foreground">
                            {notification.createdAt
                              ? new Date(notification.createdAt).toLocaleDateString()
                              : ''}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <div
              className={cn(
                'flex items-center gap-1 lg:w-full lg:justify-between',
                isDesktop && sidebarCollapsed && 'lg:w-auto lg:flex-col lg:items-center'
              )}
            >
              <InstallAppButton compact={isDesktop && sidebarCollapsed} />
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-secondary"
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              >
                {theme === 'dark' ? (
                  <Sun aria-hidden="true" className="h-5 w-5 text-primary" />
                ) : (
                  <Moon aria-hidden="true" className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {user && (
          <div
            className={cn(
              'relative shrink-0 border-t border-border dark:border-border',
              isDesktop && sidebarCollapsed ? 'p-2' : 'p-2 lg:p-3'
            )}
          >
            <button
              type="button"
              onClick={() => setSidebarUserMenuOpen(!sidebarUserMenuOpen)}
              onKeyDown={event => {
                if (event.key === 'Escape' && sidebarUserMenuOpen) {
                  setSidebarUserMenuOpen(false);
                }
              }}
              className={cn(
                'flex min-h-12 w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-secondary',
                isDesktop && sidebarCollapsed && 'justify-center'
              )}
              aria-label="Account menu"
              aria-expanded={sidebarUserMenuOpen}
              aria-haspopup="menu"
              title={
                isDesktop && sidebarCollapsed
                  ? `${userDisplayName} · ${accountRoleLabel}`
                  : undefined
              }
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-200">
                <span className="text-sm font-semibold">
                  {userDisplayName.charAt(0).toUpperCase()}
                </span>
              </span>
              {(!isDesktop || !sidebarCollapsed) && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {userDisplayName}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {accountRoleLabel}
                    </span>
                    {isAdminNavigation && profileDetails && (
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {profileDetails}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                  />
                </>
              )}
            </button>
            <UserMenu
              user={menuUser}
              logout={logout}
              isOpen={sidebarUserMenuOpen}
              setIsOpen={setSidebarUserMenuOpen}
              direction="up"
              roleSwitchItems={roleSwitchItems}
              className={cn(isDesktop && 'left-0 right-auto')}
            />
            {isDesktop && sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="mt-2 hidden w-full items-center justify-center rounded-lg p-2 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-muted-foreground dark:hover:bg-card lg:flex"
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </nav>
    </>
  );
}

export default Sidebar;
