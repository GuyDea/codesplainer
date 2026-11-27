/**
 * End-of-chapter "Check your understanding?" (FR-83) when the chapter suggests a quiz and has none.
 * Skip is remembered per profile and chapter version (a rewrite may ask again); it never blocks
 * "Mark as understood".
 */
import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { profileKey, readJson, writeJson } from '../../lib/storage';
import { useAppStore } from '../../store';
import { Button } from '../../ui';

const KEY = 'quizPromptDismissed';
const MAX = 500;

export const dismissKey = (storyId: string, chapterId: string, version: number) =>
  `${storyId}:${chapterId}:${version}`;

export function isQuizPromptDismissed(profileId: string, key: string): boolean {
  return readJson<string[]>(profileKey(KEY, profileId), []).includes(key);
}

export function dismissQuizPrompt(profileId: string, key: string): void {
  const list = readJson<string[]>(profileKey(KEY, profileId), []).filter((k) => k !== key);
  list.push(key);
  writeJson(profileKey(KEY, profileId), list.slice(-MAX));
}

export function QuizPrompt({
  storyId,
  chapterId,
  version,
  onStart,
}: {
  storyId: string;
  chapterId: string;
  version: number;
  onStart: () => void;
}) {
  const profileId = useAppStore((s) => s.profileId);
  const key = dismissKey(storyId, chapterId, version);
  const [dismissed, setDismissed] = useState(() =>
    profileId ? isQuizPromptDismissed(profileId, key) : false,
  );
  if (dismissed) return null;
  return (
    <section
      role="region"
      aria-label="Check your understanding"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-accent/40 bg-accent-soft/30 px-4 py-3"
    >
      <GraduationCap size={16} className="text-accent" aria-hidden />
      <p className="min-w-0 flex-1 text-sm text-fg">Check your understanding?</p>
      <Button size="sm" variant="primary" onClick={onStart}>
        Start
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          if (profileId) dismissQuizPrompt(profileId, key);
          setDismissed(true);
        }}
      >
        Skip
      </Button>
    </section>
  );
}
