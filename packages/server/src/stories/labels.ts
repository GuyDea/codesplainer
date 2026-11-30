/**
 * Real labels for concepts an agent declared by key only ("assumes": [{"concept": "http-api"}],
 * "explains": ["placeholder-entry"]). Resolved at apply time, where the profile and the story are
 * known: the profile's label for the key, else the label the key has elsewhere in the story, else
 * the slug in words. Keys never change.
 */
import {
  humanizeSlug,
  isSlugLabel,
  type Concept,
  type KnowledgeEntry,
  type Story,
} from '@codesplainer/shared';

/** Every real label the story already has for a key (first one wins). */
function storyLabels(story: Story): Map<string, string> {
  const out = new Map<string, string>();
  const add = (c: { key: string; label: string } | undefined) => {
    if (c && !out.has(c.key) && !isSlugLabel(c.key, c.label)) out.set(c.key, c.label);
  };
  for (const a of story.assumptions) add(a);
  for (const r of story.calibration.rounds)
    for (const q of r.questions) {
      add(q.concept);
      for (const o of q.options) add(o.concept);
    }
  for (const ch of story.chapters) {
    ch.explains.forEach(add);
    ch.catchUps.forEach((c) => add(c.concept));
    for (const q of ch.needsInput?.questions ?? []) {
      add(q.concept);
      for (const o of q.options) add(o.concept);
    }
  }
  return out;
}

/** A function giving a concept its real label (unchanged when the label is already real). */
export function labelResolver(
  story: Story,
  entries: readonly KnowledgeEntry[],
): <T extends Concept>(concept: T) => T {
  const profile = new Map(
    entries.filter((e) => !isSlugLabel(e.key, e.label)).map((e) => [e.key, e.label]),
  );
  const fromStory = storyLabels(story);
  return (concept) => {
    if (!isSlugLabel(concept.key, concept.label)) return concept;
    const label =
      profile.get(concept.key) ?? fromStory.get(concept.key) ?? humanizeSlug(concept.label);
    return label === concept.label ? concept : { ...concept, label };
  };
}
