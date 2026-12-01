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
/** Verbs that are about the answer itself: "answer in German", "please reply in Czech". */
const ANSWER_VERBS = 'answer|respond|reply|write|speak|talk|continue';
/** "answer in German", "write it in Czech", "reply back in French from now on". */
const CLEAR_ANSWER = new RegExp(
  `\\b(?:${ANSWER_VERBS})\\b(?:\\s+(?:me|it|this|that|back|again|everything|please))*\\s+in (${NAMES})\\b`,
  'gi',
);
/**
 * "explain it in Czech", "explain this to me in German", "tell me in Spanish", and with no object
 * at all "Explain in German." (nothing there could be the topic).
 */
const CLEAR_PRONOUN = new RegExp(
  `\\b(?:${VERBS})\\b(?:\\s+(?:it|this|that|me|everything))?(?:\\s+(?:to me|for me|again|please))?\\s+in (${NAMES})\\b`,
  'gi',
);
/** A trailing ", in Czech" ("Explain TCP, in Czech please."). */
const CLEAR_TRAILING = new RegExp(
  `,\\s*(?:please\\s+)?in (${NAMES})(?:,?\\s+please)?\\s*(?=$|[.!?\\n])`,
  'gim',
);
/** "In Czech, please." / "in German please" as a sentence of its own. */
const STANDALONE_REQUEST = new RegExp(
  `(?:^|[.!?\\n]\\s*)(?:please,?\\s+)?in (${NAMES})(?:,?\\s+please)?\\s*[.!]?\\s*(?=$|[.!?\\n])`,
  'gim',
);
/**
 * A verb, an object and "in <Language>": "explain TCP in Czech" (a request) or "explain the past
 * tense in German" (a topic). The app asks which one is meant.
 */
const VERB_OBJECT = new RegExp(`\\b(?:${VERBS})\\b[^.?!\\n]{0,80}?\\bin (${NAMES})\\b`, 'gi');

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

/** A sentence that asks something ("How do I write this in Chinese?", "Why do people speak …"). */
const INTERROGATIVE =
  /^(?:how|why|what|when|where|which|who|whom|whose|is|are|am|was|were|do|does|did|can|could|should|would|will|shall|may|might)\b/i;
/** A polite request before the verb: "Can you explain it in Czech?". */
const POLITE_REQUEST = /\b(?:can|could|would|will)\s+you\s+(?:please\s+)?$/i;
const REPLY_VERB = /^(?:answer|respond|reply)\b/i;

/**
 * A verb-and-"in X" match inside a question about the language itself ("How do I use it in
 * Japanese?"): the language may be the topic, so it is not a clear request. A reply verb or a
 * polite request ("Could you explain this in German?") stays clear.
 */
function insideQuestion(text: string, at: number, match: string): boolean {
  if (REPLY_VERB.test(match)) return false;
  const start = Math.max(...['.', '!', '?', '\n'].map((c) => text.lastIndexOf(c, at - 1))) + 1;
  const before = text.slice(start, at);
  if (POLITE_REQUEST.test(before)) return false;
  // "Explain it in Czech: how does TCP work?" is a request followed by the question.
  const endAt = text.slice(at + match.length).search(/[.!?:;,\n]/);
  const end = endAt < 0 ? '' : (text[at + match.length + endAt] ?? '');
  return end === '?' || INTERROGATIVE.test(before.trim());
}

export type LanguageRequest =
  /** The text asks for an answer language. */
  | { kind: 'clear'; name: string }
  /** It may ask for one, or name the language as its topic: ask the learner. */
  | { kind: 'ambiguous'; name: string }
  | { kind: 'none' };

/**
 * Whether a text asks for an answer language. Only language names count ("in React" never does).
 * Clear: phrasings about the answer ("answer in German", "explain it in Czech", "…, in Czech",
 * "In French, please.", "auf Deutsch", "česky"); with several, the last wins. Ambiguous: a verb, an
 * object and "in <Language>" ("explain TCP in Czech", "explain the past tense in German"), or a
 * question about the language ("How do I write this in Chinese?").
 */
export function classifyLanguageRequest(text: string): LanguageRequest {
  const clear: { at: number; name: string }[] = [];
  const questioned: { at: number; name: string }[] = [];
  for (const re of [CLEAR_ANSWER, CLEAR_PRONOUN, CLEAR_TRAILING, STANDALONE_REQUEST]) {
    re.lastIndex = 0;
    const verbal = re === CLEAR_ANSWER || re === CLEAR_PRONOUN;
    for (const m of text.matchAll(re)) {
      const name = canonical(m[1] ?? '');
      const at = m.index ?? 0;
      if (!name) continue;
      if (verbal && insideQuestion(text, at, m[0])) questioned.push({ at: at + m[0].length, name });
      else clear.push({ at: at + m[0].length, name });
    }
  }
  for (const [re, name] of NATIVE_REQUESTS) {
    const m = re.exec(text);
    if (m) clear.push({ at: m.index + m[0].length, name });
  }
  if (clear.length) {
    clear.sort((a, b) => a.at - b.at);
    return { kind: 'clear', name: (clear[clear.length - 1] as { name: string }).name };
  }
  VERB_OBJECT.lastIndex = 0;
  let ambiguous: string | undefined;
  for (const m of text.matchAll(VERB_OBJECT)) ambiguous = canonical(m[1] ?? '') ?? ambiguous;
  if (questioned.length) {
    questioned.sort((a, b) => a.at - b.at);
    ambiguous ??= (questioned[questioned.length - 1] as { name: string }).name;
  }
  return ambiguous ? { kind: 'ambiguous', name: ambiguous } : { kind: 'none' };
}

/** The language a text clearly asks for (English name), or undefined. */
export function explicitLanguageRequest(text: string): string | undefined {
  const r = classifyLanguageRequest(text);
  return r.kind === 'clear' ? r.name : undefined;
}

/** A language name the learner typed ("Other…"): a known name, else a short name of letters. */
export function cleanLanguageName(text: string): string | undefined {
  const t = text.replace(/\s+/g, ' ').trim();
  const known = canonical(t);
  if (known) return known;
  if (!t || t.length > 40 || !LANGUAGE_NAME_RE.test(t)) return undefined;
  return t;
}

/** What an answer language name may look like ("Czech", "Brazilian Portuguese", "Swiss-German"). */
export const LANGUAGE_NAME_RE = /^\p{L}[\p{L}\p{M} '()-]{0,39}$/u;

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
    'the and is are of to how what where who does do from with a an in or not as if its this that it why when which can you me my explain works work into about be for on at has have was will there but than then your',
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

/**
 * The lower-case words of a prose text. English possessives and contractions lose their suffix
 * first ("server's" → "server", "isn't" → "isn"), so the "s" is not read as the Czech "s".
 */
function wordsOf(prose: string): string[] {
  return (
    prose
      .toLowerCase()
      .replace(/(\p{L})['’](?:s|t|re|ve|ll|d|m)(?!\p{L})/gu, '$1')
      .match(/\p{L}+/gu) ?? []
  );
}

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
  const words = wordsOf(prose);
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
/** Below this many words an unsure detection never asks ("why?", "ok thanks"). */
const ASK_MIN_WORDS = 3;

const wordCount = (text: string) => wordsOf(proseOf(text)).length;

/**
 * How much an unsure text points to `name`: its stop words, its script, its marked letters. One
 * stop word is noise ("I use pnpm" is not Polish because of "i").
 */
function evidenceFor(text: string, name: string): number {
  const prose = proseOf(text);
  const words = wordsOf(prose);
  const set = STOP_SETS[name];
  let score = set ? words.filter((w) => set.has(w)).length : 0;
  if (STRONG.some(([re, n]) => n === name && re.test(prose))) score += 1;
  for (const [re, n] of SCRIPTS)
    if (n(prose) === name && (prose.match(re) ?? []).length >= 2) score += 2;
  return score;
}

/** A reason to ask the learner which language to answer in (the server turns it into a question). */
export interface LanguageAsk {
  kind: 'start' | 'switch';
  /** The language the text suggests. */
  suggested: string;
  /** The language the story answers in so far (start: the language of the question). */
  current: string;
  /** The learner text that raised it (≤ 160 chars). */
  text: string;
}

/** A confident text in another language switched the story's language (the server adds the note). */
export interface LanguageSwitched {
  kind: 'switched';
  from: string;
  to: string;
  /** The learner text that switched it (≤ 160 chars). */
  text: string;
}

/**
 * For a text with an ambiguous request: the language it may ask for and the language of the text
 * itself (the ambiguous phrasings are English unless the rest clearly says otherwise). Undefined
 * when there is nothing to ask ("Explain the modules in English").
 */
export function ambiguousLanguageChoice(
  text: string,
): { suggested: string; current: string } | undefined {
  const request = classifyLanguageRequest(text);
  if (request.kind !== 'ambiguous') return undefined;
  const rest = detectLanguage(text);
  const current = rest?.confident && rest.name !== request.name ? rest.name : 'English';
  return current === request.name ? undefined : { suggested: request.name, current };
}

/** The name the story answers in now, when it has one (explicit, setting, detected). */
export function currentLanguageName(
  story: Pick<Story, 'language'>,
  answerLanguage: string,
): string | undefined {
  return story.language?.explicit || answerLanguage.trim() || story.language?.detected;
}

/**
 * Update a story's language evidence from one learner question (the story question or a
 * follow-up; answers to quiz or warm-up questions never count) and say whether to ask the learner
 * or that the language switched. Answers follow the language of the latest question; the app asks
 * only when unsure.
 * - A clear request sets the language (and answers an open question).
 * - While a question is open, or once the learner chose (`confirmed`) or Settings → Answer
 *   language is set, nothing asks or switches; texts only add evidence.
 * - An ambiguous request asks ("start" on a story without evidence, else "switch").
 * - A text confidently in another language than the story's switches to it ("switched"; the
 *   learner sees "Switched to X · Undo"). Unsure with 3+ words and real evidence, it asks to
 *   switch. Short texts ("why?", "ok thanks") and texts without evidence ("I use pnpm") do
 *   neither. Without a current language a confident text is adopted.
 * - An unsure text without evidence ("zod?") only fills an empty quote.
 */
export function noteLearnerText(
  story: Pick<Story, 'language'>,
  text: string,
  answerLanguage = '',
): LanguageAsk | LanguageSwitched | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const fresh = !story.language?.explicit && !story.language?.detected && !story.language?.latest;
  const lang = { ...story.language };
  story.language = lang;
  const quoted = trimmed.slice(0, LATEST_CHARS);
  const request = classifyLanguageRequest(trimmed);
  if (request.kind === 'clear') {
    lang.explicit = request.name;
    lang.confirmed = true;
    delete lang.question;
    delete lang.switched;
    if (!lang.latest) lang.latest = quoted;
    return undefined;
  }
  const settled = Boolean(lang.question || lang.confirmed || answerLanguage.trim());
  const current = currentLanguageName(story, answerLanguage);
  if (request.kind === 'ambiguous' && !settled) {
    if (fresh) {
      const choice = ambiguousLanguageChoice(trimmed);
      lang.latest = quoted;
      if (choice) return { kind: 'start', ...choice, text: quoted };
    } else if (current && current !== request.name) {
      return { kind: 'switch', suggested: request.name, current, text: quoted };
    }
  }
  const detected = detectLanguage(trimmed);
  if (detected && current && detected.name !== current) {
    if (!settled && detected.confident) {
      // Nothing is chosen or set, so `current` is the detected language: follow the new text.
      lang.detected = detected.name;
      lang.latest = quoted;
      return { kind: 'switched', from: current, to: detected.name, text: quoted };
    }
    const unsureButLikely =
      wordCount(trimmed) >= ASK_MIN_WORDS && evidenceFor(trimmed, detected.name) >= 2;
    if (!settled && unsureButLikely)
      return { kind: 'switch', suggested: detected.name, current, text: quoted };
    // Evidence only: a choice or the setting decides, so this changes no answer.
    if (detected.confident && (lang.explicit || answerLanguage.trim())) {
      lang.detected = detected.name;
      lang.latest = quoted;
    }
    return undefined;
  }
  if (detected?.confident) {
    lang.detected = detected.name;
    lang.latest = quoted;
  } else if (!lang.detected && (detected || !lang.latest)) {
    lang.latest = quoted;
  }
  return undefined;
}

/** The options of a language question (the card adds "Other…" for a typed name). */
export function languageQuestionOptions(
  ask: Pick<LanguageAsk, 'kind' | 'suggested' | 'current'>,
): { id: string; label: string; language: string }[] {
  return ask.kind === 'start'
    ? [
        { id: 'suggested', label: ask.suggested, language: ask.suggested },
        {
          id: 'current',
          label: `${ask.current} (the language of your question)`,
          language: ask.current,
        },
      ]
    : [
        { id: 'current', label: `Continue in ${ask.current}`, language: ask.current },
        { id: 'suggested', label: `Switch to ${ask.suggested}`, language: ask.suggested },
      ];
}

/**
 * The learner chose a language (an answer to the language question, or the story header): it is
 * the story's language from now on and nothing asks again. `null` = automatic again (follow the
 * learner's texts and Settings). Returns the run ids that waited for the choice.
 */
export function chooseStoryLanguage(story: Pick<Story, 'language'>, name: string | null): string[] {
  const lang = { ...story.language };
  const held = lang.question?.held ?? [];
  delete lang.question;
  delete lang.switched;
  if (name) {
    lang.explicit = name;
    lang.confirmed = true;
  } else {
    delete lang.explicit;
    delete lang.confirmed;
  }
  story.language = lang;
  return held;
}

export type AnswerLanguage = { name: string } | { quote: string };

/**
 * The answer language of a story run: the learner's choice or explicit request, else Settings →
 * Answer language, else the language of the learner's latest text, else that text (or the
 * question) to quote ("the language of …").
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

/** Where the story's answer language comes from (shown in the story header). */
export function describeAnswerLanguage(
  story: Pick<Story, 'language' | 'question'>,
  answerLanguage: string,
): { label: string; source: 'chosen' | 'setting' | 'detected' | 'question' } {
  const lang = resolveAnswerLanguage(story, answerLanguage);
  if (story.language?.explicit) return { label: story.language.explicit, source: 'chosen' };
  if (answerLanguage.trim()) return { label: answerLanguage.trim(), source: 'setting' };
  if ('name' in lang) return { label: lang.name, source: 'detected' };
  return { label: 'The language of your question', source: 'question' };
}

/**
 * The answer language of one text (diagram runs): the asker's choice, a clear request, the
 * setting, confident detection, else the text quoted.
 */
export function textAnswerLanguage(
  text: string,
  answerLanguage: string,
  chosen?: string,
): AnswerLanguage {
  if (chosen) return { name: chosen };
  const explicit = explicitLanguageRequest(text);
  if (explicit) return { name: explicit };
  const setting = answerLanguage.trim();
  if (setting) return { name: setting };
  const detected = detectLanguage(text);
  return detected?.confident ? { name: detected.name } : { quote: text };
}
