import {
  Injectable,
  NestInterceptor,
  HttpException,
  HttpStatus,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { from, mergeMap, Observable } from 'rxjs';
import type { AuthenticatedUser } from '#common/dto/user.dto';
import {
  ROLE_RATE_LIMIT_CATEGORY,
  RoleRateLimitCategory,
} from '#common/decorators/role-rate-limit-category.decorator';
import { RoleLimitingService } from '#modules/auth/services/role-limiting.service';

interface RequestWithUser extends Request {
  user?: AuthenticatedUser;
}

@Injectable()
export class RoleRateLimitInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly roleLimitingService: RoleLimitingService,
  ) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (!user?.id) {
      return next.handle();
    }

    const category = this.reflector.getAllAndOverride<RoleRateLimitCategory>(
      ROLE_RATE_LIMIT_CATEGORY,
      [context.getHandler(), context.getClass()],
    );
    const endpointTypes = category ? ['api', category] : ['api'];

    return from(
      this.enforceLimits(user.id, user.role, endpointTypes),
    ).pipe(mergeMap(() => next.handle()));
  }

  private async enforceLimits(
    userId: string,
    role: AuthenticatedUser['role'],
    endpointTypes: string[],
  ): Promise<void> {
    for (const endpointType of endpointTypes) {
      if (
        await this.roleLimitingService.isRateLimited(
          userId,
          role,
          endpointType,
        )
      ) {
        throw new HttpException(
          'Rate limit exceeded. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
  }
}
