// src/app.module.ts
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import redisConfig from './config/redis.config';
import { throttlerConfig } from './config/throttler.config';
import { LoggerModule } from 'nestjs-pino';
import { validateConfig } from './config/validation';
import { randomUUID } from 'crypto';
import { redisCacheModule } from './config/cache.config';
import { ScheduleModule } from '@nestjs/schedule';

// Infrastructure Imports
import { RedisModule } from './infrastructure/redis/redis.module';
import { RedisService } from './infrastructure/redis/redis.service';
import { RedisThrottlerStorage } from './infrastructure/redis/redis-throttler.storage';
import { PrismaModule } from './infrastructure/prisma/prisma.module';
import { HealthModule } from './infrastructure/health/health.module';
import { MetricsModule } from './infrastructure/metrics/metrics.module';
import { MonitoringModule } from './infrastructure/monitoring/monitoring.module';
// gRPC module provides the analytics client provider (ts-proto generated, no runtime .proto required)
import { GrpcModule } from '#infrastructure/grpc/grpc.module';

// Core Module Imports
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './modules/auth/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { RolesModule } from './modules/auth/roles.module';
import { AdminModule } from './modules/admin/admin.module';
import { AdminSettingsModule } from './modules/admin/admin-settings.module';

// Learning & Education Modules
import { AssessmentModule } from '#modules/education/assessment/assessment.module';
import { CoursesModule } from '#modules/education/courses/modules/courses.module';
import { ClinicalCasesModule } from '#modules/education/courses/modules/clinical-cases.module';
import { CourseCategoriesModule } from '#modules/education/courses/modules/course-categories.module';
import { MaterialsModule } from '#modules/education/courses/modules/materials.module';
import { UnitsModule } from '#modules/education/courses/modules/units.module';
import { EventsModule } from '#modules/education/events/events.module';

// AI & Analytics Modules
import { AiAnalyticsModule } from '#modules/ai-analytics/ai-analytics.module';
import { AnalyticsQueueModule } from '#modules/queue/analytics-queue.module';

// User Engagement & Communication
import { EngagementCommunicationModule } from '#modules/engagement-communication/engagement-communication.module';

// Integration & Infrastructure
import { IntegrationsModule } from '#infrastructure/integrations/integrations.module';
import { SearchModule } from '#infrastructure/search/search.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { RoleRateLimitInterceptor } from '#common/interceptors/role-rate-limit.interceptor';

const shouldEnableRedis =
  process.env.ENABLE_REDIS !== 'false' &&
  (process.env.ENABLE_REDIS === 'true' || Boolean(process.env.REDIS_URL));

const redisModules = shouldEnableRedis
  ? [redisCacheModule]
  : [];

@Module({
  imports: [
    // System Configuration
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisService],
      useFactory: (redisService: RedisService) => ({
        ...throttlerConfig,
        storage: new RedisThrottlerStorage(redisService),
      }),
    }),
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
      load: [redisConfig],
      validate: validateConfig,
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '1d') as any,
        },
      }),
      inject: [ConfigService],
      global: true,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        genReqId: (req, res) => {
          const existingID = req.id ?? req.headers['x-request-id'];
          if (existingID) {
            return existingID;
          }
          const id = randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        transport:
          process.env.NODE_ENV !== 'production' ||
          process.env.PINO_PRETTY === 'true'
            ? { target: 'pino-pretty' }
            : undefined,
        level: process.env.NODE_ENV !== 'production' ? 'debug' : 'info',
        customProps: () => ({
          context: 'HTTP',
        }),
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.body.password',
            'req.body.token',
            'req.body.accessToken',
            'req.body.refreshToken',
          ],
          censor: '**REDACTED**',
        },
      },
    }),

    // Infrastructure (Global)
    PrismaModule,
    RedisModule,
    SearchModule,
    HealthModule,
    MetricsModule,
    MonitoringModule,
    GrpcModule,
    ...redisModules,

    // Core Modules
    UsersModule,
    AuthModule,
    RolesModule,

    // Learning & Education
    AssessmentModule,
    CoursesModule,
    ClinicalCasesModule,
    CourseCategoriesModule,
    MaterialsModule,
    UnitsModule,
    EventsModule,

    // AI & Analytics
    AiAnalyticsModule,

    ...(shouldEnableRedis ? [AnalyticsQueueModule] : []),
    EngagementCommunicationModule,
    AdminModule,
    AdminSettingsModule,

    // Integration & Infrastructure
    IntegrationsModule,
    EventEmitterModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    ConfigService,
    { provide: APP_INTERCEPTOR, useClass: RoleRateLimitInterceptor },
  ],
})
export class AppModule {}
