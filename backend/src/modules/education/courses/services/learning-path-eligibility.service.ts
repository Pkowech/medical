import { BadRequestException, Injectable } from '@nestjs/common';
import { LearningPath } from '@prisma/client';
import {
  evaluateLearningPathEligibility,
  LearningPathEligibilityDecision,
} from '#common/utils/learning-path-eligibility';

@Injectable()
export class LearningPathEligibilityService {
  evaluate(
    path: Pick<LearningPath, 'targetCareerStages' | 'targetProgressionStages' | 'healthcareField' | 'programmeId' | 'specialization' | 'jurisdiction'>,
    learner: {
      careerStage?: string | null;
      progressionStage?: string | null;
      healthcareField?: string | null;
      programmeId?: string | null;
      specialization?: string | null;
      jurisdiction?: string | null;
    },
  ): LearningPathEligibilityDecision {
    return evaluateLearningPathEligibility(
      path.targetCareerStages,
      learner.careerStage,
      {
        targetProgressionStages: path.targetProgressionStages,
        progressionStage: learner.progressionStage,
        pathHealthcareField: path.healthcareField,
        healthcareField: learner.healthcareField,
        pathProgrammeId: path.programmeId,
        programmeId: learner.programmeId,
        pathSpecialization: path.specialization,
        specialization: learner.specialization,
        pathJurisdiction: path.jurisdiction,
        jurisdiction: learner.jurisdiction,
      },
    );
  }

  assertEligible(
    path: Pick<LearningPath, 'targetCareerStages' | 'targetProgressionStages' | 'healthcareField' | 'programmeId' | 'specialization' | 'jurisdiction'>,
    learner: {
      careerStage?: string | null;
      progressionStage?: string | null;
      healthcareField?: string | null;
      programmeId?: string | null;
      specialization?: string | null;
      jurisdiction?: string | null;
    },
  ): void {
    const decision = this.evaluate(path, learner);
    if (!decision.eligible) {
      throw new BadRequestException({
        message: 'Learning path is not eligible for this learner',
        eligibility: decision,
      });
    }
  }
}

export function getLearningPathEligibilityService(
  candidate?: Partial<LearningPathEligibilityService> | null,
): LearningPathEligibilityService {
  if (candidate && typeof candidate.evaluate === 'function' && typeof candidate.assertEligible === 'function') {
    return candidate as LearningPathEligibilityService;
  }

  return new LearningPathEligibilityService();
}
