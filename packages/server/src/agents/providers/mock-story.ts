/**
 * Offline story answers for the Demo provider (no AI). Deterministic, derived from the StoryTask
 * and the real file tree, written in the raw shape of the story output schemas so they go through
 * normalisation, verification and validation like real answers.
 *
 * - calibration round 1: "How well do you know <language>?" (the four levels) + "Which of these
 *   have you used?" (tools from the manifests, or three generic options when fewer than 2 are
 *   found, + "None of these"); round 2 only after none/idea: one drill-down about modules and
 *   imports (parentQuestionId = question 1); otherwise ready. "Other" texts → inferences.
 * - outline: 5 chapters, always one assumption ("Git", abbreviated); a "<language> in a
 *   nutshell" first chapter when the learner knows the language at none/idea, else the language
 *   is a story-level assumption (skipped)
 * - chapter 1: prose + overview diagram + html bar chart (inline SVG, --cs-* colours)
 * - chapter 2: prose + code excerpt of the entry file + illustrative snippet + playground
 *   (Previous/Next through the top-level modules, aria-live caption); suggests a quiz
 * - chapter 3: one mid-story question about modules and imports when the profile doesn't know the
 *   concept and questions are allowed; else prose + key points (as chapters 4-5)
 * - nutshell / prerequisite chapters: prose + a small diagram
 * - follow-ups: prose quoting the question (+ a small diagram when the chapter has one)
 * - catch-ups: "X in a nutshell" prose + a 3-box diagram; quiz-triggered ones name the misconception
 * - quizzes (rotating per chapter): 1 = choice (the most connected part; distractors whose
 *   whyWrong describes only the distractor) + order (how a program runs) + interactive-html slider
 *   (check equals the number of top-level parts; codesplainer.submit on input); 2 = multi + match +
 *   diagram-click (the overview diagram without highlights and summary; the most depended-on box);
 *   3 = free text (rubric "mentions import or dependency") + true/false; "Try another" = one
 *   choice question on the focus. Together they cover all seven kinds.
 * - grading: correct when the answer mentions "import" or "depend", partial from 20 characters,
 *   else incorrect with the misconception "Confuses files with modules"; feedback never names the
 *   keyword. Any wrong option in quiz 1 question 1 is the deterministic wrong-answer path.
 * Every step calls scan.step() (activity + CODESPLAINER_MOCK_DELAY_MS) and honours abort.
 */
import { basename, join, relative } from 'node:path';
import {
  DETAIL_LEVEL_INFO,
  LEVELS,
  LEVEL_LABELS,
  conceptKey,
  namesAny,
  toPosixPath,
  type ChapterView as Chapter,
  type GraphSpec,
  type Level,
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

// ---- calibration ---------------------------------------------------------------------------------

const MODULES = { key: 'modules-and-imports', label: 'Modules and imports' };

const levelOptions = () =>
  LEVELS.map((level, i) => ({
    id: `o${i + 1}`,
    label: LEVEL_LABELS[level],
    level,
    conceptKey: null,
    conceptLabel: null,
  }));

function question(patch: Record<string, unknown>) {
  return { kind: 'single', options: levelOptions(), parentQuestionId: null, why: '', ...patch };
}

const KNOWN_TOOLS: Record<string, string> = {
  react: 'React',
  vue: 'Vue',
  svelte: 'Svelte',
  fastify: 'Fastify',
  express: 'Express',
  koa: 'Koa',
  vite: 'Vite',
  webpack: 'webpack',
  zod: 'zod',
  vitest: 'Vitest',
  jest: 'Jest',
  electron: 'Electron',
  tailwindcss: 'Tailwind CSS',
};

const GENERIC_TOOLS = [
  { key: 'package-managers', label: 'A package manager (npm, pip…)' },
  { key: 'test-runners', label: 'A test runner' },
  { key: 'build-tools', label: 'A bundler or build tool' },
];

/** Tools named in the first folder's manifests (package.json dependencies, go.mod, …). */
async function manifestTools(scan: Scan): Promise<{ key: string; label: string }[]> {
  const folder = scan.folders[0];
  if (!folder) return [];
  await scan.step('Reading the manifests', folder.path);
  const tools: { key: string; label: string }[] = [];
  try {
    const pkg = JSON.parse((await readText(join(folder.path, 'package.json'))) || '{}') as Record<
      string,
      unknown
    >;
    const deps = { ...(pkg.dependencies as object), ...(pkg.devDependencies as object) };
    for (const name of Object.keys(deps).sort()) {
      const label = KNOWN_TOOLS[name];
      if (label) tools.push({ key: conceptKey(label), label });
    }
  } catch {
    // Not JSON: no tools from package.json.
  }
  const has = async (name: string) => (await readText(join(folder.path, name))) !== '';
  if (await has('go.mod')) tools.push({ key: 'go-modules', label: 'Go modules' });
  if (await has('Cargo.toml')) tools.push({ key: 'cargo', label: 'Cargo' });
  if ((await has('pyproject.toml')) || (await has('requirements.txt')))
    tools.push({ key: 'pip', label: 'pip' });
  return tools.slice(0, 5);
}

/** The level the learner gave for a concept: calibration answers first, then the profile. */
function knownLevel(task: StoryTask, key: string): Level | undefined {
  for (const round of task.story.calibration.rounds) {
    const q = round.questions.find((x) => x.concept.key === key);
    const a = q && round.answers?.find((x) => x.questionId === q.id);
    const level = a && q.options.find((o) => a.optionIds.includes(o.id))?.level;
    if (level) return level;
  }
  return task.knowledge.find((k) => k.key === key)?.level;
}

const otherInferences = (task: StoryTask) =>
  task.otherAnswers.map((o) => ({
    key: o.concept.key,
    label: o.concept.label,
    level: 'idea',
    otherOf: o.questionId,
  }));

async function calibrationAnswer(task: StoryTask, scan: Scan) {
  const t = task.target;
  const rounds = task.story.calibration.rounds;
  const index = t.purpose === 'story-calibration' ? rounds.findIndex((r) => r.id === t.roundId) : 0;
  const language = primaryLanguage(task);
  const inferences = otherInferences(task);
  await scan.step('Thinking about what you already know');
  if (index <= 0) {
    const found = await manifestTools(scan);
    const tools = found.length >= 2 ? found : GENERIC_TOOLS;
    return {
      status: 'ask',
      questions: [
        question({
          id: 'q1',
          concept: { key: conceptKey(language), label: words(language, 6) },
          text: `How well do you know ${language}?`,
          why: `So I know how much ${language} to explain`,
        }),
        question({
          id: 'q2',
          concept: { key: 'project-tools', label: 'Project tools' },
          kind: 'multi',
          text: 'Which of these have you used?',
          why: 'So I can skip the tools you already know',
          options: [
            ...tools.map((tool, i) => ({
              id: `t${i + 1}`,
              label: tool.label,
              level: 'used',
              conceptKey: tool.key,
              conceptLabel: tool.label,
            })),
            {
              id: 'none',
              label: 'None of these',
              level: null,
              conceptKey: null,
              conceptLabel: null,
            },
          ],
        }),
      ],
      inferences,
    };
  }
  const first = rounds[0]?.questions[0];
  const level = first ? knownLevel(task, first.concept.key) : undefined;
  if (index === 1 && first && (level === 'none' || level === 'idea'))
    return {
      status: 'ask',
      questions: [
        question({
          id: 'q1',
          concept: MODULES,
          text: 'Have you worked with modules and imports?',
          parentQuestionId: first.id,
          why: 'Every file in the project uses them',
        }),
      ],
      inferences,
    };
  return { status: 'ready', questions: [], inferences };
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
  const known = task.overview?.languages[0] !== undefined;
  const level = known ? knownLevel(task, conceptKey(language)) : undefined;
  const gap = level === 'none' || level === 'idea';
  const nutshell = gap
    ? [
        {
          title: `${words(language, 5)} in a nutshell`,
          goal: `Learn the ${language} basics the rest of this story relies on`,
          why: `The later chapters read ${language} code`,
          assumes: [],
          explains: [{ key: conceptKey(language), label: words(language, 6) }],
        },
      ]
    : [];
  const languageAssumption =
    known && !gap
      ? [
          {
            key: conceptKey(language),
            label: words(language, 6),
            level: 'used',
            treatment: 'skipped',
          },
        ]
      : [];
  return {
    title: words(`How ${subject} works`, 6),
    summary: `A short tour of ${subject}, written in ${language}: its parts, where it starts and how the parts work together.`,
    prerequisites: [GIT, ...languageAssumption],
    chapters: [
      ...nutshell,
      ...CHAPTERS.map((c, i) => ({
        title: c.title,
        goal: c.goal,
        why: c.why,
        assumes: i === 0 ? [GIT] : [],
        explains: c.explains.map(concept),
      })),
    ],
    inferences: otherInferences(task),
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
    questions: [] as unknown[],
    inferences: otherInferences(task),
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
  const allowQuestions = task.target.purpose === 'story-chapter' && task.target.allowQuestions;
  if (index === 2 && allowQuestions && !task.knowledge.some((k) => k.key === MODULES.key)) {
    await scan.step('Checking what you know about imports');
    return {
      ...base,
      status: 'questions',
      blocks: [],
      keyPoints: [],
      questions: [
        question({
          id: 'q1',
          concept: MODULES,
          text: 'Have you worked with modules and imports?',
          why: 'This chapter follows imports between files',
        }),
      ],
    };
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

/** A nutshell / prerequisite chapter: prose + a small diagram. */
async function nutshellAnswer(task: StoryTask, scan: Scan, chapter: Chapter) {
  const label = chapter.explains[0]?.label ?? chapter.title.replace(/ in a nutshell$/i, '');
  await scan.step(`Explaining ${label}`);
  return {
    status: 'content',
    summary: `${label} in a nutshell.`,
    keyPoints: [`${label} is what the next chapters build on`],
    blocks: [
      prose(
        `${variantIntro(task)}**${label} in a nutshell.** Before going further, here is just enough ${label} to follow the rest of the story: what it is, what it is for and the one idea to keep in mind.`,
      ),
      block({
        type: 'diagram',
        diagram: miniDiagram(`${label} in a nutshell`, [
          'What it is',
          label,
          'How the story uses it',
        ]),
      }),
    ],
    assumes: [],
    explains: chapter.explains.length ? chapter.explains : [concept(label)],
    suggestQuiz: false,
    questions: [],
    inferences: otherInferences(task),
  };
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

async function catchUpAnswer(scan: Scan, label: string, task?: StoryTask) {
  await scan.step(`Explaining ${label}`);
  const quiz = task?.quizCatchUp;
  if (quiz)
    return {
      blocks: [
        prose(
          `**${label}, from another angle.** A common mix-up here: ${quiz.misconception ? `“${quiz.misconception}”` : 'reading the answer off the names alone'}. A file is just where code lives; a module is the unit other code imports. Follow the imports, not the folders, and the question becomes much easier.`,
        ),
        block({
          type: 'diagram',
          diagram: miniDiagram(`${label} again`, [
            'A file',
            'exports code',
            'another file imports it',
          ]),
        }),
      ],
      assumes: [],
      explains: [concept(label)],
    };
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

// ---- quizzes and grading ---------------------------------------------------------------------

type RawQuestion = Record<string, unknown>;

/** A quiz question with every strict-schema field present. */
function quizQuestion(patch: RawQuestion): RawQuestion {
  return {
    kind: 'choice',
    concept: { key: '', label: '' },
    whyHard: '',
    prompt: '',
    illustration: block({ type: 'prose' }),
    options: [],
    items: [],
    left: [],
    right: [],
    diagram: EMPTY_DIAGRAM,
    correctNodeId: '',
    rubric: '',
    sample: '',
    html: '',
    title: '',
    instructions: '',
    height: null,
    check: { type: 'equals', value: '', min: null, max: null },
    explanation: '',
    ...patch,
  };
}

const option = (label: string, correct: boolean, whyWrong = '') => ({
  id: conceptKey(label),
  label,
  correct,
  whyWrong,
});

/** Connections (in + out) and incoming edges per node of a raw spec. */
function degrees(spec: RawSpec) {
  const all = new Map(spec.nodes.map((n) => [n.id, 0]));
  const incoming = new Map(spec.nodes.map((n) => [n.id, 0]));
  for (const e of spec.edges) {
    all.set(e.from, (all.get(e.from) ?? 0) + 1);
    all.set(e.to, (all.get(e.to) ?? 0) + 1);
    incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  }
  const best = (m: Map<string, number>) =>
    [...spec.nodes].sort(
      (a, b) => (m.get(b.id) ?? 0) - (m.get(a.id) ?? 0) || a.label.localeCompare(b.label),
    )[0];
  return { mostConnected: best(all), mostDependedOn: best(incoming), all };
}

const GENERIC_PARTS = ['The test folder', 'The build output', 'The docs folder'];

/** Quiz 1 question 1: the most connected part (the deterministic wrong-answer path). */
function connectionsQuestion(spec: RawSpec, name: string): RawQuestion {
  const { mostConnected, all } = degrees(spec);
  const correct = mostConnected?.label ?? name;
  const others = spec.nodes
    .filter((n) => n.label !== correct && !namesAny(n.label, [correct]))
    .map((n) => n.label);
  const distractors = [...others, ...GENERIC_PARTS.filter((g) => !namesAny(g, [correct]))].slice(
    0,
    3,
  );
  return quizQuestion({
    kind: 'choice',
    concept: { key: 'module-connections', label: 'Module connections' },
    whyHard: 'The biggest part is not always the most connected one.',
    prompt: `Which part of **${name}** is connected to the most other parts?`,
    options: [
      option(correct, true),
      ...distractors.map((d) => option(d, false, `${d} has few connections to other parts.`)),
    ],
    explanation: `${correct} has ${mostConnected ? (all.get(mostConnected.id) ?? 0) : 0} import connections, more than any other part, so changes there ripple furthest.`,
  });
}

/** A slider widget (no answer inside; it only reports its value). */
function sliderWidget(max: number): string {
  return [
    '<style>',
    'body{padding:12px;font:14px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    'label{display:block;margin-bottom:8px}',
    'input{width:100%;accent-color:var(--cs-accent)}',
    'output{display:inline-block;margin-top:8px;font:600 18px var(--cs-mono)}',
    'input:focus-visible{outline:2px solid var(--cs-accent);outline-offset:2px}',
    '</style>',
    `<label for="s">Number of top-level parts</label><input id="s" type="range" min="0" max="${max}" step="1" value="0">`,
    '<output id="v" for="s" aria-live="polite">0</output>',
    '<script>',
    'var s=document.getElementById("s");var v=document.getElementById("v");',
    'function report(){v.textContent=s.value;codesplainer.submit(Number(s.value));}',
    's.addEventListener("input",report);',
    '</script>',
  ].join('');
}

function quizOne(spec: RawSpec, name: string): RawQuestion[] {
  const parts = spec.nodes.length;
  return [
    connectionsQuestion(spec, name),
    quizQuestion({
      kind: 'order',
      concept: { key: 'program-flow', label: 'Program flow' },
      whyHard: 'Imports run before the code that uses them, which feels backwards.',
      prompt: 'Put these steps of starting the program in order.',
      items: [
        'The entry file is loaded',
        'Its imports are loaded first',
        'The imported modules run their top-level code',
        'The entry file runs its own code',
      ].map((label, i) => ({ id: `s${i + 1}`, label })),
      explanation:
        'Loading the entry file triggers its imports; they finish loading before the entry file continues.',
    }),
    quizQuestion({
      kind: 'interactive-html',
      concept: { key: 'project-structure', label: 'Project structure' },
      whyHard: 'Folders inside folders make it easy to count too many parts.',
      prompt: `Set the slider to the number of top-level parts of **${name}** in the first chapter's diagram, then press Check answer.`,
      title: 'Count the parts',
      html: sliderWidget(Math.max(10, parts + 4)),
      instructions: 'Drag the slider (or use the arrow keys).',
      height: 140,
      check: { type: 'equals', value: JSON.stringify(parts), min: null, max: null },
      explanation: `The overview diagram shows ${parts} top-level parts.`,
    }),
  ];
}

function quizTwo(spec: RawSpec): RawQuestion[] {
  const { mostDependedOn } = degrees(spec);
  const questions: RawQuestion[] = [
    quizQuestion({
      kind: 'multi',
      concept: { key: 'source-files', label: 'Source files' },
      whyHard: 'Config files sit next to code but are not code.',
      prompt: 'Which of these are source code files?',
      options: [
        option('index.ts', true),
        option('main.py', true),
        option('README.md', false),
        option('.gitignore', false),
      ],
      explanation:
        'index.ts and main.py contain code; README.md and .gitignore are documentation and configuration.',
    }),
    quizQuestion({
      kind: 'match',
      concept: { key: 'file-roles', label: 'File roles' },
      whyHard: 'Every project has these files, so nobody explains them.',
      prompt: 'Match each file to its job.',
      left: [
        { id: 'readme', label: 'README.md' },
        { id: 'pkg', label: 'package.json' },
        { id: 'ignore', label: '.gitignore' },
      ],
      right: [
        { id: 'docs', label: 'explains the project', matchesLeftId: 'readme' },
        { id: 'deps', label: 'lists dependencies and scripts', matchesLeftId: 'pkg' },
        { id: 'skip', label: 'tells git which files to skip', matchesLeftId: 'ignore' },
      ],
      explanation:
        'README.md explains, package.json lists dependencies and scripts, .gitignore keeps files out of git.',
    }),
  ];
  if (spec.nodes.length >= 2 && mostDependedOn)
    questions.push(
      quizQuestion({
        kind: 'diagram-click',
        concept: { key: 'dependencies', label: 'Dependencies' },
        whyHard: 'Arrows point from the part that uses to the part that is used.',
        prompt: 'Click the part that most other parts depend on.',
        diagram: {
          ...spec,
          summary: '',
          nodes: spec.nodes.map((n) => ({ ...n, highlight: false })),
        },
        correctNodeId: mostDependedOn.id,
        explanation: `${mostDependedOn.label} has the most incoming import arrows.`,
      }),
    );
  return questions;
}

function quizThree(): RawQuestion[] {
  return [
    quizQuestion({
      kind: 'free-text',
      concept: MODULES,
      whyHard: 'Files and modules are easy to confuse.',
      prompt: 'In your own words: how does one file use code from another file?',
      rubric: 'mentions import or dependency',
      sample:
        'It imports the other file, which becomes its dependency, and then calls what that file exports.',
      explanation: 'Files use each other through imports; the imported file becomes a dependency.',
    }),
    quizQuestion({
      kind: 'truefalse',
      concept: { key: 'entry-points', label: 'Entry points' },
      whyHard: 'Most tutorials only ever show one.',
      prompt: 'A project can only have one entry point.',
      options: [
        option('True', false, 'Tests, scripts and tools often start from their own entry files.'),
        option('False', true),
      ],
      explanation: 'Apps, tests, build scripts and CLIs can each have their own entry point.',
    }),
  ];
}

function anotherQuestion(focus: { key: string; label: string }): RawQuestion {
  return quizQuestion({
    kind: 'choice',
    concept: focus,
    whyHard: 'It is easy to recognise the name without knowing how it works.',
    prompt: `Quick check: what is the best way to really understand this part of the chapter?`,
    options: [
      option('Trace it through the code with the diagram', true),
      option('Memorise the names', false, 'Names alone do not show how the parts work together.'),
      option('Skip it for now', false, 'The next chapters build on it.'),
    ],
    explanation:
      'Following the real code (and the diagram) shows how the idea works in this project.',
  });
}

async function quizAnswer(task: StoryTask, scan: Scan) {
  const t = task.target;
  if (t.purpose !== 'story-quiz') throw new AgentError('unknown', 'Not a quiz task.');
  await scan.step('Picking the hardest concepts');
  if (t.focus && t.count === 1) return { questions: [anotherQuestion(t.focus)] };
  const chapter = task.story.chapters.find((c) => c.id === t.chapterId);
  const own = chapter?.quizzes.filter((q) => q.origin === 'chapter') ?? [];
  const index = Math.max(
    0,
    own.findIndex((q) => q.id === t.quizId),
  );
  const name = task.workspace?.name ?? 'the project';
  const spec = await overviewDiagram(scan, Math.min(DETAIL_LEVEL_INFO[task.detail].max, 8), name);
  await scan.step('Writing the questions');
  const questions = [quizOne(spec, name), quizTwo(spec), quizThree()][index % 3] as RawQuestion[];
  return { questions: questions.slice(0, t.count) };
}

async function gradeAnswer(task: StoryTask, scan: Scan) {
  await scan.step('Reading your answer');
  const answer = task.grading?.answer ?? '';
  const hit = /import|depend/i.test(answer);
  const verdict = hit ? 'correct' : answer.trim().length >= 20 ? 'partial' : 'incorrect';
  return {
    verdict,
    score: verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0,
    feedback:
      verdict === 'correct'
        ? 'That is it: you described how one file gets at the code of another.'
        : verdict === 'partial'
          ? 'Partly there. Think about how one file uses another.'
          : 'Not yet. Think about how one file uses another.',
    misconception: verdict === 'incorrect' ? 'Confuses files with modules' : '',
    blocks: [],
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
    case 'story-calibration':
      output = await calibrationAnswer(task, scan);
      break;
    case 'story-outline':
      output = await outline(task, scan);
      break;
    case 'story-chapter': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      if (!chapter) throw new AgentError('unknown', 'Chapter not found.');
      const regular = story.chapters.filter(
        (c) => c.kind === 'regular' && !/ in a nutshell$/i.test(c.title),
      );
      const known = CHAPTERS.findIndex((c) => c.title === chapter.title);
      const index = known >= 0 ? known : regular.indexOf(chapter);
      output =
        index < 0
          ? await nutshellAnswer(task, scan, chapter)
          : await chapterAnswer(task, scan, chapter, index);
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
      output = await catchUpAnswer(scan, cu.concept.label, task);
      break;
    }
    case 'story-quiz':
      output = await quizAnswer(task, scan);
      break;
    case 'story-grade':
      output = await gradeAnswer(task, scan);
      break;
  }
  scan.check();
  return {
    output,
    rawText: JSON.stringify(output),
    usage: { durationMs: Date.now() - started },
    warnings: [],
  };
}
