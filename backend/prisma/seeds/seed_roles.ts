import 'dotenv/config';
import { PrismaClient, Permission } from '@prisma/client';
import { createSeedPrisma } from './seed-db';

if (process.env.NODE_ENV === 'production') {
  throw new Error(
    'The development role seed is disabled in production. Default roles are initialized by the application.',
  );
}

const { pool: _seedPool, prisma } = createSeedPrisma();

async function main() {
  console.log('Start seeding roles...');
  try {
    // Create Roles
    console.log('Creating admin role...');
    const adminRole = await prisma.role.upsert({
      where: { name: 'admin' },
      update: {},
      create: {
        name: 'admin',
        description: 'Administrator role with full access',
        isSystem: true,
        hierarchyLevel: 100,
        color: '#FF0000',
        isActive: true,
      },
    });

    console.log('Creating student role...');
    const studentRole = await prisma.role.upsert({
      where: { name: 'student' },
      update: {},
      create: {
        name: 'student',
        description: 'Student role with access to learning materials',
        isSystem: true,
        hierarchyLevel: 10,
        color: '#0000FF',
        isActive: true,
      },
    });

    console.log('Creating moderator role...');
    const moderatorRole = await prisma.role.upsert({
      where: { name: 'moderator' },
      update: {},
      create: {
        name: 'moderator',
        description: 'Moderator role with community management access',
        isSystem: true,
        hierarchyLevel: 50,
        color: '#00FF00',
        isActive: true,
      },
    });

    console.log('Creating instructor role...');
    const instructorRole = await prisma.role.upsert({
      where: { name: 'instructor' },
      update: {},
      create: {
        name: 'instructor',
        description: 'Instructor role with course management access',
        isSystem: true,
        hierarchyLevel: 40,
        color: '#FFA500',
        isActive: true,
      },
    });

    console.log(
      `Created roles: ${adminRole.name}, ${studentRole.name}, ${moderatorRole.name}, ${instructorRole.name}`,
    );
  } catch (error) {
    console.error('Error seeding roles:', error);
    throw error;
  }

  try {
    // Define Permissions
    // Keep this development seed aligned with RoleInitializationService and
    // the Permission resource/action columns in schema.prisma.
    const allPermissions = [
      ['manage_users', 'users', 'manage', 'users'],
      ['manage_content', 'content', 'manage', 'content'],
      ['manage_courses', 'courses', 'manage', 'courses'],
      ['view_analytics', 'analytics', 'read', 'analytics'],
      ['manage_settings', 'settings', 'manage', 'settings'],
      ['manage_roles', 'roles', 'manage', 'roles'],
      ['create_content', 'content', 'create', 'content'],
      ['manage_students', 'students', 'manage', 'users'],
      ['access_courses', 'courses', 'read', 'courses'],
      ['manage_study_groups', 'groups', 'manage', 'groups'],
      ['join_study_groups', 'groups', 'read', 'groups'],
      ['create_study_group', 'groups', 'create', 'groups'],
      ['manage_own_study_groups', 'groups', 'manage_own', 'groups'],
      ['view_progress', 'analytics', 'read', 'analytics'],
      ['approve_content', 'content', 'update', 'content'],
      ['view_public_courses', 'courses', 'read', 'courses'],
      ['view_course_previews', 'courses', 'read', 'courses'],
      ['view_public_content', 'content', 'read', 'content'],
      ['take_assessments', 'assessments', 'create', 'assessments'],
      ['view_personal_analytics', 'analytics', 'read', 'analytics'],
      ['manage_profile', 'profile', 'manage', 'users'],
      ['moderate_content', 'content', 'update', 'content'],
      ['view_community_analytics', 'analytics', 'read', 'analytics'],
      ['manage_assessments', 'assessments', 'manage', 'assessments'],
      ['view_content_analytics', 'analytics', 'read', 'analytics'],
      ['manage_system', 'system', 'manage', 'system'],
      ['view_audit_logs', 'audit', 'read', 'system'],
      ['read_users', 'users', 'read', 'users'],
      ['read_own_profile', 'profile', 'read', 'users'],
    ] as const;

    const createdPermissions: { [key: string]: Permission } = {};
    for (const [permName, resource, action, category] of allPermissions) {
      const permission = await prisma.permission.upsert({
        where: { name: permName },
        update: { resource, action, category, isActive: true },
        create: {
          name: permName,
          description: `Permission to ${permName.replace(/_/g, ' ')}`,
          resource,
          action,
          category,
        },
      });
      createdPermissions[permName] = permission;
    }

    const permissionNames = allPermissions.map(([name]) => name);
    const permissionsForRole = {
      admin: permissionNames,
      student: [
        'access_courses',
        'join_study_groups',
        'view_progress',
        'take_assessments',
        'view_personal_analytics',
        'manage_profile',
        'view_public_content',
        'view_course_previews',
        'view_public_courses',
        'create_study_group',
        'manage_own_study_groups',
        'read_own_profile',
      ],
      moderator: [
        'manage_students',
        'access_courses',
        'join_study_groups',
        'view_progress',
        'moderate_content',
        'view_community_analytics',
        'manage_study_groups',
        'read_own_profile',
        'view_personal_analytics',
        'manage_profile',
        'view_public_content',
        'view_course_previews',
        'view_public_courses',
        'create_study_group',
        'manage_own_study_groups',
        'take_assessments',
      ],
      instructor: [
        'create_content',
        'manage_courses',
        'view_analytics',
        'manage_students',
        'approve_content',
        'manage_assessments',
        'view_content_analytics',
        'create_study_group',
        'manage_own_study_groups',
        'read_own_profile',
        'access_courses',
        'join_study_groups',
        'view_progress',
        'take_assessments',
        'view_personal_analytics',
        'manage_profile',
        'view_public_content',
        'view_course_previews',
        'view_public_courses',
      ],
    } as const;

    // Update Roles with Permissions
    console.log('Assigning permissions to roles...');

    // Admin Role Permissions
    const adminRole = await prisma.role.findUnique({
      where: { name: 'admin' },
      include: { permissions: true },
    });
    if (adminRole) {
      // Delete existing permissions for admin role
      await prisma.rolePermission.deleteMany({
        where: { roleId: adminRole.id },
      });

      // Create new permissions
      await prisma.rolePermission.createMany({
        data: permissionsForRole.admin.map((permName) => ({
          roleId: adminRole.id,
          permissionId: createdPermissions[permName].id,
          assignedAt: new Date(),
        })),
      });
    }

    // Student Role Permissions
    const studentRole = await prisma.role.findUnique({
      where: { name: 'student' },
      include: { permissions: true },
    });
    if (studentRole) {
      await prisma.rolePermission.deleteMany({
        where: { roleId: studentRole.id },
      });

      await prisma.rolePermission.createMany({
        data: permissionsForRole.student.map((permName) => ({
          roleId: studentRole.id,
          permissionId: createdPermissions[permName].id,
          assignedAt: new Date(),
        })),
      });
    }

    // Moderator Role Permissions
    const moderatorRole = await prisma.role.findUnique({
      where: { name: 'moderator' },
      include: { permissions: true },
    });
    if (moderatorRole) {
      await prisma.rolePermission.deleteMany({
        where: { roleId: moderatorRole.id },
      });

      await prisma.rolePermission.createMany({
        data: permissionsForRole.moderator.map((permName) => ({
          roleId: moderatorRole.id,
          permissionId: createdPermissions[permName].id,
          assignedAt: new Date(),
        })),
      });
    }

    // Instructor Role Permissions
    const instructorRole = await prisma.role.findUnique({
      where: { name: 'instructor' },
      include: { permissions: true },
    });
    if (instructorRole) {
      await prisma.rolePermission.deleteMany({
        where: { roleId: instructorRole.id },
      });

      await prisma.rolePermission.createMany({
        data: permissionsForRole.instructor.map((permName) => ({
          roleId: instructorRole.id,
          permissionId: createdPermissions[permName].id,
          assignedAt: new Date(),
        })),
      });
    }

    console.log('Roles and permissions seeded successfully.');
  } catch (error) {
    console.error('Error seeding roles and permissions:', error);
    throw error;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    try {
      await prisma.$disconnect();
    } catch (e) {
      console.warn('Error disconnecting prisma:', e);
    }
    try {
      await _seedPool.end();
    } catch (e) {
      console.warn('Error ending seed pool:', e);
    }
  });
