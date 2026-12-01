/**
 * The story's answer language in the header: what it is and where it comes from, with a menu to
 * change it (any guess can be undone), "Automatic" to follow the learner's texts and Settings
 * again, and "Regenerate this chapter in <language>" for the chapter on screen. A change applies
 * to new content; written chapters change only when regenerated.
 */
import { useState } from 'react';
import { Languages, RefreshCw } from 'lucide-react';
import {
  KNOWN_LANGUAGES,
  cleanLanguageName,
  describeAnswerLanguage,
  hasContent,
  isRunPending,
  type StoryView,
} from '@codesplainer/shared';
import { regenerateChapter, setStoryLanguage, toast, useAppStore } from '../../store';
import { Button, Dialog, Input, Menu, type MenuItem } from '../../ui';

const SOURCE_TEXT = {
  chosen: 'you chose it',
  setting: 'Settings → Answer language',
  detected: 'the language of your texts',
  question: 'follows your question',
} as const;

export function StoryLanguageControl({
  story,
  chapterId,
}: {
  story: StoryView;
  /** The chapter on screen (offered for "Regenerate in <language>"). */
  chapterId?: string | null;
}) {
  const setting = useAppStore((s) => s.settings?.answerLanguage ?? '');
  const [otherOpen, setOtherOpen] = useState(false);
  const [other, setOther] = useState('');
  const current = describeAnswerLanguage(story, setting);
  const chapter = story.chapters.find((c) => c.id === (chapterId ?? story.currentChapterId));
  const canRegenerate =
    !!chapter && hasContent(chapter) && !isRunPending(chapter.run) && !story.language?.question;

  const regenerate = () => {
    if (chapter) void regenerateChapter(story.id, chapter.id, 'language');
  };
  const choose = async (name: string | null) => {
    const set = await setStoryLanguage(story.id, { language: name });
    if (!set || !name || !canRegenerate) return;
    toast({
      tone: 'success',
      title: `New content of this story will be in ${name}.`,
      action: { label: `Regenerate this chapter in ${name}`, onClick: regenerate },
    });
  };

  const chosen = story.language?.explicit;
  const items: MenuItem[] = [
    { type: 'label', id: 'label', label: 'Answer language' },
    {
      id: 'auto',
      label: 'Automatic',
      hint: setting.trim() ? `Settings: ${setting.trim()}` : 'Follow my texts',
      checked: !chosen,
      onSelect: () => void choose(null),
    },
    { type: 'separator', id: 'sep1' },
    ...KNOWN_LANGUAGES.map((name) => ({
      id: name,
      label: name,
      checked: chosen === name,
      onSelect: () => void choose(name),
    })),
    {
      id: 'other',
      label: 'Other language…',
      checked: !!chosen && !(KNOWN_LANGUAGES as readonly string[]).includes(chosen),
      onSelect: () => {
        setOther('');
        setOtherOpen(true);
      },
    },
    ...(canRegenerate && current.source !== 'question'
      ? [
          { type: 'separator' as const, id: 'sep2' },
          {
            id: 'regenerate',
            label: `Regenerate this chapter in ${current.label}`,
            icon: RefreshCw,
            onSelect: regenerate,
          },
        ]
      : []),
  ];
  const cleaned = cleanLanguageName(other);
  return (
    <>
      <Menu items={items} minWidth={240}>
        <Button
          size="xs"
          variant="ghost"
          icon={Languages}
          aria-label={`Answer language: ${current.label} (${SOURCE_TEXT[current.source]}). Change`}
          title={`Answers in ${current.label} (${SOURCE_TEXT[current.source]})`}
        >
          {current.source === 'question' ? 'Language: auto' : current.label}
        </Button>
      </Menu>
      <Dialog
        open={otherOpen}
        onClose={() => setOtherOpen(false)}
        title="Answer in another language"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOtherOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!cleaned}
              onClick={() => {
                setOtherOpen(false);
                if (cleaned) void choose(cleaned);
              }}
            >
              Use {cleaned ?? 'it'}
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1 text-sm text-fg">
          Language
          <Input
            value={other}
            maxLength={40}
            placeholder="For example Slovak"
            onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && cleaned) {
                e.preventDefault();
                setOtherOpen(false);
                void choose(cleaned);
              }
            }}
          />
        </label>
      </Dialog>
    </>
  );
}
