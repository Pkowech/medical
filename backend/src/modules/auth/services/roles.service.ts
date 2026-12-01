import { Injectable, NotFoundException, Logger, BadRequestException } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { Role, Permission } from '@prisma/client';
import { Role as RoleEnum } from '../constants/role.constants';

interface RoleWithPermissions extends Role {
  permissions: Permission[];
}

@Injectable()
export class RolesService {
  private readonly logger = new Logger(RolesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async findRoleByName(name: RoleEnum): Promise<Role> {
    const role = await this.prisma.role.findUnique({
      where: { name },
    });

    if (!role) {
      throw new NotFoundException(`Role with name "${name}" not found.`);
    }

    return role;
  }

  async findOrCreateRole(name: RoleEnum): Promise<Role> {
    return this.prisma.role.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  /**
   * Get user roles with permissions using optimized single query
   * Reduces N+1 query problem from 5-6 queries to 1 query
   */
  async getUserRolesWithPermissions(
    userId: string,
  ): Promise<RoleWithPermissions[]> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          userRoles: {
            select: {
              role: {
                include: {
                  permissions: {
                    include: {
                      permission: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!user) {
        this.logger.warn(`User not found: ${userId}`);
        return [];
      }

      return user.userRoles.map((ur) => ({
        ...ur.role,
        permissions: ur.role.permissions.map((rp) => rp.permission),
      }));
    } catch (error) {
      this.logger.error(
        `Error fetching roles with permissions for user ${userId}:`,
        error,
      );
      return [];
    }
  }

  /**
   * Get flat list of permission names for a user
   * Optimized for authorization checks
   */
  async getUserPermissionNames(userId: string): Promise<string[]> {
    try {
      const roles = await this.getUserRolesWithPermissions(userId);
      const permissions = new Set<string>();

      roles.forEach((role) => {
        role.permissions.forEach((permission) => {
          permissions.add(permission.name);
        });
      });

      return Array.from(permissions);
    } catch (error) {
      this.logger.error(
        `Error fetching permission names for user ${userId}:`,
        error,
      );
      return [];
    }
  }

  async createRole(roleData: {
    name: RoleEnum;
    description?: string;
    color?: string;
    hierarchyLevel?: number;
    permissionNames?: string[];
  }): Promise<Role> {
    const permissions = roleData.permissionNames?.length
      ? await this.prisma.permission.findMany({
          where: { name: { in: roleData.permissionNames }, isActive: true },
          select: { id: true, name: true },
        })
      : [];
    if (
      roleData.permissionNames?.length &&
      permissions.length !== new Set(roleData.permissionNames).size
    ) {
      throw new BadRequestException('One or more permissions are unknown or inactive.');
    }
    return this.prisma.role.create({
      data: {
        name: roleData.name,
        description: roleData.description,
        color: roleData.color,
        hierarchyLevel: roleData.hierarchyLevel ?? 0,
        isActive: true,
        permissions: {
          create: permissions.map(permission => ({
            permissionId: permission.id,
          })),
        },
      },
      include: { permissions: { include: { permission: true } } },
    });
  }

  async updateRole(
    id: string,
    roleData: {
      name?: RoleEnum;
      description?: string;
      color?: string;
      hierarchyLevel?: number;
      isActive?: boolean;
      permissionNames?: string[];
    },
  ): Promise<Role> {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) {
      throw new NotFoundException(`Role '${id}' was not found.`);
    }
    let permissions:
      | Array<{ id: string; name: string }>
      | undefined;
    if (roleData.permissionNames !== undefined) {
      permissions = await this.prisma.permission.findMany({
        where: { name: { in: roleData.permissionNames }, isActive: true },
        select: { id: true, name: true },
      });
      if (permissions.length !== new Set(roleData.permissionNames).size) {
        throw new BadRequestException('One or more permissions are unknown or inactive.');
      }
    }
    return this.prisma.role.update({
      where: { id },
      data: {
        name: roleData.name,
        description: roleData.description,
        color: roleData.color,
        hierarchyLevel: roleData.hierarchyLevel,
        isActive: roleData.isActive,
        ...(permissions
          ? {
              permissions: {
                deleteMany: {},
                create: permissions.map(permission => ({
                  permissionId: permission.id,
                })),
              },
            }
          : {}),
      },
    });
  }

  async deleteRole(id: string): Promise<Role> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        userRoles: {
          where: { user: { isActive: true, isLocked: false } },
        },
      },
    });
    if (!role) {
      throw new NotFoundException(`Role '${id}' was not found.`);
    }
    if (role.isSystem) {
      throw new BadRequestException('System roles cannot be deactivated.');
    }
    if (role.name === 'admin' && role.userRoles.length > 0) {
      throw new BadRequestException(
        'The administrator role cannot be deactivated while active administrators are assigned.',
      );
    }
    return this.prisma.role.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
