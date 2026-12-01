import { normalizeCareerStage } from '#common/constants/career-stages';

export type LearningPathEligibilityDecision = {
  eligible: boolean;
  eligibilityType: 'ELIGIBLE' | 'INELIGIBLE';
  reasons: string[];
  restrictions: string[];
};

export function evaluateLearningPathEligibility(
  targetCareerStages: readonly string[] | null | undefined,
  learnerCareerStage: string | null | undefined,
  context?: {
    progressionStage?: string | null;
    targetProgressionStages?: readonly string[] | null;
    healthcareField?: string | null;
    pathHealthcareField?: string | null;
    programmeId?: string | null;
    pathProgrammeId?: string | null;
    specialization?: string | null;
    pathSpecialization?: string | null;
    jurisdiction?: string | null;
    pathJurisdiction?: string | null;
  },
): LearningPathEligibilityDecision {
  const restrictions: string[] = [];
  const reasons: string[] = [];
  const careerStage = normalizeCareerStage(learnerCareerStage);
  if (!careerStage) {
    return {
      eligible: false,
      eligibilityType: 'INELIGIBLE',
      reasons: ['CAREER_STAGE_REQUIRED'],
      restrictions,
    };
  }

  const eligibleStages = (targetCareerStages ?? [])
    .map(stage => normalizeCareerStage(stage))
    .filter((stage): stage is NonNullable<typeof stage> => stage !== null);

  if (eligibleStages.length === 0) {
    return {
      eligible: false,
      eligibilityType: 'INELIGIBLE',
      reasons: ['AUDIENCE_UNSPECIFIED'],
      restrictions,
    };
  }

  if (!eligibleStages.includes(careerStage)) {
    return {
      eligible: false,
      eligibilityType: 'INELIGIBLE',
      reasons: ['CAREER_STAGE_MISMATCH'],
      restrictions,
    };
  }

  if (context?.targetProgressionStages?.length) {
    const learnerStage = context.progressionStage?.toUpperCase();
    if (!learnerStage || !context.targetProgressionStages.map(stage => stage.toUpperCase()).includes(learnerStage)) {
      reasons.push('GRANULAR_STAGE_MISMATCH');
      restrictions.push('Granular progression stage');
    }
  }
  if (
    context?.pathHealthcareField &&
    context.healthcareField &&
    context.pathHealthcareField.toLowerCase() !== context.healthcareField.toLowerCase()
  ) {
    reasons.push('HEALTHCARE_FIELD_MISMATCH');
    restrictions.push('Healthcare field');
  }
  if (context?.pathProgrammeId && context.programmeId && context.pathProgrammeId !== context.programmeId) {
    reasons.push('PROGRAMME_MISMATCH');
    restrictions.push('Programme');
  }
  if (
    context?.pathSpecialization &&
    context.specialization &&
    context.pathSpecialization.toLowerCase() !== context.specialization.toLowerCase()
  ) {
    reasons.push('SPECIALIZATION_MISMATCH');
    restrictions.push('Specialization');
  }
  if (
    context?.pathJurisdiction &&
    context.jurisdiction &&
    context.pathJurisdiction.toLowerCase() !== context.jurisdiction.toLowerCase()
  ) {
    reasons.push('JURISDICTION_MISMATCH');
    restrictions.push('Jurisdiction');
  }

  if (reasons.length > 0) {
    return {
      eligible: false,
      eligibilityType: 'INELIGIBLE',
      reasons,
      restrictions,
    };
  }

  return {
    eligible: true,
    eligibilityType: 'ELIGIBLE',
    reasons: [],
    restrictions: [],
  };
}
