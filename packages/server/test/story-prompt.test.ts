import { describe, expect, it } from 'vitest';
import { HARD_RULES } from '../src/agents/prompt';
import { STORY_SYSTEM_PROMPT, buildStoryPrompt, quoteBlock } from '../src/agents/story-prompt';
import { chapter, followUp, prose, story, task } from './story-fixtures';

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
