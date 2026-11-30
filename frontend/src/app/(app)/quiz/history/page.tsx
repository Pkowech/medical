import { redirect } from 'next/navigation';

export default function QuizHistoryRedirect() {
  redirect('/assessment?tab=history');
}
