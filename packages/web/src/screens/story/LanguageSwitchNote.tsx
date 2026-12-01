/**
 * "Switched to Czech · Undo": a small note on the answer to a text that was confidently in
 * another language, so the automatic switch is visible. Undo goes back to the previous language
 * (as a choice, like the header menu, so it does not switch again).
 */
import { Languages } from 'lucide-react';
import type { StoryView } from '@codesplainer/shared';
import { setStoryLanguage } from '../../store';

export function LanguageSwitchNote({ story }: { story: StoryView }) {
  const s = story.language?.switched;
  if (!s) return null;
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted">
      <Languages aria-hidden className="size-3.5" />
      <span>Switched to {s.to}</span>
      <span aria-hidden>·</span>
      <button
        type="button"
        className="rounded text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={`Undo: answer in ${s.from} again`}
        onClick={() => void setStoryLanguage(story.id, { language: s.from })}
      >
        Undo
      </button>
    </p>
  );
}

/** Whether the switch note is shown inline (on a follow-up or a quiz answer) in this chapter. */
export function languageSwitchInline(story: StoryView, chapterId: string | undefined): boolean {
  const t = story.language?.switched?.trigger;
  return (
    !!t &&
    !!chapterId &&
    t.chapterId === chapterId &&
    story.phase === 'reading' &&
    !!(t.followUpId || t.questionId)
  );
}
