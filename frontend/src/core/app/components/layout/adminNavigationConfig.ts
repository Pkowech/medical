import {
  AlertCircle,
  BarChart3,
  Clock,
  GraduationCap,
  LayoutDashboard,
  LockKeyhole,
  FolderTree,
  Settings,
  Shield,
  Users,
  Bell,
  MessageSquareWarning,
  ServerCog,
  Library,
} from 'lucide-react';

const adminNavigationConfig = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    href: '/admin',
    icon: LayoutDashboard,
  },
  {
    id: 'student-dashboard',
    label: 'Student Dashboard',
    href: '/dashboard',
    icon: GraduationCap,
  },
  {
    id: 'management',
    label: 'Management',
    icon: Users,
    children: [
      {
        id: 'courses',
        label: 'Courses',
        href: '/admin/content',
        icon: GraduationCap,
      },
      {
        id: 'course-categories',
        label: 'Course Categories',
        href: '/admin/course-categories',
        icon: FolderTree,
      },
      {
        id: 'users',
        label: 'Users',
        href: '/admin/users',
        icon: Users,
      },
      {
        id: 'materials',
        label: 'Materials',
        href: '/admin/materials',
        icon: Library,
      },
      {
        id: 'assessment',
        label: 'Assessments',
        href: '/admin/assessment/quizzes',
        icon: GraduationCap,
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: BarChart3,
    children: [
      {
        id: 'analytics',
        label: 'System Analytics',
        href: '/admin/analytics',
        icon: BarChart3,
      },
      {
        id: 'performance',
        label: 'Performance',
        href: '/admin/performance',
        icon: AlertCircle,
      },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    icon: MessageSquareWarning,
    children: [
      {
        id: 'moderation',
        label: 'Moderation',
        href: '/admin/moderation',
        icon: MessageSquareWarning,
      },
      {
        id: 'notifications',
        label: 'Notifications',
        href: '/admin/notifications',
        icon: Bell,
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    href: '/admin/operations',
    icon: ServerCog,
  },
  {
    id: 'security',
    label: 'Access & Security',
    icon: LockKeyhole,
    children: [
      {
        id: 'roles',
        label: 'Roles & Permissions',
        href: '/admin/roles',
        icon: Shield,
      },
      {
        id: 'audit-logs',
        label: 'Audit Logs',
        href: '/admin/audit-logs',
        icon: Clock,
      },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    href: '/admin/settings',
    icon: Settings,
  },
];

export default adminNavigationConfig;
