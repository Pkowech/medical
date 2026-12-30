export interface FlashcardReturnLink {
  href: string;
  label: string;
}

const FLASHCARD_RETURN_ORIGIN = 'https://flashcards.invalid';

export function getFlashcardReturnLink(
  value: string | null,
): FlashcardReturnLink | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return null;

  try {
    const url = new URL(value, FLASHCARD_RETURN_ORIGIN);
    if (url.origin !== FLASHCARD_RETURN_ORIGIN) return null;

    const label =
      url.pathname === '/dashboard'
        ? 'Back to Dashboard'
        : url.pathname === '/assessment'
          ? 'Back to Assessments'
          : url.pathname === '/progress'
            ? 'Back to Progress'
            : url.pathname === '/study-planner/schedule'
              ? 'Back to Schedule'
              : /\/topics\/[^/]+$/.test(url.pathname)
                ? 'Back to Topic'
                : /\/units\/[^/]+$/.test(url.pathname)
                  ? 'Back to Unit'
                  : /^\/courses\/[^/]+$/.test(url.pathname)
                    ? 'Back to Course'
                    : null;

    if (!label) return null;
    return {
      href: `${url.pathname}${url.search}${url.hash}`,
      label,
    };
  } catch {
    return null;
  }
}
