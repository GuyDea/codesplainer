/** "Ask about this chapter…": a follow-up question with the usual provider pickers. */
import { canUseChapter, type ChapterView as Chapter, type StoryView } from '@codesplainer/shared';
import { AskBar } from '../../panels/AskBar';
import {
  askChapter,
  effectiveAskChoice,
  setAskDetail,
  setAskEffort,
  setAskFast,
  setAskModel,
  setAskProvider,
  useAppStore,
} from '../../store';
import { ReaderText } from './ReaderFrame';

export function StoryAskBar({ story, chapter }: { story: StoryView; chapter: Chapter }) {
  const providers = useAppStore((s) => s.providers);
  const settings = useAppStore((s) => s.settings);
  const askPrefs = useAppStore((s) => s.askPrefs);
  const askFocus = useAppStore((s) => s.askFocus);
  const askDraft = useAppStore((s) => s.askDraft);
  const choice = effectiveAskChoice(askPrefs, settings, providers);
  const usable = canUseChapter(chapter);
  return (
    // Same frame as the chapter, so the bar lines up with the chapter's text.
    <div className="reader-scrollbar-gutter shrink-0 border-t border-border bg-surface py-2.5">
      <ReaderText margin>
        <AskBar
          variant="bar"
          scope={{ type: 'new' }}
          scopes={[]}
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
          onSubmit={async (question) => {
            if (usable) await askChapter(story.id, chapter.id, question);
          }}
          busy={!usable}
          focusSignal={askFocus}
          draft={askDraft}
          placeholder={usable ? 'Ask about this chapter…' : 'Available when the chapter is ready'}
          className="w-full"
        />
      </ReaderText>
    </div>
  );
}
