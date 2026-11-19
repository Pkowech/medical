'use client';

import { useId, useState } from 'react';
import apiService from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

type QuestionType = 'multiple_choice' | 'multiple_select' | 'true_false';
type Difficulty = 'easy' | 'medium' | 'hard';

type AnswerOption = {
  id: string;
  text: string;
  isCorrect: boolean;
};

type DraftQuestion = {
  id: string;
  questionText: string;
  type: QuestionType;
  difficulty: Difficulty;
  category: string;
  explanation: string;
  options: AnswerOption[];
};

type SavedQuiz = {
  id: string;
  title: string;
  isPublished: boolean;
};

interface QuizBuilderFormProps {
  courseId?: string;
  unitId?: string;
  topicId?: string;
  onSaved?: () => void;
}

const categories = [
  'general',
  'anatomy',
  'basic_life_support',
  'biochemistry',
  'chemistry',
  'clinical_pharmacy',
  'physiology',
  'pathology',
  'pharmacology',
  'pharmaceutics',
  'pharmaceutical_chemistry',
  'pharmacognosy',
  'surgery',
  'internal_medicine',
  'pediatrics',
  'obstetrics',
  'psychiatry',
  'radiology',
  'laboratory',
  'emergency_medicine',
  'public_health',
];

const createOption = (text = '', isCorrect = false, id = crypto.randomUUID()): AnswerOption => ({
  id,
  text,
  isCorrect,
});

const createQuestion = (id = crypto.randomUUID()): DraftQuestion => ({
  id,
  questionText: '',
  type: 'multiple_choice',
  difficulty: 'medium',
  category: 'general',
  explanation: '',
  options: [
    createOption('', true, `${id}-option-1`),
    createOption('', false, `${id}-option-2`),
    createOption('', false, `${id}-option-3`),
    createOption('', false, `${id}-option-4`),
  ],
});

const formatLabel = (value: string) =>
  value
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

export function QuizBuilderForm({ courseId, unitId, topicId, onSaved }: QuizBuilderFormProps) {
  const componentId = useId();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [passingScore, setPassingScore] = useState('70');
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => [createQuestion(componentId)]);
  const [savedQuiz, setSavedQuiz] = useState<SavedQuiz | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);

  const updateQuestion = (questionId: string, update: Partial<DraftQuestion>) => {
    setQuestions(current =>
      current.map(question => (question.id === questionId ? { ...question, ...update } : question))
    );
    setError(null);
  };

  const updateOption = (
    question: DraftQuestion,
    optionId: string,
    update: Partial<AnswerOption>
  ) => {
    updateQuestion(question.id, {
      options: question.options.map(option =>
        option.id === optionId ? { ...option, ...update } : option
      ),
    });
  };

  const setCorrectOption = (question: DraftQuestion, optionId: string, checked: boolean) => {
    updateQuestion(question.id, {
      options: question.options.map(option => ({
        ...option,
        isCorrect:
          question.type === 'multiple_select'
            ? option.id === optionId
              ? checked
              : option.isCorrect
            : option.id === optionId,
      })),
    });
  };

  const changeQuestionType = (question: DraftQuestion, type: QuestionType) => {
    if (type === 'true_false') {
      updateQuestion(question.id, {
        type,
        options: [createOption('True', true), createOption('False')],
      });
      return;
    }

    updateQuestion(question.id, {
      type,
      options:
        question.type === 'true_false'
          ? [createOption('', true), createOption(), createOption(), createOption()]
          : type === 'multiple_choice'
            ? question.options.map((option, index) => ({
                ...option,
                isCorrect:
                  question.options.findIndex(item => item.isCorrect) < 0
                    ? index === 0
                    : question.options.findIndex(item => item.isCorrect) === index,
              }))
            : question.options,
    });
  };

  const validate = () => {
    if (!title.trim()) return 'Add a title for your quiz.';
    if (
      !passingScore.trim() ||
      !Number.isInteger(Number(passingScore)) ||
      Number(passingScore) < 0 ||
      Number(passingScore) > 100
    ) {
      return 'Set a passing score from 0 to 100.';
    }
    if (questions.length === 0) return 'Add at least one question.';

    for (const [index, question] of questions.entries()) {
      const questionNumber = index + 1;
      if (question.questionText.trim().length < 10) {
        return `Question ${questionNumber} needs at least 10 characters.`;
      }
      if (question.options.some(option => !option.text.trim())) {
        return `Fill in every answer option for question ${questionNumber}.`;
      }
      if (
        question.type !== 'true_false' &&
        question.options.filter(option => option.text.trim()).length < 2
      ) {
        return `Add at least two answer options for question ${questionNumber}.`;
      }
      const correctCount = question.options.filter(option => option.isCorrect).length;
      if (correctCount === 0) {
        return `Choose a correct answer for question ${questionNumber}.`;
      }
      if (question.type !== 'multiple_select' && correctCount !== 1) {
        return `Choose exactly one correct answer for question ${questionNumber}.`;
      }
    }
    return null;
  };

  const saveQuiz = async () => {
    if (isSaving) return;
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSaving(true);
    setError(null);
    setSavedQuiz(null);
    try {
      const response = await apiService.post<SavedQuiz>('/quizzes/import', {
        title: title.trim(),
        description: description.trim() || undefined,
        passingScore: Number(passingScore),
        courseId,
        unitId,
        topicId,
        isPublished: false,
        questions: questions.map(question => ({
          questionText: question.questionText.trim(),
          type: question.type,
          difficulty: question.difficulty,
          category: question.category,
          explanation: question.explanation.trim() || undefined,
          topicIds: topicId ? [topicId] : undefined,
          options: question.options.map(option => ({
            text: option.text.trim(),
            isCorrect: option.isCorrect,
          })),
        })),
      });
      setSavedQuiz(response.data);
      onSaved?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Quiz could not be saved.');
    } finally {
      setIsSaving(false);
    }
  };

  const publishQuiz = async () => {
    if (!savedQuiz || savedQuiz.isPublished || isPublishing) return;
    setIsPublishing(true);
    setError(null);
    try {
      await apiService.post(`/quizzes/${savedQuiz.id}/publish`);
      setSavedQuiz({ ...savedQuiz, isPublished: true });
      onSaved?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Quiz could not be published.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <section className="space-y-6 rounded-xl border border-border bg-card p-5 sm:p-6">
      <header>
        <p className="text-sm font-medium text-primary">Create a quiz</p>
        <h2 className="mt-1 text-xl font-semibold">Write your own questions</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Add a title, write questions, and mark the right answers. Save as a draft first; you can
          publish it for learners when it is ready.
        </p>
      </header>

      <fieldset disabled={Boolean(savedQuiz)} className="space-y-6 disabled:opacity-70">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium">
            Quiz title{' '}
            <span className="text-destructive" aria-hidden="true">
              *
            </span>
            <input
              className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
              value={title}
              onChange={event => {
                setTitle(event.target.value);
                setError(null);
              }}
              placeholder="e.g. Introduction to pharmacology"
              maxLength={200}
              required
            />
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            Passing score
            <span className="relative block">
              <input
                className="w-full rounded-md border border-input bg-background px-3 py-2 pr-10 font-normal"
                type="number"
                min="0"
                max="100"
                step="1"
                value={passingScore}
                onChange={event => {
                  setPassingScore(event.target.value);
                  setError(null);
                }}
              />
              <span className="pointer-events-none absolute right-3 top-2 text-muted-foreground">
                %
              </span>
            </span>
          </label>
        </div>

        <label className="block space-y-1.5 text-sm font-medium">
          Description <span className="font-normal text-muted-foreground">(optional)</span>
          <textarea
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
            rows={2}
            value={description}
            onChange={event => {
              setDescription(event.target.value);
              setError(null);
            }}
            placeholder="What should learners practice?"
            maxLength={2000}
          />
        </label>

        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
            <div>
              <h3 className="font-semibold">
                Questions{' '}
                <span className="text-destructive" aria-hidden="true">
                  *
                </span>
              </h3>
              <p className="text-sm text-muted-foreground">
                {questions.length} of 100 · Choose one answer, several answers, or True/False.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={questions.length >= 100}
              onClick={() => {
                setQuestions(current => [...current, createQuestion()]);
                setError(null);
              }}
            >
              Add question
            </Button>
          </div>

          {questions.map((question, index) => (
            <fieldset
              key={question.id}
              className="space-y-4 rounded-lg border border-border p-4 sm:p-5"
            >
              <legend className="px-1 font-semibold">Question {index + 1}</legend>
              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-1.5 text-sm font-medium">
                  Question type
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
                    value={question.type}
                    onChange={event =>
                      changeQuestionType(question, event.target.value as QuestionType)
                    }
                  >
                    <option value="multiple_choice">Choose one answer</option>
                    <option value="multiple_select">Choose all that apply</option>
                    <option value="true_false">True or False</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  Difficulty
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
                    value={question.difficulty}
                    onChange={event =>
                      updateQuestion(question.id, {
                        difficulty: event.target.value as Difficulty,
                      })
                    }
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  Subject area
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
                    value={question.category}
                    onChange={event =>
                      updateQuestion(question.id, { category: event.target.value })
                    }
                  >
                    {categories.map(category => (
                      <option key={category} value={category}>
                        {formatLabel(category)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1.5 text-sm font-medium">
                Question text
                <textarea
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
                  rows={3}
                  value={question.questionText}
                  onChange={event =>
                    updateQuestion(question.id, { questionText: event.target.value })
                  }
                  placeholder="Write a clear question learners can answer."
                  maxLength={5000}
                  required
                />
              </label>

              <div className="space-y-2">
                <div>
                  <p className="text-sm font-medium">Answer options</p>
                  <p className="text-xs text-muted-foreground">
                    {question.type === 'multiple_select'
                      ? 'Select every correct answer.'
                      : question.type === 'true_false'
                        ? 'Choose whether the statement is true or false.'
                        : 'Select the one correct answer.'}
                  </p>
                </div>
                <div className="space-y-2">
                  {question.options.map((option, optionIndex) => (
                    <div key={option.id} className="flex items-center gap-2">
                      <input
                        type={question.type === 'multiple_select' ? 'checkbox' : 'radio'}
                        name={`correct-${question.id}`}
                        checked={option.isCorrect}
                        onChange={event =>
                          setCorrectOption(question, option.id, event.target.checked)
                        }
                        aria-label={`Mark option ${optionIndex + 1} as correct`}
                      />
                      {question.type === 'true_false' ? (
                        <span className="flex-1 rounded-md border border-input bg-muted/40 px-3 py-2 text-sm">
                          {option.text}
                        </span>
                      ) : (
                        <input
                          className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                          value={option.text}
                          onChange={event =>
                            updateOption(question, option.id, { text: event.target.value })
                          }
                          placeholder={`Answer option ${optionIndex + 1}`}
                          maxLength={1000}
                          aria-label={`Answer option ${optionIndex + 1}`}
                        />
                      )}
                      {question.type !== 'true_false' && question.options.length > 2 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove answer option ${optionIndex + 1}`}
                          onClick={() =>
                            updateQuestion(question.id, {
                              options: question.options.filter(item => item.id !== option.id),
                            })
                          }
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
                {question.type !== 'true_false' && question.options.length < 8 && (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      updateQuestion(question.id, {
                        options: [...question.options, createOption()],
                      })
                    }
                  >
                    Add answer option
                  </Button>
                )}
              </div>

              <label className="block space-y-1.5 text-sm font-medium">
                Explanation <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-normal"
                  rows={2}
                  value={question.explanation}
                  onChange={event =>
                    updateQuestion(question.id, { explanation: event.target.value })
                  }
                  placeholder="Explain why the answer is correct."
                  maxLength={3000}
                />
              </label>

              {questions.length > 1 && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setQuestions(current => current.filter(item => item.id !== question.id));
                      setError(null);
                    }}
                  >
                    Remove question
                  </Button>
                </div>
              )}
            </fieldset>
          ))}
        </div>
      </fieldset>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={isSaving || Boolean(savedQuiz)}
          onClick={() => void saveQuiz()}
        >
          {isSaving ? 'Saving draft…' : savedQuiz ? 'Draft saved' : 'Save as draft'}
        </Button>
        {savedQuiz && !savedQuiz.isPublished && (
          <Button
            type="button"
            variant="outline"
            disabled={isPublishing}
            onClick={() => void publishQuiz()}
          >
            {isPublishing ? 'Publishing…' : 'Publish for learners'}
          </Button>
        )}
        {savedQuiz && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setTitle('');
              setDescription('');
              setPassingScore('70');
              setQuestions([createQuestion()]);
              setSavedQuiz(null);
              setError(null);
            }}
          >
            Create another quiz
          </Button>
        )}
      </div>

      {savedQuiz && (
        <p
          role="status"
          className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100"
        >
          “{savedQuiz.title}” is {savedQuiz.isPublished ? 'published' : 'saved as a draft'}.
          {savedQuiz.isPublished && (
            <a className="ml-1 font-medium underline" href={`/assessment/${savedQuiz.id}`}>
              Open quiz
            </a>
          )}
        </p>
      )}
    </section>
  );
}
