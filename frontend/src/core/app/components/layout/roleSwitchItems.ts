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
  return roleWorkspaces.filter(
    workspace =>
      roles.some(role => workspace.roles.includes(role)) &&
      pathname !== workspace.href &&
      !pathname.startsWith(`${workspace.href}/`)
  );
}
