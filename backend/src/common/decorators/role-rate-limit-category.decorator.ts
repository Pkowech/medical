import { SetMetadata } from '@nestjs/common';

export const ROLE_RATE_LIMIT_CATEGORY = 'role-rate-limit-category';
export type RoleRateLimitCategory = 'auth' | 'medical';

export const UseRoleRateLimitCategory = (
  category: RoleRateLimitCategory,
) => SetMetadata(ROLE_RATE_LIMIT_CATEGORY, category);
