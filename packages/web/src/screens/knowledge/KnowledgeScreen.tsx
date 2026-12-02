/**
 * #/knowledge: everything Codesplainer believes the active profile knows, and full control over
 * it. Confirmed entries (the learner said so) look solid; inferred ones (guessed by an agent or
 * from "understood" chapters) have a dashed outline, an "Inferred" badge and a Confirm button.
 * Every entry can be re-levelled (→ confirmed) or deleted, entries can be added, and the whole
 * profile can be reset.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  ChevronRight,
  GraduationCap,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  LEVELS,
  LEVEL_LABELS,
  STORY_LIMITS,
  levelRank,
  type Evidence,
  type KnowledgeEntry,
  type Level,
} from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { relativeTime } from '../../lib/format';
import {
  addKnowledgeEntry,
  confirmKnowledgeEntry,
  deleteKnowledgeEntry,
  loadKnowledge,
  resetKnowledge,
  setKnowledgeLevel,
  useAppStore,
} from '../../store';
import { Badge, Button, EmptyState, IconButton, Input, Segmented, Select, Spinner } from '../../ui';

type StatusFilter = 'all' | 'confirmed' | 'inferred';
type LevelFilter = 'all' | Level;
type QuizFilter = 'all' | 'passed' | 'failed' | 'none';

const LEVEL_OPTIONS = LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] }));

/** One human sentence per evidence item ("You answered 'Used it' in story …"). */
export function evidenceText(ev: Evidence, storyExists: (id: string) => boolean): string {
  const story = ev.storyTitle
    ? `“${ev.storyTitle}”${ev.storyId && !storyExists(ev.storyId) ? ' (deleted story)' : ''}`
    : ev.storyId && !storyExists(ev.storyId)
      ? 'a deleted story'
      : 'a story';
  const chapter = ev.chapterTitle ? `chapter “${ev.chapterTitle}” of ` : '';
  switch (ev.source) {
    case 'calibration':
      return `You answered “${ev.answer ?? ''}” in ${chapter}story ${story}`;
    case 'manual':
      return ev.storyId
        ? `You confirmed it in story ${story}`
        : `Manual edit${ev.level ? ` (${LEVEL_LABELS[ev.level]})` : ''}`;
    case 'inferred':
      return `Inferred by the agent in ${chapter}story ${story}${ev.answer ? ` from your answer “${ev.answer}”` : ''}`;
    case 'correction':
      return `You said you don't know it${ev.level ? ` (${LEVEL_LABELS[ev.level]})` : ''} in story ${story}`;
    case 'understood':
      return `You understood ${chapter}story ${story}`;
    case 'quiz':
      return `Quiz in ${chapter}story ${story}: ${ev.result ?? 'answered'}`;
  }
}

/**
 * The level the quiz result points to when it contradicts the stored level (passed at none/idea →
 * "Used it", failed at used/expert → "Know the idea"). Quiz evidence never changes a level by
 * itself; the row offers the change as one click.
 */
export function quizTension(entry: Pick<KnowledgeEntry, 'level' | 'quiz'>): Level | undefined {
  const rank = levelRank(entry.level);
  if (entry.quiz?.state === 'passed' && rank < levelRank('used')) return 'used';
  if (entry.quiz?.state === 'failed' && rank >= levelRank('used')) return 'idea';
  return undefined;
}

/** Four-step level indicator (text label next to it carries the meaning). */
function LevelSteps({ level }: { level: Level }) {
  const rank = levelRank(level);
  return (
    <span aria-hidden className="inline-flex gap-0.5">
      {LEVELS.map((l, i) => (
        <span
          key={l}
          className={cn('h-2 w-3 rounded-sm', i <= rank && rank > 0 ? 'bg-accent' : 'bg-surface-3')}
        />
      ))}
    </span>
  );
}

function EntryRow({
  entry,
  storyExists,
}: {
  entry: KnowledgeEntry;
  storyExists: (id: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const inferred = entry.status === 'inferred';
  const latest = entry.evidence[0];
  const tension = quizTension(entry);
  return (
    <li
      aria-label={`${entry.label}: ${LEVEL_LABELS[entry.level]}, ${inferred ? 'inferred' : 'confirmed'}`}
      data-status={entry.status}
      className={cn(
        'flex flex-col gap-2 rounded-lg border bg-surface px-3 py-2.5',
        inferred ? 'border-dashed border-border-strong' : 'border-solid border-border',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-fg">{entry.label}</span>
            {inferred ? (
              <Badge className="border-dashed border-border-strong">Inferred</Badge>
            ) : (
              <Badge tone="ok" icon={Check}>
                Confirmed
              </Badge>
            )}
            {entry.quiz?.state === 'passed' ? (
              <Badge tone="ok" icon={GraduationCap}>
                {tension ? 'Passed a quiz on it' : 'Verified by quiz'}
              </Badge>
            ) : entry.quiz?.state === 'failed' ? (
              <Badge tone="warn" icon={GraduationCap}>
                Quiz suggests a gap
              </Badge>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            <LevelSteps level={entry.level} />
            <span className="shrink-0 whitespace-nowrap">{LEVEL_LABELS[entry.level]}</span>
            {latest ? (
              <span className="min-w-0 truncate">
                · {evidenceText(latest, storyExists)} · {relativeTime(latest.at)}
              </span>
            ) : null}
          </div>
        </div>
        <Segmented<Level>
          aria-label={`Level of ${entry.label}`}
          size="xs"
          value={entry.level}
          onChange={(level) => void setKnowledgeLevel(entry, level)}
          options={LEVEL_OPTIONS}
        />
        {inferred ? (
          <Button size="xs" icon={Check} onClick={() => void confirmKnowledgeEntry(entry)}>
            Confirm
          </Button>
        ) : null}
        <IconButton
          icon={Trash2}
          size="xs"
          label={`Delete ${entry.label}`}
          onClick={() => void deleteKnowledgeEntry(entry)}
        />
      </div>
      {tension ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Your level says “{LEVEL_LABELS[entry.level]}”.</span>
          <Button size="xs" onClick={() => void setKnowledgeLevel(entry, tension)}>
            {`${levelRank(tension) > levelRank(entry.level) ? 'Raise' : 'Lower'} to “${LEVEL_LABELS[tension]}”`}
          </Button>
        </div>
      ) : null}
      {entry.evidence.length ? (
        <div>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-muted hover:text-fg"
          >
            <ChevronRight
              size={11}
              aria-hidden
              className={cn(
                'transition-transform motion-reduce:transition-none',
                open && 'rotate-90',
              )}
            />
            {open ? 'Hide evidence' : `All evidence (${entry.evidence.length})`}
          </button>
          {open ? (
            <ul className="mt-1 flex flex-col gap-0.5 pl-4 text-xs text-muted">
              {entry.evidence.map((ev, i) => (
                <li key={`${ev.at}-${i}`}>
                  {evidenceText(ev, storyExists)} · {relativeTime(ev.at)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function AddEntry() {
  const [label, setLabel] = useState('');
  const [level, setLevel] = useState<Level>('used');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const text = label.trim();
    if (!text || busy) return;
    setBusy(true);
    if (await addKnowledgeEntry(text, level)) setLabel('');
    setBusy(false);
  };
  return (
    <form
      aria-label="Add an entry"
      className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-surface-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-fg">
        Concept
        <Input
          value={label}
          maxLength={STORY_LIMITS.conceptLabelChars}
          placeholder="e.g. React hooks"
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-fg">
        Level
        <Select
          value={level}
          onChange={(e) => setLevel(e.target.value as Level)}
          options={LEVEL_OPTIONS}
        />
      </label>
      <Button type="submit" variant="primary" icon={Plus} disabled={!label.trim() || busy}>
        Add
      </Button>
    </form>
  );
}

export function KnowledgeScreen() {
  const knowledge = useAppStore((s) => s.knowledge);
  const profile = useAppStore((s) => s.profiles.find((p) => p.id === s.profileId));
  const summaries = useAppStore((s) => s.storySummaries);
  const [text, setText] = useState('');
  const [level, setLevel] = useState<LevelFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [quiz, setQuiz] = useState<QuizFilter>('all');
  useEffect(() => {
    void loadKnowledge();
  }, []);
  const storyIds = useMemo(() => new Set(summaries.map((s) => s.id)), [summaries]);
  const storyExists = (id: string) => storyIds.has(id);
  const entries = useMemo(() => {
    const q = text.trim().toLowerCase();
    return [...(knowledge?.entries ?? [])]
      .filter((e) => !q || e.label.toLowerCase().includes(q) || e.key.includes(q))
      .filter((e) => level === 'all' || e.level === level)
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => quiz === 'all' || (e.quiz?.state ?? 'none') === quiz)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [knowledge, text, level, status, quiz]);
  const total = knowledge?.entries.length ?? 0;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-6 pt-10 pb-16 animate-fade-in">
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg">Knowledge profile</h1>
            <p className="mt-1 text-sm text-muted">
              What Codesplainer assumes{' '}
              {profile ? `“${profile.name}” already knows` : 'you already know'}. Stories skip what
              is confirmed here and explain the rest; the labels and levels (never the evidence) are
              sent to the agent. You can change anything.
            </p>
          </div>
          <Button
            variant="danger"
            size="sm"
            icon={RotateCcw}
            disabled={!total}
            onClick={() => void resetKnowledge()}
          >
            Reset profile
          </Button>
        </header>
        <AddEntry />
        <div
          className="flex flex-wrap items-center gap-2"
          role="search"
          aria-label="Filter entries"
        >
          <Input
            icon={Search}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filter by concept"
            aria-label="Filter by concept"
            className="min-w-[12rem] flex-1"
          />
          <Select
            aria-label="Filter by level"
            value={level}
            onChange={(e) => setLevel(e.target.value as LevelFilter)}
            options={[{ value: 'all', label: 'Any level' }, ...LEVEL_OPTIONS]}
          />
          <Select
            aria-label="Filter by quiz result"
            value={quiz}
            onChange={(e) => setQuiz(e.target.value as QuizFilter)}
            options={[
              { value: 'all', label: 'Any quiz result' },
              { value: 'passed', label: 'Verified by quiz' },
              { value: 'failed', label: 'Quiz suggests a gap' },
              { value: 'none', label: 'No quiz yet' },
            ]}
          />
          <Segmented<StatusFilter>
            aria-label="Filter by status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'all', label: 'All' },
              { value: 'confirmed', label: 'Confirmed' },
              { value: 'inferred', label: 'Inferred' },
            ]}
          />
        </div>
        {!knowledge ? (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        ) : entries.length ? (
          <ul aria-label="Knowledge entries" className="flex flex-col gap-2">
            {entries.map((e) => (
              <EntryRow key={e.id} entry={e} storyExists={storyExists} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={Brain}
            title={total ? 'No entry matches the filter' : 'Nothing here yet'}
            description={
              total
                ? undefined
                : 'Answer the warm-up questions of a story, mark chapters as understood or add concepts yourself.'
            }
          />
        )}
      </div>
    </div>
  );
}
