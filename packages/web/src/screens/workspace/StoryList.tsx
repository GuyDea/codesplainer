/** Story rows (title, "3 of 7 understood" + bar, running spinner, updated time, row menu). */
import { useState } from 'react';
import { BookOpen, Ellipsis, FileDown, LoaderCircle, Pencil, Trash } from 'lucide-react';
import type { StorySummary } from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { absoluteTime, relativeTime } from '../../lib/format';
import { navigate, routes } from '../../lib/router';
import { useNow } from '../../lib/useNow';
import { deleteStoryFlow, exportStory, renameStoryFlow, useAppStore } from '../../store';
import { IconButton, Menu, type MenuItem } from '../../ui';

export function storyMenuItems(s: StorySummary): MenuItem[] {
  return [
    { id: 'rename', label: 'Rename…', icon: Pencil, onSelect: () => void renameStoryFlow(s) },
    { id: 'export', label: 'Export story', icon: FileDown, onSelect: () => void exportStory(s) },
    { type: 'separator', id: 'sep' },
    {
      id: 'delete',
      label: 'Delete…',
      icon: Trash,
      danger: true,
      onSelect: () => void deleteStoryFlow(s),
    },
  ];
}

/** "3 of 7 understood", or the phase while there are no chapters yet. */
export function storyProgressLabel(s: StorySummary): string {
  if (s.status === 'error' && s.chapterCount === 0) return 'Planning failed';
  if (s.chapterCount === 0) return 'Planning the chapters…';
  return `${s.understoodCount} of ${s.chapterCount} understood`;
}

/** Where a story comes from: its workspace, or "General topic". */
export function storySourceLabel(s: StorySummary, workspaceName?: string): string {
  return s.kind === 'general' ? 'General topic' : (workspaceName ?? 'Workspace');
}

export function StoryList({
  stories,
  loading,
  empty = 'No stories yet.',
  showSource = false,
}: {
  stories: StorySummary[];
  loading?: boolean;
  empty?: string;
  /** Show the workspace name (or "General topic") on every row. */
  showSource?: boolean;
}) {
  const now = useNow();
  if (loading && !stories.length) {
    return (
      <ul className="flex flex-col gap-2" aria-busy="true">
        {[0, 1].map((i) => (
          <li key={i} className="h-14 animate-pulse-soft rounded-xl bg-surface" />
        ))}
      </ul>
    );
  }
  if (!stories.length) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-8 text-center">
        <BookOpen size={18} className="text-subtle" aria-hidden />
        <p className="text-[0.8125rem] text-muted">{empty}</p>
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
      {stories.map((s) => (
        <StoryRow key={s.id} story={s} now={now} showSource={showSource} />
      ))}
    </ul>
  );
}

function StoryRow({
  story: s,
  now,
  showSource,
}: {
  story: StorySummary;
  now: number;
  showSource: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const workspaceName = useAppStore((st) =>
    showSource && s.workspaceId
      ? st.workspaces.find((w) => w.id === s.workspaceId)?.name
      : undefined,
  );
  const label = storyProgressLabel(s);
  return (
    <li className="group flex items-center gap-3 px-4 transition-colors hover:bg-surface-2/60">
      <button
        type="button"
        onClick={() => navigate(routes.story(s.id))}
        className="flex min-w-0 flex-1 flex-col gap-1 py-2.5 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[0.8125rem] font-medium text-fg">{s.title}</span>
          {s.runningCount > 0 ? (
            <LoaderCircle
              size={12}
              className="shrink-0 animate-spin text-accent"
              aria-label="Generating"
            />
          ) : null}
        </span>
        <span className="flex items-center gap-2 text-xs text-muted">
          {s.chapterCount > 0 ? (
            <progress
              className="h-1 w-20 shrink-0 overflow-hidden rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:bg-accent"
              max={s.chapterCount}
              value={s.understoodCount}
              aria-label={label}
            />
          ) : null}
          <span className="truncate">{label}</span>
          {showSource ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{storySourceLabel(s, workspaceName)}</span>
            </>
          ) : null}
        </span>
      </button>
      <span
        className="w-20 shrink-0 text-right text-xs text-subtle"
        title={absoluteTime(s.updatedAt)}
      >
        {relativeTime(s.updatedAt, now)}
      </span>
      <span
        className={cn(
          'shrink-0 transition-opacity',
          menuOpen
            ? 'opacity-100'
            : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
        )}
      >
        <Menu align="end" items={storyMenuItems(s)} onOpenChange={setMenuOpen}>
          <IconButton icon={Ellipsis} label="Story actions" size="xs" />
        </Menu>
      </span>
    </li>
  );
}
