// src/common/guards/roles.guard.ts
import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getUserPrimaryRole } from '../utils/role.util';
import { rolesKey, resourceKey, actionKey } from '../constants/auth.constants';
import { RolesService } from '#modules/auth/services/roles.service';

@Injectable()
export class RoleGuard implements CanActivate {
  private readonly logger = new Logger(RoleGuard.name);
  constructor(
    private readonly reflector: Reflector,
    private readonly rolesService: RolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(rolesKey, [
      context.getHandler(),
      context.getClass(),
    ]);

    const resource = this.reflector.getAllAndOverride<string>(resourceKey, [
      context.getHandler(),
      context.getClass(),
    ]);

    const action = this.reflector.getAllAndOverride<string>(actionKey, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true; // No role restriction
    }

    const request = context.switchToHttp().getRequest();
    const { user } = request;

    // Check for authenticated user
    if (!user || !user.role) {
      throw new UnauthorizedException('Authentication required');
    }

    const userRole = getUserPrimaryRole(user);
    if (!userRole) {
      throw new ForbiddenException('Invalid or missing role');
    }

    const roles = await this.rolesService.getUserRolesWithPermissions(user.id);
    const activeRoles = roles.filter(role => role.isActive);
    const hasRequiredRole = activeRoles.some(role =>
      requiredRoles.includes(role.name),
    );
    if (!hasRequiredRole) {
      throw new ForbiddenException(
        `Requires role: ${requiredRoles.join(', ')}`,
      );
    }

    if (resource && action) {
      const permissionNames = activeRoles.flatMap(role =>
        role.permissions.map(permission => `${permission.resource}:${permission.action}`),
      );
      if (
        !permissionNames.includes(`${resource}:${action}`) &&
        !permissionNames.includes('system:manage') &&
        !permissionNames.includes('admin:manage')
      ) {
        throw new ForbiddenException(
          `Insufficient permissions for ${action} on ${resource}`,
        );
      }
    }
    return true;
  }
}
