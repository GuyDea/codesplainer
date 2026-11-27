/**
 * Offline story answers for the Demo provider (no AI). Deterministic, derived from the StoryTask
 * and the real file tree, written in the raw shape of the story output schemas so they go through
 * normalisation, verification and validation like real answers.
 *
 * - outline: 5 chapters, always one assumption ("Git", abbreviated)
 * - chapter 1: prose + overview diagram + html bar chart (inline SVG, --cs-* colours)
 * - chapter 2: prose + code excerpt of the entry file + illustrative snippet + playground
 *   (Previous/Next through the top-level modules, aria-live caption); suggests a quiz
 * - chapters 3-5: prose + key points
 * - follow-ups: prose quoting the question (+ a small diagram when the chapter has one)
 * - catch-ups: "X in a nutshell" prose + a 3-box diagram
 * Every step calls scan.step() (activity + CODESPLAINER_MOCK_DELAY_MS) and honours abort.
 */
import { basename, relative } from 'node:path';
import {
  DETAIL_LEVEL_INFO,
  conceptKey,
  toPosixPath,
  type Chapter,
  type GraphSpec,
} from '@codesplainer/shared';
import type { StoryTask } from '../../stories/task';
import { AgentError, type AgentRunResult, type StoryRunRequest } from '../types';
import { overviewDiagram, words, type RawSpec, type Scan } from './mock';
import { isSource, readText, walkFiles } from './mock-scan';

// ---- raw output helpers ------------------------------------------------------------------------

const EMPTY_DIAGRAM: RawSpec = {
  title: '',
  summary: '',
  kind: 'architecture',
  direction: 'LR',
  nodes: [],
  edges: [],
  groups: [],
};
const EMPTY_REF = { folder: null, path: '', startLine: null, endLine: null, symbol: null };

type RawBlock = Record<string, unknown>;

/** A block with every strict-schema field present. */
function block(patch: RawBlock): RawBlock {
  return {
    type: 'prose',
    markdown: '',
    diagram: EMPTY_DIAGRAM,
    ref: EMPTY_REF,
    highlight: [],
    language: '',
    code: '',
    caption: '',
    title: '',
    html: '',
    instructions: '',
    height: null,
    ...patch,
  };
}

const prose = (markdown: string) => block({ type: 'prose', markdown });
const concept = (label: string) => ({ key: conceptKey(label), label });
const GIT = { key: 'version-control', label: 'Git', level: 'used', treatment: 'abbreviated' };

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** JSON for an inline <script> (no "</script>" or URLs can appear through labels). */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

function primaryLanguage(task: StoryTask): string {
  return task.overview?.languages[0]?.language ?? 'the code';
}

const SNIPPETS: Record<string, { language: string; code: string }> = {
  TypeScript: {
    language: 'typescript',
    code: "// math.ts\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n\n// app.ts\nimport { add } from './math';\nconsole.log(add(2, 3));",
  },
  JavaScript: {
    language: 'javascript',
    code: "// math.js\nexport function add(a, b) {\n  return a + b;\n}\n\n// app.js\nimport { add } from './math.js';\nconsole.log(add(2, 3));",
  },
  Python: {
    language: 'python',
    code: '# math_utils.py\ndef add(a, b):\n    return a + b\n\n# app.py\nfrom math_utils import add\nprint(add(2, 3))',
  },
  Go: {
    language: 'go',
    code: 'package main\n\nimport "example.com/demo/mathx"\n\nfunc main() {\n\tprintln(mathx.Add(2, 3))\n}',
  },
};

function snippetFor(language: string) {
  return (
    SNIPPETS[language] ?? {
      language: 'text',
      code: 'module math:\n  add(a, b) = a + b\n\nmodule app:\n  use math.add\n  print(add(2, 3))',
    }
  );
}

// ---- workspace facts ---------------------------------------------------------------------------

interface Module {
  label: string;
  files: number;
}

function modulesOf(spec: RawSpec): Module[] {
  return spec.nodes.slice(0, 8).map((n) => ({
    label: n.label,
    files: Number.parseInt(/(\d+)/.exec(n.detail)?.[1] ?? '1', 10) || 1,
  }));
}

/** The first index|main|app|server source file (else the first source file). */
async function entryFile(scan: Scan) {
  const folder = scan.folders[0];
  if (!folder) return undefined;
  await scan.step(`Looking for the entry point of ${folder.alias}`, folder.path);
  const files = await walkFiles(folder.path, { limit: 400, filter: isSource, maxDirs: 200 });
  const pick =
    files.find((f) => /^(index|main|app|server)\.[a-z]+$/i.test(basename(f))) ?? files[0];
  if (!pick) return undefined;
  await scan.step(`Reading ${basename(pick)}`, pick);
  const text = await readText(pick);
  const lines = Math.max(1, text.replace(/\n$/, '').split('\n').length);
  return { folder, rel: toPosixPath(relative(folder.path, pick)), lines };
}

// ---- html ----------------------------------------------------------------------------------------

/** Inline SVG bar chart of files per module (< 6 KB). */
function barChart(modules: Module[]): string {
  const max = Math.max(1, ...modules.map((m) => m.files));
  const rowH = 28;
  const height = modules.length * rowH + 16;
  const rows = modules
    .map((m, i) => {
      const w = Math.max(4, Math.round((m.files / max) * 300));
      const y = 8 + i * rowH;
      return `<text x="0" y="${y + 17}" class="l">${escapeHtml(words(m.label, 3))}</text><rect x="130" y="${y + 4}" width="${w}" height="18" rx="4"/><text x="${136 + w}" y="${y + 17}" class="v">${m.files}</text>`;
    })
    .join('');
  return [
    '<style>',
    'body{padding:12px;font:13px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    'h3{margin:0 0 8px;font-size:13px;color:var(--cs-muted);font-weight:500}',
    'rect{fill:var(--cs-accent)}.l{fill:var(--cs-fg)}.v{fill:var(--cs-muted)}',
    '</style>',
    '<h3>Files per top-level part</h3>',
    `<svg role="img" aria-label="Bar chart of files per module" viewBox="0 0 480 ${height}" width="100%">${rows}</svg>`,
  ].join('');
}

/** Previous/Next through the modules with an aria-live caption (< 4 KB, no eval, no URLs). */
function stepper(modules: Module[]): string {
  const names = modules.map((m) => words(m.label, 3));
  return [
    '<style>',
    'body{padding:12px;font:14px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    '.row{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}',
    '.box{padding:6px 10px;border:1px solid var(--cs-border);border-radius:var(--cs-radius);background:var(--cs-surface)}',
    '.box.on{background:var(--cs-accent);color:var(--cs-accent-fg);border-color:var(--cs-accent)}',
    'button{font:inherit;padding:4px 12px;border-radius:var(--cs-radius);border:1px solid var(--cs-border);background:var(--cs-surface-2);color:var(--cs-fg)}',
    'button:focus-visible{outline:2px solid var(--cs-accent);outline-offset:2px}',
    '</style>',
    '<div class="row" id="boxes"></div>',
    '<p id="caption" aria-live="polite"></p>',
    '<button type="button" id="prev">Previous</button> <button type="button" id="next">Next</button>',
    '<script>',
    `var names=${scriptJson(names)};var i=0;`,
    'var boxes=document.getElementById("boxes");var cap=document.getElementById("caption");',
    'names.forEach(function(n){var d=document.createElement("span");d.className="box";d.textContent=n;boxes.appendChild(d);});',
    'function show(){var all=boxes.children;for(var k=0;k<all.length;k++){all[k].className=k===i?"box on":"box";}',
    'cap.textContent="Step "+(i+1)+" of "+names.length+": "+names[i];}',
    'document.getElementById("prev").onclick=function(){i=(i+names.length-1)%names.length;show();};',
    'document.getElementById("next").onclick=function(){i=(i+1)%names.length;show();};',
    'show();',
    '</script>',
  ].join('');
}

// ---- answers ---------------------------------------------------------------------------------------

const CHAPTERS = [
  {
    title: 'The big picture',
    goal: 'See the main parts of the project and how big each one is',
    why: 'Every later chapter zooms into one of these parts',
    explains: ['Project structure'],
  },
  {
    title: 'Entry points',
    goal: 'Find where the program starts and what it loads first',
    why: 'Following the entry point is the fastest way into unfamiliar code',
    explains: ['Entry points', 'Modules and imports'],
  },
  {
    title: 'A key module',
    goal: 'Understand the most connected part and its responsibilities',
    why: 'Most changes touch this part',
    explains: ['Responsibilities'],
  },
  {
    title: 'How the parts talk',
    goal: 'See how the parts call and depend on each other',
    why: 'Dependencies explain why a change ripples through the code',
    explains: ['Dependencies'],
  },
  {
    title: 'Try it yourself',
    goal: 'Plan a small change and predict which parts it touches',
    why: 'Applying the picture is what makes it stick',
    explains: ['Change impact'],
  },
];

async function outline(task: StoryTask, scan: Scan) {
  await scan.step('Planning the chapters');
  const language = primaryLanguage(task);
  const subject = task.workspace?.name ?? 'the project';
  return {
    title: words(`How ${subject} works`, 6),
    summary: `A short tour of ${subject}, written in ${language}: its parts, where it starts and how the parts work together.`,
    prerequisites: [GIT],
    chapters: CHAPTERS.map((c, i) => ({
      title: c.title,
      goal: c.goal,
      why: c.why,
      assumes: i === 0 ? [GIT] : [],
      explains: c.explains.map(concept),
    })),
    inferences: [],
  };
}

function variantIntro(task: StoryTask): string {
  const t = task.target;
  if (t.purpose !== 'story-chapter' || !t.variant) return '';
  return t.variant === 'simpler'
    ? 'In simple terms, without assuming much. '
    : 'Here is the same idea from another angle. ';
}

async function chapterAnswer(task: StoryTask, scan: Scan, chapter: Chapter, index: number) {
  const language = primaryLanguage(task);
  const intro = variantIntro(task);
  const name = task.workspace?.name ?? 'the project';
  const simpler = task.target.purpose === 'story-chapter' && task.target.variant === 'simpler';
  const base = {
    status: 'content',
    summary: `${chapter.title}: ${chapter.goal}.`,
    keyPoints: [] as string[],
    blocks: [] as RawBlock[],
    assumes: index === 0 ? [GIT] : [],
    explains: (CHAPTERS[index]?.explains ?? [chapter.title]).map(concept),
    suggestQuiz: false,
    questions: [],
    inferences: [],
  };
  const max = Math.min(DETAIL_LEVEL_INFO[task.detail].max, 8);
  if (index === 0) {
    const spec = await overviewDiagram(scan, max, name);
    const modules = modulesOf(spec);
    await scan.step('Drawing the bar chart');
    base.blocks = [
      prose(
        `${intro}**${name}** is written mostly in ${language}. The diagram shows its top-level parts; the chart compares how many files each one has.\n\nBig parts are not always important ones, but they are a good place to start reading.`,
      ),
      block({ type: 'diagram', diagram: spec }),
      ...(simpler
        ? []
        : [
            block({
              type: 'html',
              title: 'Files per part',
              html: barChart(modules),
              height: Math.min(900, 60 + modules.length * 28),
            }),
          ]),
    ];
    base.keyPoints = [
      'The project is split into a few top-level parts',
      'Start reading at the biggest, most connected part',
    ];
    return base;
  }
  if (index === 1) {
    const spec = await overviewDiagram(scan, max, name);
    const modules = modulesOf(spec);
    const entry = await entryFile(scan);
    const snippet = snippetFor(language);
    base.blocks = [
      prose(
        `${intro}Programs start somewhere: an \`index\`, \`main\` or \`app\` file that loads everything else through **imports**. Below is the start of the entry point, then a tiny illustrative example of how one file uses another.`,
      ),
      ...(entry
        ? [
            block({
              type: 'code',
              ref: {
                folder: entry.folder.alias,
                path: entry.rel,
                startLine: 1,
                endLine: Math.min(20, entry.lines),
                symbol: null,
              },
              highlight: [1],
              caption: `The first lines of ${basename(entry.rel)}`,
            }),
          ]
        : []),
      block({
        type: 'snippet',
        language: snippet.language,
        code: snippet.code,
        caption: 'Illustrative: one file imports a function from another',
      }),
      ...(simpler
        ? []
        : [
            block({
              type: 'playground',
              title: 'Step through the parts',
              html: stepper(modules.length ? modules : [{ label: name, files: 1 }]),
              instructions: 'Press Next and Previous to walk through the top-level parts in order.',
              height: 200,
            }),
          ]),
    ];
    base.keyPoints = [
      'The entry file loads the rest through imports',
      'Imports form the dependency graph',
    ];
    base.suggestQuiz = true;
    return base;
  }
  await scan.step(`Writing "${chapter.title}"`);
  base.blocks = [
    prose(
      `${intro}${chapter.goal}.\n\n${chapter.why}. In ${name}, look for the files the earlier chapters pointed at and follow their imports one level deeper.`,
    ),
  ];
  base.keyPoints = [chapter.goal, chapter.why];
  return base;
}

function miniDiagram(title: string, labels: string[]): RawSpec {
  const nodes = labels.slice(0, 3).map((label, i) => ({
    id: `n${i + 1}`,
    label: words(label, 3),
    kind: 'step' as const,
    detail: '',
    group: null,
    expandable: false,
    highlight: i === 1,
    refs: [],
  }));
  return {
    title: words(title, 6),
    summary: '',
    kind: 'flow',
    direction: 'LR',
    nodes,
    edges: nodes.slice(1).map((n, i) => ({
      from: nodes[i]!.id,
      to: n.id,
      label: 'then',
      kind: 'flow' as const,
      step: i + 1,
      refs: [],
    })),
    groups: [],
  };
}

function firstDiagram(chapter: Chapter): GraphSpec | undefined {
  const b = chapter.content?.blocks.find((x) => x.type === 'diagram');
  return b?.type === 'diagram' ? b.spec : undefined;
}

async function followUpAnswer(scan: Scan, chapter: Chapter, question: string) {
  await scan.step('Answering the question');
  const quoted = words(question, 8);
  const spec = firstDiagram(chapter);
  return {
    blocks: [
      prose(
        `You asked: “${quoted}”. In the context of **${chapter.title}**: ${chapter.goal.toLowerCase()}. ${chapter.why}.`,
      ),
      ...(spec
        ? [
            block({
              type: 'diagram',
              diagram: miniDiagram(
                'The parts involved',
                spec.nodes.map((n) => n.label),
              ),
            }),
          ]
        : []),
    ],
    assumes: [],
    explains: [],
  };
}

async function catchUpAnswer(scan: Scan, label: string) {
  await scan.step(`Explaining ${label}`);
  return {
    blocks: [
      prose(
        `**${label} in a nutshell.** It is the idea this chapter builds on: once it clicks, the rest follows.`,
      ),
      block({
        type: 'diagram',
        diagram: miniDiagram(`${label} in a nutshell`, ['Before', label, 'After']),
      }),
    ],
    assumes: [],
    explains: [concept(label)],
  };
}

export async function runMockStory(
  req: StoryRunRequest,
  scan: Scan,
  started: number,
): Promise<AgentRunResult> {
  const task = req.storyTask;
  if (task.kind !== 'code')
    throw new AgentError('unknown', 'The demo provider has no general stories yet.');
  const { target, story } = task;
  let output: unknown;
  switch (target.purpose) {
    case 'story-outline':
      output = await outline(task, scan);
      break;
    case 'story-chapter': {
      const index = story.chapters.findIndex((c) => c.id === target.chapterId);
      const chapter = story.chapters[index];
      if (!chapter) throw new AgentError('unknown', 'Chapter not found.');
      output = await chapterAnswer(task, scan, chapter, index);
      break;
    }
    case 'story-followup': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      const fu = chapter?.followUps.find((f) => f.id === target.followUpId);
      if (!chapter || !fu) throw new AgentError('unknown', 'Question not found.');
      output = await followUpAnswer(scan, chapter, fu.question);
      break;
    }
    case 'story-catchup': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      const cu = chapter?.catchUps.find((c) => c.id === target.catchUpId);
      if (!cu) throw new AgentError('unknown', 'Catch-up not found.');
      output = await catchUpAnswer(scan, cu.concept.label);
      break;
    }
  }
  scan.check();
  return {
    output,
    rawText: JSON.stringify(output),
    usage: { durationMs: Date.now() - started },
    warnings: [],
  };
}
