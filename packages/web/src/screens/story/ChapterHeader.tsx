import type { Chapter } from '@codesplainer/shared';

export function ChapterHeader({
  chapter,
  index,
  total,
}: {
  chapter: Chapter;
  index: number;
  total: number;
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <p className="text-xs font-medium tracking-wide text-subtle uppercase">
        Chapter {index + 1} of {total}
      </p>
      <h1 className="text-xl font-semibold text-fg">{chapter.title}</h1>
      <p className="text-[14.5px] text-fg">{chapter.goal}</p>
      <p className="text-sm text-muted">
        <span className="font-medium">Why it matters:</span> {chapter.why}
      </p>
      {chapter.explains.length ? (
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
          <span>Explained here:</span>
          {chapter.explains.map((c) => (
            <span key={c.key} className="rounded-full bg-surface-2 px-2 py-0.5 text-fg">
              {c.label}
            </span>
          ))}
        </p>
      ) : null}
    </header>
  );
}
