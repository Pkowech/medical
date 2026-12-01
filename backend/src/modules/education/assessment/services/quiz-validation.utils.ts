import { BadRequestException } from '@nestjs/common';
import type { Question } from '@prisma/client';

export const LEARNER_SUPPORTED_QUESTION_TYPES = new Set<Question['type']>([
  'multiple_choice',
  'multiple_select',
  'true_false',
]);

export function assertLearnerSupportedQuestionTypes(
  questions: Array<{ type: Question['type'] }>,
): void {
  if (
    questions.some(({ type }) => !LEARNER_SUPPORTED_QUESTION_TYPES.has(type))
  ) {
    throw new BadRequestException(
      'Quizzes currently support multiple-choice, multiple-select, and true/false questions only',
    );
  }
}
