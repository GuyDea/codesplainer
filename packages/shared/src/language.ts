/**
 * Small deterministic language detection for the answer language of agent runs (no dependency,
 * runs in the server and in tests). It knows about twenty languages; when it is unsure it returns
 * undefined and prompts quote the learner's text instead ("the language of …").
 */
import type { Story } from './story';

/** English names of the languages this module knows. */
export const KNOWN_LANGUAGES = [
  'English',
  'German',
  'French',
  'Spanish',
  'Italian',
  'Portuguese',
  'Dutch',
  'Czech',
  'Polish',
  'Swedish',
  'Russian',
  'Ukrainian',
  'Greek',
  'Hebrew',
  'Arabic',
  'Hindi',
  'Thai',
  'Korean',
  'Japanese',
  'Chinese',
] as const;

const NAMES = KNOWN_LANGUAGES.join('|');
const VERBS =
  'answer|explain|write|respond|reply|teach|describe|tell|talk|speak|continue|translate|use';
/** "explain TCP in Czech", "please answer in German from now on". */
const VERB_REQUEST = new RegExp(`\\b(?:${VERBS})\\b[^.?!\\n]{0,80}?\\bin (${NAMES})\\b`, 'gi');
/** "In Czech, please." / "in German please" as a sentence of its own. */
const STANDALONE_REQUEST = new RegExp(
  `(?:^|[.!?\\n]\\s*)(?:please,?\\s+)?in (${NAMES})(?:,?\\s+please)?\\s*[.!]?\\s*(?=$|[.!?\\n])`,
  'gim',
);

/** Native ways of asking for a language. */
const NATIVE_REQUESTS: [RegExp, (typeof KNOWN_LANGUAGES)[number]][] = [
  [/\bauf deutsch\b/i, 'German'],
  [/\ben fran[cç]ais\b/i, 'French'],
  [/\ben espa[nñ]ol\b/i, 'Spanish'],
  [/\bin italiano\b/i, 'Italian'],
  [/\bem portugu[eê]s\b/i, 'Portuguese'],
  [/\bin het nederlands\b/i, 'Dutch'],
  [/\bpo polsku\b/i, 'Polish'],
  [/(?:^|[^\p{L}])(?:česky|cesky|v češtině|v cestine)(?![\p{L}])/iu, 'Czech'],
  [/\bpå svenska\b/i, 'Swedish'],
  [/по-?\s?русски/i, 'Russian'],
  [/українською/i, 'Ukrainian'],
  [/στα ελληνικά/i, 'Greek'],
  [/בעברית/, 'Hebrew'],
  [/بالعربية/, 'Arabic'],
  [/हिंदी में|हिन्दी में/, 'Hindi'],
  [/ภาษาไทย/, 'Thai'],
  [/한국어로/, 'Korean'],
  [/日本語で/, 'Japanese'],
  [/用中文|中文回答/, 'Chinese'],
];

const canonical = (name: string) =>
  KNOWN_LANGUAGES.find((l) => l.toLowerCase() === name.toLowerCase());

/**
 * The language a text explicitly asks for (English name), or undefined. Only language names
 * count: "in React" or "in TypeScript" are not requests. With several requests the last wins.
 */
export function explicitLanguageRequest(text: string): string | undefined {
  const hits: { at: number; name: string }[] = [];
  for (const re of [VERB_REQUEST, STANDALONE_REQUEST]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const name = canonical(m[1] ?? '');
      if (name) hits.push({ at: (m.index ?? 0) + m[0].length, name });
    }
  }
  for (const [re, name] of NATIVE_REQUESTS) {
    const m = re.exec(text);
    if (m) hits.push({ at: m.index + m[0].length, name });
  }
  hits.sort((a, b) => a.at - b.at);
  return hits[hits.length - 1]?.name;
}

// ---- detection -------------------------------------------------------------------------------

const SCRIPTS: [RegExp, (text: string) => string][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, () => 'Japanese'],
  [/\p{Script=Hangul}/gu, () => 'Korean'],
  [/\p{Script=Han}/gu, () => 'Chinese'],
  [/\p{Script=Cyrillic}/gu, (t) => (/[іїєґІЇЄҐ]/.test(t) ? 'Ukrainian' : 'Russian')],
  [/\p{Script=Greek}/gu, () => 'Greek'],
  [/\p{Script=Hebrew}/gu, () => 'Hebrew'],
  [/\p{Script=Arabic}/gu, () => 'Arabic'],
  [/\p{Script=Devanagari}/gu, () => 'Hindi'],
  [/\p{Script=Thai}/gu, () => 'Thai'],
];

const STOP_WORDS: Record<string, string> = {
  English:
    'the and is are of to how what where who does do from with an this that it why when which can you me my explain works work into about be for on at has have was will there',
  German:
    'der die das und ist sind wie was nicht ein eine zu von mit den dem auf für ich mir du funktioniert warum wann genau zum zur es wird bitte erkläre',
  French:
    'le la les et est sont comment que qui un une des du pour dans avec ne pas je moi fonctionne pourquoi quoi ce explique',
  Spanish:
    'el los las y es son cómo como qué un una del para con por no yo funciona porqué explica',
  Italian: 'il lo gli è sono come che un una di del per con non io mi funziona perché spiega',
  Portuguese: 'o os as é são como que um uma do da para com não eu funciona porque explique',
  Dutch: 'de het een en is zijn hoe wat niet van met voor ik mij werkt waarom uitleggen',
  Czech:
    'a je jsou jak co to se na v ve z ze s pro mi mě funguje proč kde který vysvětli prosím ale že',
  Polish: 'i jest są jak co to się na w z do dla mi mnie działa dlaczego czy nie że wyjaśnij',
  Swedish: 'och är hur vad inte en ett att det som på med för jag mig fungerar varför förklara',
};
const STOP_SETS = Object.fromEntries(
  Object.entries(STOP_WORDS).map(([name, words]) => [name, new Set(words.split(' '))]),
);

/** Letters that only (or nearly only) one of the Latin-script languages uses. */
const STRONG: [RegExp, string][] = [
  [/[ěřůťď]/i, 'Czech'],
  [/[ąęłśźż]/i, 'Polish'],
  [/[ßü]/i, 'German'],
  [/[ñ¿¡]/i, 'Spanish'],
  [/[ãõ]/i, 'Portuguese'],
  [/å/i, 'Swedish'],
];

/** Text without code: fences, `spans`, paths, file names and identifiers. */
function proseOf(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\S*[/\\]\S*/g, ' ')
    .replace(/\b\w+\.\w{1,5}\b/g, ' ')
    .replace(/\b[a-z]+[A-Z]\w*\b|\b\w+_\w+\b/g, ' ');
}

export interface DetectedLanguage {
  /** English name of the language. */
  name: string;
  /** Enough evidence to state it as the answer language. */
  confident: boolean;
}

/** The language of a learner text, or undefined when there is no evidence. */
export function detectLanguage(text: string): DetectedLanguage | undefined {
  const prose = proseOf(text);
  const latin = (prose.match(/\p{Script=Latin}/gu) ?? []).length;
  for (const [re, name] of SCRIPTS) {
    const count = (prose.match(re) ?? []).length;
    if (count && count >= latin / 2) {
      const cjk = re.source.includes('Han') || re.source.includes('Hiragana');
      return { name: name(prose), confident: count >= (cjk ? 2 : 4) };
    }
  }
  const words = prose.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (!words.length) return undefined;
  const scores = Object.entries(STOP_SETS)
    .map(([name, set]) => ({ name, hits: words.filter((w) => set.has(w)).length }))
    .sort((a, b) => b.hits - a.hits);
  const strong = STRONG.filter(([re]) => re.test(prose)).map(([, name]) => name);
  const [first, second] = scores;
  const marked = scores.find((s) => strong.includes(s.name));
  // A marked letter decides unless another language clearly has more words ("Dvořák wrote …").
  // Alone it is a hint: a name ("Dvořák?") is confident only with 3+ words and a stop word.
  if (marked && marked.hits + 1 >= (first?.hits ?? 0))
    return { name: marked.name, confident: words.length >= 3 && marked.hits >= 1 };
  if (!first || first.hits === 0) return undefined;
  const margin = first.hits - (second?.hits ?? 0);
  if (margin === 0) return undefined;
  return { name: first.name, confident: words.length >= 4 && margin >= 2 };
}

// ---- the answer language of a story ------------------------------------------------------------

const LATEST_CHARS = 160;

/**
 * Update a story's language evidence from one learner text (the question, a follow-up, a free-text
 * quiz answer or an "Other" calibration answer). An explicit request stays in force until the next
 * one. A text with a confident language becomes the latest evidence. While nothing is confident,
 * an unsure text with some evidence ("Why?") becomes the quoted text; one without any ("zod?")
 * only fills an empty slot.
 */
export function noteLearnerText(story: Pick<Story, 'language'>, text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const lang = { ...story.language };
  const explicit = explicitLanguageRequest(trimmed);
  if (explicit) lang.explicit = explicit;
  const detected = detectLanguage(trimmed);
  if (detected?.confident) {
    lang.detected = detected.name;
    lang.latest = trimmed.slice(0, LATEST_CHARS);
  } else if (!lang.detected && (detected || !lang.latest)) {
    lang.latest = trimmed.slice(0, LATEST_CHARS);
  }
  story.language = lang;
}

export type AnswerLanguage = { name: string } | { quote: string };

/**
 * The answer language of a story run: the latest explicit request, else Settings → Answer
 * language, else the language of the learner's latest text, else that text (or the question) to
 * quote ("the language of …").
 */
export function resolveAnswerLanguage(
  story: Pick<Story, 'language' | 'question'>,
  answerLanguage: string,
): AnswerLanguage {
  const setting = answerLanguage.trim();
  if (story.language?.explicit) return { name: story.language.explicit };
  if (setting) return { name: setting };
  if (story.language?.detected) return { name: story.language.detected };
  if (story.language?.latest) return { quote: story.language.latest };
  // A story from before language evidence existed: its question decides.
  return textAnswerLanguage(story.question, '');
}

/** The answer language of one text (diagram runs): explicit, setting, confident detection, quote. */
export function textAnswerLanguage(text: string, answerLanguage: string): AnswerLanguage {
  const explicit = explicitLanguageRequest(text);
  if (explicit) return { name: explicit };
  const setting = answerLanguage.trim();
  if (setting) return { name: setting };
  const detected = detectLanguage(text);
  return detected?.confident ? { name: detected.name } : { quote: text };
}
