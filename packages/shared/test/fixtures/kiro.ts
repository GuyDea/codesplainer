/// <reference types="node" />
/**
 * Real Kiro CLI 3.7.1 answers (model auto) from the story-mode real-agent run, one file per
 * sample. Home paths are replaced with /repo, and every quiz answer key (correct flags, node ids,
 * order, pairs, rubrics, samples, explanations, whyWrong) is synthetic.
 */
import { readFileSync } from 'node:fs';

export const KIRO_SAMPLES = [
  'calibration-double-object.txt',
  'calibration-round1.json',
  'calibration-drilldown.json',
  'calibration-multi-tcp.json',
  'outline-code-de.json',
  'outline-general-en.json',
  'chapter-code-1.json',
  'chapter-code-3.json',
  'chapter-general-1.json',
  'catchup-react-state.json',
  'followup-playground-broken.json',
  'quiz-code-de.json',
  'quiz-general.json',
] as const;
export type KiroSample = (typeof KIRO_SAMPLES)[number];

/** The raw text of a sample. */
export function kiroText(name: KiroSample): string {
  return readFileSync(new URL(`./kiro-3.7.1/${name}`, import.meta.url), 'utf8');
}

/** A parsed JSON sample (a fresh copy on every call). */
export function kiroSample<T = Record<string, unknown>>(name: KiroSample): T {
  return JSON.parse(kiroText(name)) as T;
}
