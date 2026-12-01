/** The questions asked about one chapter and their answers. */
import { Trash2 } from 'lucide-react';
import { isRunPending, type ChapterView as Chapter, type StoryView } from '@codesplainer/shared';
import { BlockList } from '../../story/blocks/BlockList';
import { deleteFollowUp, openCode, retryStoryRun, setAskDraft } from '../../store';
import { Badge, IconButton } from '../../ui';
import { RunProgress } from './RunProgress';
import { LanguageQuestionCard, languageQuestionInline } from './LanguageQuestionCard';
import { LanguageSwitchNote, languageSwitchInline } from './LanguageSwitchNote';
import { RunState } from './RunState';

export function FollowUpThread({ story, chapter }: { story: StoryView; chapter: Chapter }) {
  if (!chapter.followUps.length) return null;
  const languageFor = languageQuestionInline(story, chapter.id)
    ? story.language?.question?.trigger.followUpId
    : undefined;
  const switchedFor = languageSwitchInline(story, chapter.id)
    ? story.language?.switched?.trigger.followUpId
    : undefined;
  return (
    <section aria-label="Questions about this chapter" className="flex flex-col gap-4">
      <h2 className="text-sm font-semibold text-fg">Your questions</h2>
      {chapter.followUps.map((f) => (
        <article key={f.id} className="flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 rounded-lg bg-accent-soft/60 px-3 py-2 text-sm text-fg">
              {f.question}
            </p>
            {f.chapterVersion < chapter.version ? <Badge>About an earlier version</Badge> : null}
            <IconButton
              icon={Trash2}
              label="Delete this question"
              size="xs"
              onClick={() => void deleteFollowUp(story.id, f.id)}
            />
          </div>
          {languageFor === f.id ? <LanguageQuestionCard story={story} /> : null}
          {switchedFor === f.id ? (
            <div className="pl-3">
              <LanguageSwitchNote story={story} />
            </div>
          ) : null}
          {f.answer ? (
            <div className="pl-3">
              <BlockList
                blocks={f.answer.blocks}
                scope={{ kind: 'unit', unitId: f.id, attempt: f.run.attempt }}
                workspaceId={story.workspaceId}
                onOpenRef={(ref) => void openCode(ref)}
                onAsk={setAskDraft}
              />
            </div>
          ) : isRunPending(f.run) ? (
            <RunProgress story={story} run={f.run} label="Answering…" className="h-auto p-3" />
          ) : f.run.status === 'error' || f.run.status === 'cancelled' ? (
            <RunState
              storyId={story.id}
              run={f.run}
              what="Answering"
              compact
              onRetry={(body) => void retryStoryRun(story.id, f.run.id, body)}
            />
          ) : null}
        </article>
      ))}
    </section>
  );
}
