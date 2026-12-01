import { describe, expect, it } from 'vitest';
import {
  detectLanguage,
  explicitLanguageRequest,
  noteLearnerText,
  resolveAnswerLanguage,
  type Story,
} from '../src';
import { kiroSample } from './fixtures/kiro';

const STORY_QUESTION =
  'How does a question become a diagram, from the ask bar to the stored entry?';

describe('detectLanguage', () => {
  it.each([
    [STORY_QUESTION, 'English', true],
    ['How does TCP congestion control work?', 'English', true],
    ['Wie hängen die Module zusammen und wer ruft wen auf?', 'German', true],
    ['Wie funktioniert das genau?', 'German', true],
    ['Vysvětli mi, jak funguje TCP', 'Czech', true],
    ['Jak działa kontrola przeciążenia w TCP?', 'Polish', true],
    ['¿Cómo funciona el control de congestión?', 'Spanish', true],
    ['Comment fonctionne le contrôle de congestion dans TCP ?', 'French', true],
    ['TCPの輻輳制御はどのように動作しますか？', 'Japanese', true],
    ['TCP拥塞控制是如何工作的？', 'Chinese', true],
    ['Как работает управление перегрузкой в TCP?', 'Russian', true],
    ['Як працює керування перевантаженням у TCP?', 'Ukrainian', true],
  ])('%s → %s', (text, name, confident) => {
    expect(detectLanguage(text)).toEqual({ name, confident });
  });

  it('reads the German outline title of the real Kiro sample', () => {
    const outline = kiroSample<{ title: string }>('outline-code-de.json');
    expect(outline.title).toBe('Von der Frage zum gespeicherten Diagramm');
    expect(detectLanguage(outline.title)).toEqual({ name: 'German', confident: true });
  });

  it('ignores code spans and identifiers', () => {
    expect(detectLanguage('How does `AskBar.tsx` call `postQuestion`?')?.name).toBe('English');
    expect(detectLanguage('Why does submitAsk call api.ask in store/flows.ts?')?.name).toBe(
      'English',
    );
  });

  it('is unsure without evidence', () => {
    expect(detectLanguage('ok')).toBeUndefined();
    expect(detectLanguage('zod')).toBeUndefined();
    expect(detectLanguage('`x`')).toBeUndefined();
    expect(detectLanguage('Why?')).toEqual({ name: 'English', confident: false });
  });

  it('a marked letter alone is not confident in a short text', () => {
    expect(detectLanguage('Dvořák?')).toEqual({ name: 'Czech', confident: false });
    expect(detectLanguage('Straße')).toEqual({ name: 'German', confident: false });
    expect(detectLanguage('Łódź Kraków')).toEqual({ name: 'Polish', confident: false });
    // Three words with a stop word: the marked letter decides.
    expect(detectLanguage('Jak funguje řízení toku?')).toEqual({ name: 'Czech', confident: true });
  });

  it('a name with a marked letter does not flip an English text', () => {
    expect(detectLanguage('Why did Dvořák write the symphony and what is it about?')).toEqual({
      name: 'English',
      confident: true,
    });
  });
});

describe('explicitLanguageRequest', () => {
  it.each([
    ['explain TCP in Czech', 'Czech'],
    ['Please answer in german from now on.', 'German'],
    ['How does it work? In French, please.', 'French'],
    ['Vysvětli mi česky, jak funguje TCP', 'Czech'],
    ['Erkläre es mir auf Deutsch.', 'German'],
    ['Explícalo en español', 'Spanish'],
    ['Объясни по-русски', 'Russian'],
    ['日本語で説明してください', 'Japanese'],
    ['Write it in German. Actually, explain it in Czech.', 'Czech'],
  ])('%s → %s', (text, name) => {
    expect(explicitLanguageRequest(text)).toBe(name);
  });

  it.each([
    'How is state kept in React?',
    'Explain generics in TypeScript',
    'What does "Danke" mean in German?',
    STORY_QUESTION,
    'Vysvětli mi, jak funguje TCP',
  ])('no request: %s', (text) => {
    expect(explicitLanguageRequest(text)).toBeUndefined();
  });
});

describe('the answer language of a story', () => {
  const fresh = (question: string): Pick<Story, 'language' | 'question'> => {
    const s: Pick<Story, 'language' | 'question'> = { question };
    noteLearnerText(s, question);
    return s;
  };

  it('precedence: explicit request > setting > latest detected text > quote', () => {
    expect(resolveAnswerLanguage(fresh('Explain TCP in Czech'), 'French')).toEqual({
      name: 'Czech',
    });
    expect(resolveAnswerLanguage(fresh(STORY_QUESTION), 'French')).toEqual({ name: 'French' });
    expect(resolveAnswerLanguage(fresh(STORY_QUESTION), '')).toEqual({ name: 'English' });
    expect(resolveAnswerLanguage(fresh('zod?'), '')).toEqual({ quote: 'zod?' });
  });

  it('an explicit request stays in force through later English texts', () => {
    const s = fresh('Explain TCP in Czech');
    noteLearnerText(s, 'How does the congestion window grow after a loss?');
    expect(resolveAnswerLanguage(s, '')).toEqual({ name: 'Czech' });
    noteLearnerText(s, 'Now answer in German please.');
    expect(resolveAnswerLanguage(s, '')).toEqual({ name: 'German' });
  });

  it('a German free-text answer after an English question switches the detected language', () => {
    const s = fresh(STORY_QUESTION);
    noteLearnerText(s, 'Die Frage wird in eine Warteschlange gestellt und später verarbeitet.');
    expect(s.language?.detected).toBe('German');
    expect(resolveAnswerLanguage(s, '')).toEqual({ name: 'German' });
    // The setting overrides detection, not an explicit request.
    expect(resolveAnswerLanguage(s, 'Spanish')).toEqual({ name: 'Spanish' });
  });

  it('an unsure text keeps the evidence; a story from before uses its question', () => {
    const s = fresh(STORY_QUESTION);
    noteLearnerText(s, 'ok');
    expect(s.language).toEqual({ detected: 'English', latest: STORY_QUESTION });
    expect(resolveAnswerLanguage({ question: 'Wie funktioniert das genau?' }, '')).toEqual({
      name: 'German',
    });
    expect(resolveAnswerLanguage({ question: 'zod?' }, '')).toEqual({ quote: 'zod?' });
  });

  it('a short marked name is not a detected language', () => {
    const s = fresh('Dvořák?');
    expect(s.language).toEqual({ latest: 'Dvořák?' });
    expect(resolveAnswerLanguage(s, '')).toEqual({ quote: 'Dvořák?' });
  });

  it('a text without evidence does not replace the quoted text', () => {
    const s = fresh('Wie geht TCP?');
    expect(s.language).toEqual({ latest: 'Wie geht TCP?' });
    noteLearnerText(s, 'zod?');
    expect(s.language).toEqual({ latest: 'Wie geht TCP?' });
    // An unsure text with some evidence does.
    noteLearnerText(s, 'Why?');
    expect(s.language).toEqual({ latest: 'Why?' });
  });
});
