import { ConflictException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Option, Question, QuizAttempt } from '@prisma/client';
import type { QuizPerformanceRecommendations } from './assessment-recommendation.service';

export type AttemptQuestionSnapshotQuestion = {
  questionId: string;
  questionVersionId?: string;
  order: number;
  points: number;
  isRequired: boolean;
  question: Pick<Question, 'id' | 'text' | 'type' | 'points' | 'topicIds'> & {
    explanation?: string | null;
    sourceType?: Question['sourceType'];
    sourceLabel?: string | null;
    sourceMaterialId?: string | null;
    sourcePage?: number | null;
    originalQuestionNumber?: string | null;
    options: Array<Pick<Option, 'id' | 'text' | 'isCorrect' | 'order'>>;
  };
};

export type AttemptQuestionSnapshot = {
  version: 1;
  quizId: string;
  passingScore: number | null;
  questions: AttemptQuestionSnapshotQuestion[];
};

export const KNOWN_QUESTION_TYPES = new Set([
  'multiple_choice',
  'multiple_select',
  'true_false',
  'short_answer',
  'essay',
  'fill_in_blank',
  'matching',
  'ordering',
]);

export type AttemptStartQuestion = Pick<
  Question,
  'id' | 'text' | 'type' | 'points' | 'topicIds'
> & {
  options: Array<Pick<Option, 'id' | 'text' | 'order'>>;
};

export type StoredQuizAnswer = {
  questionId: string;
  selectedOption: unknown;
};

export type QuizAttemptStartResult = {
  attemptId: string;
  startedAt: Date;
  completedAt: Date | null;
  questionIds: string[];
  questions?: AttemptStartQuestion[];
  answers: StoredQuizAnswer[];
  timeLimit: number | null;
  expiresAt: Date | null;
  showResults: boolean;
};

export type QuizSubmissionResult =
  | (QuizAttempt & {
      resultsAvailable: true;
      recommendations?: QuizPerformanceRecommendations;
      recommendationsAvailable: boolean;
    })
  | {
      id: string;
      completedAt: Date | null;
      resultsAvailable: false;
    };

export function shuffleArray<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swapIndex = randomInt(index + 1);
    [shuffled[index], shuffled[swapIndex]] = [
      shuffled[swapIndex],
      shuffled[index],
    ];
  }
  return shuffled;
}

export function parseAttemptQuestionSnapshot(
  value: unknown,
): AttemptQuestionSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConflictException('Stored quiz question snapshot is invalid');
  }
  const snapshot = value as Record<string, unknown>;
  if (
    snapshot.version !== 1 ||
    typeof snapshot.quizId !== 'string' ||
    (snapshot.passingScore !== null &&
      (typeof snapshot.passingScore !== 'number' ||
        !Number.isFinite(snapshot.passingScore) ||
        snapshot.passingScore < 0 ||
        snapshot.passingScore > 100)) ||
    !Array.isArray(snapshot.questions) ||
    snapshot.questions.length === 0
  ) {
    throw new ConflictException('Stored quiz question snapshot is invalid');
  }

  const questions = snapshot.questions.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ConflictException('Stored quiz question snapshot is invalid');
    }
    const item = entry as Record<string, unknown>;
    const question = item.question;
    if (
      typeof item.questionId !== 'string' ||
      typeof item.order !== 'number' ||
      !Number.isInteger(item.order) ||
      item.order < 0 ||
      typeof item.points !== 'number' ||
      !Number.isInteger(item.points) ||
      item.points < 0 ||
      typeof item.isRequired !== 'boolean' ||
      !question ||
      typeof question !== 'object' ||
      Array.isArray(question)
    ) {
      throw new ConflictException('Stored quiz question snapshot is invalid');
    }
    const questionData = question as Record<string, unknown>;
    if (
      questionData.id !== item.questionId ||
      typeof questionData.text !== 'string' ||
      typeof questionData.type !== 'string' ||
      !KNOWN_QUESTION_TYPES.has(questionData.type) ||
      typeof questionData.points !== 'number' ||
      !Array.isArray(questionData.topicIds) ||
      questionData.topicIds.some((topicId) => typeof topicId !== 'string') ||
      !Array.isArray(questionData.options)
    ) {
      throw new ConflictException('Stored quiz question snapshot is invalid');
    }
    const options = questionData.options.map((option) => {
      if (!option || typeof option !== 'object' || Array.isArray(option)) {
        throw new ConflictException('Stored quiz question snapshot is invalid');
      }
      const optionData = option as Record<string, unknown>;
      if (
        typeof optionData.id !== 'string' ||
        typeof optionData.text !== 'string' ||
        typeof optionData.isCorrect !== 'boolean' ||
        typeof optionData.order !== 'number' ||
        !Number.isInteger(optionData.order) ||
        optionData.order < 0
      ) {
        throw new ConflictException('Stored quiz question snapshot is invalid');
      }
      return {
        id: optionData.id,
        text: optionData.text,
        isCorrect: optionData.isCorrect,
        order: optionData.order,
      };
    });

    return {
      questionId: item.questionId,
      ...(typeof item.questionVersionId === 'string'
        ? { questionVersionId: item.questionVersionId }
        : {}),
      order: item.order,
      points: item.points,
      isRequired: item.isRequired,
      question: {
        id: questionData.id,
        text: questionData.text,
        type: questionData.type as Question['type'],
        points: questionData.points,
        topicIds: questionData.topicIds as string[],
        explanation:
          typeof questionData.explanation === 'string'
            ? questionData.explanation
            : null,
        sourceType:
          typeof questionData.sourceType === 'string'
            ? (questionData.sourceType as Question['sourceType'])
            : 'instructor_created',
        sourceLabel:
          typeof questionData.sourceLabel === 'string'
            ? questionData.sourceLabel
            : null,
        sourceMaterialId:
          typeof questionData.sourceMaterialId === 'string'
            ? questionData.sourceMaterialId
            : null,
        sourcePage:
          typeof questionData.sourcePage === 'number'
            ? questionData.sourcePage
            : null,
        originalQuestionNumber:
          typeof questionData.originalQuestionNumber === 'string'
            ? questionData.originalQuestionNumber
            : null,
        options,
      },
    };
  });

  if (
    new Set(questions.map((question) => question.questionId)).size !==
      questions.length ||
    new Set(questions.map((question) => question.order)).size !==
      questions.length ||
    questions.some(
      ({ question }) =>
        new Set(question.options.map((option) => option.id)).size !==
        question.options.length,
    )
  ) {
    throw new ConflictException('Stored quiz question snapshot is invalid');
  }
  return {
    version: 1,
    quizId: snapshot.quizId,
    passingScore: snapshot.passingScore,
    questions,
  };
}

export function parseQuestionVersionOptions(
  versionId: string,
  value: unknown,
): Array<Pick<Option, 'id' | 'text' | 'isCorrect' | 'order'>> {
  if (!Array.isArray(value)) {
    throw new ConflictException('Stored question version options are invalid');
  }
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ConflictException('Stored question version options are invalid');
    }
    const option = entry as Record<string, unknown>;
    if (
      typeof option.text !== 'string' ||
      typeof option.isCorrect !== 'boolean' ||
      (option.order !== undefined &&
        (typeof option.order !== 'number' ||
          !Number.isInteger(option.order) ||
          option.order < 0)) ||
      (option.id !== undefined && typeof option.id !== 'string')
    ) {
      throw new ConflictException('Stored question version options are invalid');
    }
    return {
      id:
        typeof option.id === 'string'
          ? option.id
          : `qv:${versionId}:${index}`,
      text: option.text,
      isCorrect: option.isCorrect,
      order: typeof option.order === 'number' ? option.order : index,
    };
  });
}

export function parseStoredQuizAnswers(value: unknown): StoredQuizAnswer[] {
  if (!Array.isArray(value)) {
    throw new ConflictException('Stored quiz answers are invalid');
  }

  const answers = value.map((entry) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      typeof (entry as Record<string, unknown>).questionId !== 'string' ||
      !('selectedOption' in (entry as Record<string, unknown>))
    ) {
      throw new ConflictException('Stored quiz answers are invalid');
    }
    const answer = entry as Record<string, unknown>;
    return {
      questionId: answer.questionId as string,
      selectedOption: answer.selectedOption,
    };
  });

  if (
    new Set(answers.map(({ questionId }) => questionId)).size !== answers.length
  ) {
    throw new ConflictException('Stored quiz answers are invalid');
  }
  return answers;
}

export function isAttemptPastDeadline(
  startedAt: Date,
  timeLimit: number | null,
  now = new Date(),
): boolean {
  return (
    timeLimit !== null &&
    now.getTime() >= startedAt.getTime() + timeLimit * 60_000
  );
}

export function canonicalizeOptionResponses(value: unknown): string {
  if (!Array.isArray(value)) {
    throw new ConflictException('Stored quiz responses are invalid');
  }

  const responses = value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ConflictException('Stored quiz responses are invalid');
    }
    const response = entry as Record<string, unknown>;
    const selectedAnswers = response.selectedAnswers;
    if (
      typeof response.questionId !== 'string' ||
      !Array.isArray(selectedAnswers) ||
      selectedAnswers.some((answer) => typeof answer !== 'string')
    ) {
      throw new ConflictException('Stored quiz responses are invalid');
    }
    return {
      questionId: response.questionId,
      selectedAnswers: [...selectedAnswers].sort(),
    };
  });

  if (
    new Set(responses.map(({ questionId }) => questionId)).size !==
    responses.length
  ) {
    throw new ConflictException('Stored quiz responses are invalid');
  }
  return JSON.stringify(
    responses.sort((left, right) =>
      left.questionId.localeCompare(right.questionId),
    ),
  );
}

export function canonicalizeQuizAnswers(value: unknown): string {
  if (!Array.isArray(value)) {
    throw new ConflictException('Stored quiz answers are invalid');
  }

  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) {
      return entry.map(normalize);
    }
    if (entry && typeof entry === 'object') {
      return Object.fromEntries(
        Object.entries(entry)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, item]) => [key, normalize(item)]),
      );
    }
    return entry;
  };

  const answers = value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ConflictException('Stored quiz answers are invalid');
    }
    const answer = entry as Record<string, unknown>;
    if (
      typeof answer.questionId !== 'string' ||
      !('selectedOption' in answer)
    ) {
      throw new ConflictException('Stored quiz answers are invalid');
    }
    return {
      questionId: answer.questionId,
      selectedOption: normalize(answer.selectedOption),
    };
  });

  if (
    new Set(answers.map(({ questionId }) => questionId)).size !== answers.length
  ) {
    throw new ConflictException('Stored quiz answers are invalid');
  }
  return JSON.stringify(
    answers.sort((left, right) =>
      left.questionId.localeCompare(right.questionId),
    ),
  );
}
