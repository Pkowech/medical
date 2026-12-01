import { Injectable } from '@nestjs/common';
import { RedisService } from '#infrastructure/redis/redis.service';

@Injectable()
export class AssessmentCacheService {
  constructor(private readonly redisService: RedisService) {}

  async invalidateAssessmentCaches(
    unitIds: string[] = [],
    topicIds: string[] = [],
    quizIds: string[] = [],
  ): Promise<void> {
    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('adaptive_quiz_questions:*'),
      this.redisService.delPattern('quizzes:*'),
      this.redisService.delPattern('unit:*:questions:v2'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v2'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      ...unitIds.flatMap((unitId) => [
        this.redisService.del(`unit:${unitId}:questions:v2`),
        this.redisService.del(`unit_quiz:${unitId}`),
      ]),
      ...topicIds.map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
      ...quizIds.map((quizId) => this.redisService.del(`quiz:${quizId}`)),
    ]);
  }
}
