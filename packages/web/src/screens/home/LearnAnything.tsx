/**
 * "Learn anything" on the home screen: a Story-mode ask bar without a workspace (general stories,
 * from the agent's own knowledge) and the newest stories of the profile.
 */
import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { AskBar } from '../../panels/AskBar';
import { cn } from '../../lib/cn';
import {
  createStory,
  effectiveAskChoice,
  setAskDetail,
  setAskEffort,
  setAskFast,
  setAskModel,
  setAskProvider,
  setSkipWarmUp,
  useAppStore,
} from '../../store';
import { RecentStories } from './RecentStories';

const NEW_SCOPE = { type: 'new' } as const;
const NEW_SCOPES = [NEW_SCOPE];
export const LEARN_EXAMPLES = [
  'How does a jet engine work?',
  'Explain TCP congestion control',
  'Teach me Bayesian statistics',
];

export function LearnAnything({ className }: { className?: string }) {
  const providers = useAppStore((s) => s.providers);
  const settings = useAppStore((s) => s.settings);
  const askPrefs = useAppStore((s) => s.askPrefs);
  const askFocus = useAppStore((s) => s.askFocus);
  const skipWarmUp = useAppStore((s) => s.skipWarmUp);
  const [busy, setBusy] = useState(false);
  const choice = effectiveAskChoice(askPrefs, settings, providers);
  const start = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    const ok = await createStory(null, text);
    // On success the app navigates to the story (this card unmounts).
    if (!ok) setBusy(false);
  };
  return (
    <div className={cn('flex flex-col gap-6', className)}>
      <section
        aria-labelledby="learn-anything"
        className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 text-left shadow-card"
      >
        <header className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <GraduationCap size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="learn-anything" className="text-sm font-semibold text-fg">
              Learn anything
            </h2>
            <p className="text-xs text-muted">
              Any topic, not only code: a step-by-step story with pictures and things to try.
            </p>
          </div>
        </header>
        <AskBar
          variant="hero"
          scope={NEW_SCOPE}
          scopes={NEW_SCOPES}
          onScopeChange={() => undefined}
          providers={providers}
          provider={choice.provider}
          model={choice.model}
          detail={choice.detail}
          onProviderChange={setAskProvider}
          onModelChange={setAskModel}
          onDetailChange={setAskDetail}
          effort={choice.effort}
          defaultEffort={settings?.providers[choice.provider].effort}
          fast={choice.fast}
          onEffortChange={setAskEffort}
          onFastChange={setAskFast}
          onSubmit={start}
          busy={busy}
          focusSignal={askFocus}
          placeholder="What do you want to learn? For example: How does a jet engine work?"
          leading={
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
              <input
                type="checkbox"
                checked={skipWarmUp}
                onChange={(e) => setSkipWarmUp(e.target.checked)}
                className="accent-accent"
              />
              Skip the warm-up questions
            </label>
          }
          className="max-w-none!"
        />
        <ul aria-label="Examples" className="flex flex-wrap gap-1.5">
          {LEARN_EXAMPLES.map((q) => (
            <li key={q}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void start(q)}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50"
              >
                {q}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <RecentStories />
    </div>
  );
}
