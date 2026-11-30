/**
 * KnowledgeService: the only owner of the knowledge profile's merge rules (requirements 8.3).
 * Callers send intents, never whole profiles:
 * - confirmed beats inferred: an inference about a confirmed concept only adds evidence;
 * - nothing is promoted to confirmed except by the learner (calibration answer, correction,
 *   confirm, level edit, manual entry);
 * - evidence is kept newest first, at most 10 per entry; at most 1000 entries (a confirmed entry
 *   evicts the oldest inferred one; new inferences are skipped when full).
 * Every change is one revision of the profile's file: `revision += 1`, a debounced save and one
 * `knowledge.updated { profileId, revision }` event. Profiles never mix: every function takes the
 * profile's space.
 */
import {
  STORY_LIMITS,
  cleanConceptLabel,
  conceptKey,
  answerText,
  levelRank,
  type QuizAttempt,
  type QuizQuestion,
  type CalibrationAnswer,
  type CalibrationQuestion,
  type Chapter,
  type Concept,
  type Evidence,
  type KnowledgeEntry,
  type KnowledgeFile,
  type KnowledgeView,
  type Level,
  type Story,
  isSlugLabel,
} from '@codesplainer/shared';
import { HttpError, badRequest, notFound } from '../errors';
import type { EventBus } from '../events';
import { newId } from '../ids';
import type { Logger } from '../log';
import type { ProfileSpace } from '../storage/profiles';
import { laterIso, nowIso } from '../time';

export const PROFILE_FULL = 'Your knowledge profile is full. Delete some entries.';

const clip = (text: string | undefined, max: number) =>
  text === undefined ? undefined : text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Story fields every evidence item of a story carries (snapshots). */
export function storyEvidence(
  story: Pick<Story, 'id' | 'title'>,
  chapter?: Pick<Chapter, 'title'>,
): Pick<Evidence, 'storyId' | 'storyTitle' | 'chapterTitle'> {
  return {
    storyId: story.id,
    storyTitle: clip(story.title, 200),
    ...(chapter ? { chapterTitle: clip(chapter.title, 200) } : {}),
  };
}

/** One inference to record (an agent's belief, or an unbacked assumption). */
export interface InferenceInput {
  concept: Concept;
  level: Level;
  evidence: Omit<Evidence, 'source' | 'at'>;
}

/** A mutable copy of a profile file; the service commits it only when something changed. */
class Draft {
  readonly entries: KnowledgeEntry[];
  changed = false;
  private readonly at = nowIso();

  constructor(file: KnowledgeFile) {
    this.entries = structuredClone(file.entries);
  }

  find(key: string): KnowledgeEntry | undefined {
    return this.entries.find((e) => e.key === key);
  }

  byId(id: string): KnowledgeEntry {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) throw notFound('Entry');
    return entry;
  }

  private touch(entry: KnowledgeEntry): void {
    entry.updatedAt = laterIso(entry.updatedAt);
    this.changed = true;
  }

  evidence(
    entry: KnowledgeEntry,
    source: Evidence['source'],
    ev: Omit<Evidence, 'source' | 'at'>,
    at = this.at,
  ) {
    const item: Evidence = { source, at, ...ev };
    if (item.question) item.question = clip(item.question, STORY_LIMITS.calibrationQuestionChars);
    if (item.answer) item.answer = clip(item.answer, STORY_LIMITS.otherChars);
    entry.evidence = [item, ...entry.evidence].slice(0, STORY_LIMITS.evidencePerEntry);
    this.touch(entry);
  }

  private create(concept: Concept, level: Level, status: KnowledgeEntry['status']) {
    const label = cleanConceptLabel(concept.label) || concept.key;
    const entry: KnowledgeEntry = {
      id: newId(),
      key: conceptKey(concept.key || label),
      label: label.slice(0, STORY_LIMITS.conceptLabelChars),
      level,
      status,
      createdAt: this.at,
      updatedAt: this.at,
      evidence: [],
    };
    this.entries.push(entry);
    this.changed = true;
    return entry;
  }

  /** A slug label ("http-api") takes the real label the concept now arrives with. */
  private relabel(entry: KnowledgeEntry, concept: Concept): void {
    const label = cleanConceptLabel(concept.label);
    if (!label || !isSlugLabel(entry.key, entry.label) || isSlugLabel(entry.key, label)) return;
    entry.label = label.slice(0, STORY_LIMITS.conceptLabelChars);
    this.changed = true;
  }

  /** The entry of a concept, or a new inferred one (evicting the oldest inferred entry when full). */
  ensureInferred(concept: Concept, level: Level): KnowledgeEntry | undefined {
    const key = conceptKey(concept.key || concept.label);
    const entry = this.find(key);
    if (entry) {
      this.relabel(entry, concept);
      return entry;
    }
    if (!this.makeRoom(true)) return undefined;
    return this.create({ ...concept, key }, level, 'inferred');
  }

  /** Room for one more entry: true when not full or after evicting the oldest inferred entry. */
  private makeRoom(evict: boolean): boolean {
    if (this.entries.length < STORY_LIMITS.profileEntries) return true;
    if (!evict) return false;
    let oldest = -1;
    this.entries.forEach((e, i) => {
      if (e.status !== 'inferred') return;
      const o = this.entries[oldest];
      if (!o || e.updatedAt < o.updatedAt) oldest = i;
    });
    if (oldest < 0) return false;
    this.entries.splice(oldest, 1);
    this.changed = true;
    return true;
  }

  /** Create or update a confirmed entry (the learner said so). */
  upsertConfirmed(
    concept: Concept,
    level: Level,
    source: Evidence['source'],
    ev: Omit<Evidence, 'source' | 'at'>,
  ): KnowledgeEntry {
    const key = conceptKey(concept.key || concept.label);
    let entry = this.find(key);
    if (!entry) {
      if (!this.makeRoom(true)) throw new HttpError(409, 'conflict', PROFILE_FULL);
      entry = this.create({ ...concept, key }, level, 'confirmed');
    } else this.relabel(entry, concept);
    entry.level = level;
    entry.status = 'confirmed';
    this.evidence(entry, source, { ...ev, level });
    return entry;
  }

  /**
   * An agent's belief: a new inferred entry, or the latest belief on an inferred one; a confirmed
   * entry only gets the evidence. Returns false when the profile is full (skipped).
   */
  infer(
    concept: Concept,
    level: Level,
    ev: Omit<Evidence, 'source' | 'at'>,
    source: Evidence['source'] = 'inferred',
  ): boolean {
    const key = conceptKey(concept.key || concept.label);
    let entry = this.find(key);
    if (!entry) {
      if (!this.makeRoom(false)) return false;
      entry = this.create({ ...concept, key }, level, 'inferred');
    } else {
      this.relabel(entry, concept);
      if (entry.status === 'inferred') entry.level = level;
    }
    this.evidence(entry, source, { ...ev, level });
    return true;
  }
}

export interface KnowledgeServiceDeps {
  bus: EventBus;
  log: Logger;
}

export class KnowledgeService {
  constructor(private readonly deps: KnowledgeServiceDeps) {}

  view(space: ProfileSpace): KnowledgeView {
    const file = space.knowledge.get();
    return { revision: file.revision, entries: structuredClone(file.entries) };
  }

  /** Concept keys confirmed in the profile. */
  confirmedKeys(space: ProfileSpace): Set<string> {
    return new Set(
      space.knowledge
        .get()
        .entries.filter((e) => e.status === 'confirmed')
        .map((e) => e.key),
    );
  }

  /** Free entry slots (new inferences beyond these are skipped). */
  freeSlots(space: ProfileSpace): number {
    return Math.max(0, STORY_LIMITS.profileEntries - space.knowledge.get().entries.length);
  }

  /** Whether confirmed entries for these keys can be written (409 PROFILE_FULL otherwise). */
  assertRoomFor(space: ProfileSpace, keys: string[]): void {
    const entries = space.knowledge.get().entries;
    const known = new Set(entries.map((e) => e.key));
    const fresh = new Set(keys.filter((k) => !known.has(k))).size;
    const inferred = entries.filter((e) => e.status === 'inferred').length;
    if (fresh > STORY_LIMITS.profileEntries - entries.length + inferred)
      throw new HttpError(409, 'conflict', PROFILE_FULL);
  }

  /** Run merges on a copy; commit it (revision + 1, save, one event) when anything changed. */
  private change<T>(space: ProfileSpace, fn: (draft: Draft) => T): T {
    const file = space.knowledge.get();
    const draft = new Draft(file);
    const result = fn(draft);
    if (draft.changed) {
      space.knowledge.set({ ...file, revision: file.revision + 1, entries: draft.entries });
      space.knowledge.save();
      this.deps.bus.emit({
        type: 'knowledge.updated',
        profileId: space.id,
        revision: file.revision + 1,
      });
    }
    return result;
  }

  // ---- from stories ------------------------------------------------------------------------

  /**
   * Calibration answers: every selected option with a level writes a confirmed entry (the
   * option's own concept, else the question's) with `calibration` evidence. An "Other" text is
   * evidence on an existing entry of the question's concept right away; its level comes later,
   * from the next run's `inferences`.
   */
  recordCalibration(
    space: ProfileSpace,
    story: Pick<Story, 'id' | 'title'>,
    items: { question: CalibrationQuestion; answer: CalibrationAnswer }[],
    chapter?: Pick<Chapter, 'title'>,
  ): void {
    this.change(space, (d) => {
      for (const { question, answer } of items) {
        if (answer.skipped) continue;
        const ev = { ...storyEvidence(story, chapter), question: question.text };
        for (const id of answer.optionIds) {
          const option = question.options.find((o) => o.id === id);
          if (!option?.level) continue;
          d.upsertConfirmed(option.concept ?? question.concept, option.level, 'calibration', {
            ...ev,
            answer: option.label,
          });
        }
        const other = answer.other?.trim();
        const entry = other ? d.find(question.concept.key) : undefined;
        if (entry && other) d.evidence(entry, 'calibration', { ...ev, answer: other });
      }
    });
  }

  /** Keys the calibration answers would confirm (for the room check before a commit). */
  calibrationKeys(items: { question: CalibrationQuestion; answer: CalibrationAnswer }[]): string[] {
    return items.flatMap(({ question, answer }) =>
      answer.skipped
        ? []
        : answer.optionIds.flatMap((id) => {
            const o = question.options.find((x) => x.id === id);
            return o?.level ? [conceptKey((o.concept ?? question.concept).key)] : [];
          }),
    );
  }

  /** Agent inferences (round/outline/chapter `inferences`, unbacked assumptions). */
  infer(space: ProfileSpace, items: InferenceInput[]): void {
    if (!items.length) return;
    this.change(space, (d) => {
      for (const item of items) {
        if (!d.infer(item.concept, item.level, item.evidence))
          this.deps.log.warn(`Knowledge profile of ${space.id} is full; skipped an inference.`);
      }
    });
  }

  /** "I don't actually know this": a confirmed entry with `correction` evidence. */
  correct(
    space: ProfileSpace,
    story: Pick<Story, 'id' | 'title'>,
    concept: Concept,
    level: Level,
    chapter?: Pick<Chapter, 'title'>,
  ): void {
    this.change(space, (d) =>
      d.upsertConfirmed(concept, level, 'correction', storyEvidence(story, chapter)),
    );
  }

  /**
   * "Yes, I know this" on an assumption chip: confirm the concept at least at the assumed level
   * (`max(entry.level, level)`), so the chip is backed afterwards. The Knowledge screen's Confirm
   * keeps the entry's level (`update`).
   */
  confirmConcept(
    space: ProfileSpace,
    story: Pick<Story, 'id' | 'title'>,
    concept: Concept,
    level: Level,
  ): void {
    this.change(space, (d) => {
      const entry = d.find(conceptKey(concept.key));
      const at = entry && levelRank(entry.level) > levelRank(level) ? entry.level : level;
      d.upsertConfirmed(concept, at, 'manual', storyEvidence(story));
    });
  }

  /** Mark as understood: explained concepts without an entry become inferred `idea` entries. */
  markUnderstood(
    space: ProfileSpace,
    story: Pick<Story, 'id' | 'title'>,
    chapter: Pick<Chapter, 'title' | 'explains'>,
  ): void {
    if (!chapter.explains.length) return;
    this.change(space, (d) => {
      for (const concept of chapter.explains) {
        const entry = d.find(concept.key);
        if (entry && levelRank(entry.level) >= levelRank('idea')) continue;
        if (entry?.status === 'confirmed') continue;
        d.infer(concept, 'idea', storyEvidence(story, chapter), 'understood');
      }
    });
  }

  /**
   * Quiz evidence of one question (FR-91): the given graded attempts, oldest first, against the
   * entry of the question's stored concept (created as inferred `idea` when absent). A correct
   * attempt marks the entry passed; a partial or incorrect one marks it failed and lowers an
   * inferred entry above `idea` to `idea`; confirmed levels never change. The caller (StoryService)
   * decides when attempts are released: at grading time for a concept that isn't secret, else once
   * the question and every question sharing its secret are closed, or when its quiz is removed.
   * Secrets are per chapter: the same label can still reach the profile through other paths
   * (calibration, `explains`, assumptions, quizzes in other chapters).
   */
  recordQuiz(
    space: ProfileSpace,
    input: {
      story: Pick<Story, 'id' | 'title'>;
      chapter: Pick<Chapter, 'title'>;
      question: QuizQuestion;
      attempts: QuizAttempt[];
    },
  ): void {
    const attempts = input.attempts
      .filter((a) => a.grading.status === 'graded')
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    if (!attempts.length) return;
    this.change(space, (d) => {
      const entry = d.ensureInferred(input.question.concept, 'idea');
      if (!entry) {
        this.deps.log.warn(`Knowledge profile of ${space.id} is full; skipped quiz evidence.`);
        return;
      }
      for (const a of attempts) {
        if (a.grading.status !== 'graded') continue;
        const verdict = a.grading.result.verdict;
        d.evidence(
          entry,
          'quiz',
          {
            ...storyEvidence(input.story, input.chapter),
            question: clip(input.question.prompt, STORY_LIMITS.calibrationQuestionChars),
            answer: answerText(input.question, a.answer, STORY_LIMITS.otherChars),
            result: verdict,
          },
          a.at,
        );
        if (verdict === 'correct') entry.quiz = { state: 'passed', at: a.at };
        else {
          entry.quiz = { state: 'failed', at: a.at };
          if (entry.status === 'inferred' && levelRank(entry.level) > levelRank('idea'))
            entry.level = 'idea';
        }
      }
    });
  }

  // ---- the Knowledge screen -------------------------------------------------------------------

  /** A manual entry; an existing key is updated (confirmed at the given level). */
  manualAdd(space: ProfileSpace, label: string, level: Level): KnowledgeEntry {
    const clean = cleanConceptLabel(label);
    if (!clean) throw badRequest('A label is required.');
    return structuredClone(
      this.change(space, (d) =>
        d.upsertConfirmed({ key: conceptKey(clean), label: clean }, level, 'manual', {}),
      ),
    );
  }

  /** Change level (→ confirmed) and/or confirm an inferred entry (keeps its level). */
  update(
    space: ProfileSpace,
    id: string,
    patch: { level?: Level; confirm?: boolean },
  ): KnowledgeEntry {
    return structuredClone(
      this.change(space, (d) => {
        const entry = d.byId(id);
        if (entry.status === 'confirmed' && (!patch.level || patch.level === entry.level))
          return entry;
        entry.level = patch.level ?? entry.level;
        entry.status = 'confirmed';
        d.evidence(entry, 'manual', { level: entry.level });
        return entry;
      }),
    );
  }

  remove(space: ProfileSpace, id: string): void {
    this.change(space, (d) => {
      const entry = d.byId(id);
      d.entries.splice(d.entries.indexOf(entry), 1);
      d.changed = true;
    });
  }

  reset(space: ProfileSpace): void {
    this.change(space, (d) => {
      if (!d.entries.length) return;
      d.entries.length = 0;
      d.changed = true;
    });
  }
}
