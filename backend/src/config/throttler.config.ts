import { ThrottlerModuleOptions } from '@nestjs/throttler';

export const throttlerConfig = {
  throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
} satisfies ThrottlerModuleOptions;
