import { Role } from '@/shared/enums/role.enum';

const roleWorkspaces: { href: string; label: string; roles: Role[] }[] = [
  {
    href: '/dashboard',
    label: 'Learner workspace',
    roles: [Role.student, Role.instructor, Role.moderator, Role.admin],
  },
  { href: '/instructor', label: 'Instructor workspace', roles: [Role.instructor, Role.admin] },
  { href: '/moderator', label: 'Moderator workspace', roles: [Role.moderator, Role.admin] },
  { href: '/admin', label: 'Administrator workspace', roles: [Role.admin] },
];

export function getRoleSwitchItems(roles: Role[], pathname: string) {
  const activeWorkspace = roleWorkspaces.find(
    workspace => pathname === workspace.href || pathname.startsWith(`${workspace.href}/`)
  );
  const availableWorkspaces = roleWorkspaces.filter(workspace =>
    roles.some(role => workspace.roles.includes(role))
  );

  if (availableWorkspaces.length < 2) return [];
  return activeWorkspace
    ? availableWorkspaces.filter(workspace => workspace.href !== activeWorkspace.href)
    : availableWorkspaces;
}
