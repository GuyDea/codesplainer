/** Every chapter understood: a recap of the key points. */
import { PartyPopper } from 'lucide-react';
import type { StoryView } from '@codesplainer/shared';
import { formatRoute, routes } from '../../lib/router';
import { Button } from '../../ui';
import { navigate } from '../../lib/router';

export function CompletionView({ story }: { story: StoryView }) {
  return (
    <div className="mx-auto flex w-full max-w-[72ch] flex-col gap-5 px-6 py-8">
      <div className="flex items-center gap-2">
        <PartyPopper size={20} className="text-accent" aria-hidden />
        <h1 className="text-xl font-semibold text-fg">
          You've finished: {story.chapters.length} chapters
        </h1>
      </div>
      <ol className="flex flex-col gap-3">
        {story.chapters.map((c, i) => (
          <li key={c.id} className="rounded-lg border border-border bg-surface p-3">
            <a
              href={formatRoute(routes.story(story.id, c.id))}
              className="text-sm font-medium text-fg hover:text-accent"
            >
              {i + 1}. {c.title}
            </a>
            {c.content?.keyPoints.length ? (
              <ul className="mt-1 list-disc pl-5 text-sm text-muted">
                {c.content.keyPoints.map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        {story.workspaceId ? (
          <Button onClick={() => navigate(routes.workspace(story.workspaceId as string))}>
            Back to the workspace
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => navigate(routes.stories())}>
          All stories
        </Button>
      </div>
    </div>
  );
}
