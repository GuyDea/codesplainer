import { describe, expect, it } from 'vitest';
import { HARD_RULES } from '../src/agents/prompt';
import { STORY_SYSTEM_PROMPT, buildStoryPrompt, quoteBlock } from '../src/agents/story-prompt';
import { calibrationQa, profileDigest } from '../src/knowledge/digest';
import { chapter, followUp, prose, run, story, task } from './story-fixtures';

describe('story system prompt', () => {
  it('carries the read-only rules verbatim', () => {
    expect(STORY_SYSTEM_PROMPT).toContain(
      '- Never create, modify, move or delete files. Never run builds, tests, installs, git commands or network requests.',
    );
    expect(STORY_SYSTEM_PROMPT).toContain(
      'Never run commands that write files or access the network',
    );
  });

  it('reuses the diagram rules except the diagram-only ones', () => {
    for (const key of ['fewWords', 'size', 'altitude', 'groups', 'verified'] as const)
      expect(STORY_SYSTEM_PROMPT).toContain(HARD_RULES[key]);
    expect(STORY_SYSTEM_PROMPT).not.toContain(HARD_RULES.highlight);
    expect(STORY_SYSTEM_PROMPT).not.toContain('exactly ONE small diagram');
    expect(STORY_SYSTEM_PROMPT).toContain(`- In code stories: ${HARD_RULES.verified}`);
    expect(STORY_SYSTEM_PROMPT).toContain('## Refs (code stories only)');
  });

  it('states the sandbox rules for html', () => {
    expect(STORY_SYSTEM_PROMPT).toMatch(/Never use localStorage, sessionStorage/);
    expect(STORY_SYSTEM_PROMPT).toContain('--cs-accent');
  });
});

describe('user prompts', () => {
  const ch1 = chapter({
    id: 'c1',
    title: 'Big picture',
    goal: 'See the parts',
    content: {
      summary: 'Parts overview.',
      keyPoints: [],
      blocks: [prose('Intro')],
      suggestQuiz: false,
    },
  });
  const ch2 = chapter({ id: 'c2', title: 'Entry points', goal: 'Find main', content: undefined });
  const s = story({ chapters: [ch1, ch2], currentChapterId: 'c2' });

  it('outline: workspace, mode, story and task; compact variant without the tree', () => {
    const p = buildStoryPrompt(
      task(story({ phase: 'outlining', chapters: [] }), { purpose: 'story-outline' }),
    );
    expect(p.agent).toBe('story');
    expect(p.user).toContain('# Workspace');
    expect(p.user).toContain('demo/');
    expect(p.user).toContain('# Mode\nCode-grounded story');
    expect(p.user).toContain('# Task: outline');
    expect(p.user).toContain('4-7 chapters');
    expect(p.followUp).not.toContain('Tree (generated');
    expect(p.followUp).toContain('Same workspace as before');
  });

  it('chapter: earlier chapters, this chapter marked, no previous version', () => {
    const p = buildStoryPrompt(
      task(s, { purpose: 'story-chapter', chapterId: 'c2', allowQuestions: false }),
    );
    expect(p.user).toContain('2. Entry points — Find main   ← this chapter');
    expect(p.user).toContain('# Earlier chapters\n- Big picture — Parts overview.');
    expect(p.user).toContain('Title: Entry points');
    expect(p.user).not.toContain('# Previous version');
    expect(p.user).toContain('Questions are not allowed now');
    expect(p.followUp).toContain('(The outline is in the earlier messages.)');
  });

  it('regenerate lists the previous block types, also without content', () => {
    const p = buildStoryPrompt(
      task(s, {
        purpose: 'story-chapter',
        chapterId: 'c1',
        allowQuestions: false,
        variant: 'simpler',
      }),
    );
    expect(p.user).toContain('# Previous version');
    expect(p.user).toContain('- prose');
    expect(p.user).toContain('Explain it more simply, assume less.');
    const none = buildStoryPrompt(
      task(s, {
        purpose: 'story-chapter',
        chapterId: 'c2',
        allowQuestions: false,
        variant: 'different',
      }),
    );
    expect(none.user).toContain('# Previous version\nExplain it differently');
  });

  it('follow-up: question, outline, chapter digest and the last 6 Q&As of that chapter only', () => {
    const thread = Array.from({ length: 8 }, (_, i) =>
      followUp({ question: `Old question ${i}`, answer: { blocks: [prose(`Old answer ${i}`)] } }),
    );
    const current = followUp({
      id: 'fnew',
      question: 'What does "main" do?\nReally?',
      answer: undefined,
    });
    const other = chapter({
      id: 'c3',
      title: 'Other',
      followUps: [followUp({ question: 'Other chapter question' })],
    });
    const withThread = story({
      chapters: [{ ...ch1, followUps: [...thread, current] }, ch2, other],
    });
    const p = buildStoryPrompt(
      task(withThread, { purpose: 'story-followup', chapterId: 'c1', followUpId: 'fnew' }),
    );
    expect(p.user).toContain(`Question: "How does saving work?"`);
    expect(p.user).toContain('1. Big picture — See the parts');
    expect(p.user).toContain('Goal: See the parts');
    expect(p.user).toContain('Intro');
    expect(p.user).toContain(`"What does 'main' do?⏎Really?"`);
    expect(p.user).not.toContain('Old question 0');
    expect(p.user).not.toContain('Old question 1');
    for (let i = 2; i < 8; i++) expect(p.user).toContain(`Old question ${i}`);
    expect(p.user).not.toContain('Other chapter question');
    expect(p.user).toContain('# Thread (earlier questions about this chapter)\n…');
  });

  it('general stories have no workspace section and say there is no codebase', () => {
    const general = story({ kind: 'general', workspaceId: null });
    const p = buildStoryPrompt(task(general, { purpose: 'story-outline' }));
    expect(p.user).not.toContain('# Workspace');
    expect(p.user).toContain('there is no codebase');
  });
});

describe('quoteBlock', () => {
  it('quotes a 2000-char multi-line text in full with ⏎ separators', () => {
    const text = Array.from({ length: 20 }, () => 'x'.repeat(99)).join('\n');
    expect(text.length).toBe(1999);
    const q = quoteBlock(text, 2000);
    expect(q.length).toBe(2001);
    expect(q.split('⏎')).toHaveLength(20);
    expect(quoteBlock('a"b\u0007', 10)).toBe(`"a'b"`);
    expect(quoteBlock('abcdef', 4)).toBe('"abc…"');
  });
});

describe('learner digest (AC 43)', () => {
  const at = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 1000).toISOString();
  const entry = (
    key: string,
    label: string,
    i: number,
    status: 'confirmed' | 'inferred' = 'confirmed',
  ) => ({
    id: key,
    key,
    label,
    level: 'used' as const,
    status,
    createdAt: at(i),
    updatedAt: at(i),
    evidence: [
      {
        source: 'calibration' as const,
        at: at(i),
        storyTitle: 'Secret story title',
        answer: 'evidence text',
      },
    ],
  });

  it('≤ 150 lines, relevant entries first, no evidence or story titles', () => {
    const many = Array.from({ length: 200 }, (_, i) => entry(`k${i}`, `Concept ${i}`, i));
    const relevant = [
      entry('zod-schemas', 'Zod schemas', 1, 'inferred'),
      entry('asked', 'Asked concept', 2),
      entry('assumed', 'Assumed concept', 3),
    ];
    const s = story({
      question: 'How are zod schemas used here?',
      calibration: {
        skipped: false,
        rounds: [
          {
            id: 'r',
            run: run({ purpose: 'story-calibration' }),
            scope: 'story',
            outcome: 'ask',
            questions: [
              {
                id: 'r1q1',
                concept: { key: 'asked', label: 'Asked concept' },
                text: 'How well do you know it?',
                kind: 'single',
                parentQuestionId: null,
                options: [
                  { id: 'o1', label: 'Used it', level: 'used' },
                  { id: 'o2', label: 'No' },
                ],
              },
            ],
            answers: [
              {
                questionId: 'r1q1',
                optionIds: ['o1'],
                other: 'In "two" projects',
                skipped: false,
                at: 'x',
              },
            ],
          },
        ],
      },
      assumptions: [
        {
          id: 'a1',
          key: 'assumed',
          label: 'Assumed concept',
          level: 'used',
          treatment: 'skipped',
          scope: 'story',
          class: 'backed',
          snapshot: null,
        },
      ],
    });
    const digest = profileDigest([...many, ...relevant], s);
    expect(digest).toHaveLength(150);
    expect(
      digest
        .slice(0, 3)
        .map((d) => d.key)
        .sort(),
    ).toEqual(['asked', 'assumed', 'zod-schemas']);
    expect(digest[3]!.key).toBe('k199');
    const t = task(
      s,
      { purpose: 'story-outline' },
      { knowledge: digest, calibrationQa: calibrationQa(s) },
    );
    const user = buildStoryPrompt(t).user;
    expect(user).toContain('# Learner');
    expect(user).toContain('- zod-schemas | "Zod schemas" | used | inferred');
    expect(user).toContain(
      `Calibration Q&A:\n- "How well do you know it?" → "Used it, Other: In 'two' projects"`,
    );
    expect(user).not.toContain('Secret story title');
    expect(user).not.toContain('evidence text');
  });

  it('every content purpose carries the learner section; calibration has its own task', () => {
    const c = chapter({
      id: 'c9',
      followUps: [followUp({ id: 'f9' })],
      catchUps: [
        {
          id: 'u9',
          concept: { key: 'git', label: 'Git' },
          trigger: 'assumption',
          run: run({ purpose: 'story-catchup' }),
        },
      ],
    });
    const s = story({ chapters: [c] });
    const knowledge = [
      { key: 'git', label: 'Git', level: 'none' as const, status: 'confirmed' as const },
    ];
    for (const target of [
      { purpose: 'story-outline' },
      { purpose: 'story-chapter', chapterId: 'c9', allowQuestions: false },
      { purpose: 'story-followup', chapterId: 'c9', followUpId: 'f9' },
      { purpose: 'story-catchup', chapterId: 'c9', catchUpId: 'u9' },
    ] as const) {
      const user = buildStoryPrompt(task(s, target, { knowledge })).user;
      expect(user).toContain('- git | "Git" | none | confirmed');
    }
    const empty = buildStoryPrompt(task(s, { purpose: 'story-outline' })).user;
    expect(empty).toContain('(empty: nothing is known about the learner yet)');
    const rounds = [
      {
        id: 'r1',
        run: run({ purpose: 'story-calibration' }),
        scope: 'story' as const,
        questions: [],
      },
    ];
    const cal = buildStoryPrompt(
      task(story({ phase: 'calibrating', calibration: { rounds, skipped: false } }), {
        purpose: 'story-calibration',
        roundId: 'r1',
      }),
    ).user;
    expect(cal).toContain('# Task: calibration (answer type: calibration)');
    expect(cal).toContain('Warm-up round 1 of up to 3');
    expect(cal).toContain('drill into the prerequisites');
    expect(cal).toContain('Never ask about concepts answered "Know it well"');
    expect(cal).toContain('Reply with ONLY the JSON object of type calibration.');
  });
});
