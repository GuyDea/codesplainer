/**
 * The learner digest of story prompts (FR-62): at most 150 profile entries as
 * `key | "label" | level | confirmed|inferred`, the ones relevant to the story first (its
 * calibration concepts, its assumptions, concepts whose label words occur in the question or the
 * outline titles), then the most recently updated. Evidence and story titles are never included.
 * Plus the story's calibration Q&A (question → answer), at most 12 lines.
 */
import {
  STORY_LIMITS,
  calibrationAnswerText,
  type KnowledgeEntry,
  type Level,
  type Story,
} from '@codesplainer/shared';

export interface DigestLine {
  key: string;
  label: string;
  level: Level;
  status: 'confirmed' | 'inferred';
}

export interface QaLine {
  question: string;
  answer: string;
}

const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu;
const wordsOf = (text: string) =>
  (text.toLowerCase().match(WORD_RE) ?? []).map((w) => w.replace(/[.-]+$/, ''));

/** Concept keys the story itself names (calibration questions and options, assumptions). */
function storyKeys(story: Story): Set<string> {
  const keys = new Set<string>();
  const rounds = [
    ...story.calibration.rounds,
    ...story.chapters.flatMap((c) => (c.needsInput ? [c.needsInput] : [])),
  ];
  for (const r of rounds)
    for (const q of r.questions) {
      keys.add(q.concept.key);
      for (const o of q.options) if (o.concept) keys.add(o.concept.key);
    }
  for (const a of story.assumptions) keys.add(a.key);
  return keys;
}

export function profileDigest(entries: readonly KnowledgeEntry[], story: Story): DigestLine[] {
  const keys = storyKeys(story);
  const text = new Set(
    wordsOf(
      [story.question, story.outline.title ?? '', ...story.chapters.map((c) => c.title)].join(' '),
    ),
  );
  const mentioned = (e: KnowledgeEntry) => {
    const words = wordsOf(e.label).filter((w) => w.length >= 3);
    return words.length > 0 && words.some((w) => text.has(w));
  };
  const newest = (a: KnowledgeEntry, b: KnowledgeEntry) =>
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  const relevant = entries.filter((e) => keys.has(e.key) || mentioned(e)).sort(newest);
  const chosen = new Set(relevant);
  const rest = entries.filter((e) => !chosen.has(e)).sort(newest);
  return [...relevant, ...rest].slice(0, STORY_LIMITS.digestEntries).map((e) => ({
    key: e.key,
    label: e.label,
    level: e.level,
    status: e.status,
  }));
}

/** The story's calibration questions with the learner's answers (story rounds, ≤ 12). */
export function calibrationQa(story: Story): QaLine[] {
  const lines: QaLine[] = [];
  for (const round of story.calibration.rounds) {
    for (const answer of round.answers ?? []) {
      const question = round.questions.find((q) => q.id === answer.questionId);
      if (question)
        lines.push({ question: question.text, answer: calibrationAnswerText(question, answer) });
    }
  }
  return lines.slice(0, STORY_LIMITS.calibrationQuestionsTotal);
}
