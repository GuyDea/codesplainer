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
 * - general stories (no workspace, nothing is read from disk): topic = the question without
 *   "how does…", calibration "How well do you know <topic>?" + "Which of these sound familiar?"
 *   (three generic sub-topics), round 2 "cause and effect" after none/idea; outline "The big
 *   idea", "The moving parts", "Watch it work", "Common pitfalls" (+ the nutshell rule); every
 *   chapter has prose + an animated SVG visualisation of input → process → output + feedback + a
 *   slider playground (not in the simpler variant); "The moving parts" adds a diagram without refs
 *   and suggests a quiz, "Watch it work" may ask about cause and effect first, "Common pitfalls"
 *   adds a pseudo-code snippet; no code blocks, no refs; quizzes 1-3 on the four parts cover the
 *   seven kinds again; grading looks for cause/effect/because.
 * - demo flags in a general story's question ("How does a heat pump work? [demo: broken quiz,
 *   long labels]", stripped from the topic) exercise edge cases in the browser: "broken quiz"
 *   makes a chapter's first quiz start with a choice question without a correct option (dropped →
 *   skipped notice), then quiz 3's free-text and true/false; "long labels" adds a long German
 *   assumption ("Wärmeübertragung zwischen heißen und kalten Flüssigkeiten") to the outline and
 *   chapter 1. An "Add another question" quiz is one choice question on the chapter's concept.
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
  resolveAnswerLanguage,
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
  if (t.variant === 'language') {
    const lang = resolveAnswerLanguage(task.story, task.settings.answerLanguage);
    return `(Written again in ${'name' in lang ? lang.name : 'the language of your question'}; the Demo provider only writes English.) `;
  }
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
  if (quiz && task?.kind === 'general')
    return {
      blocks: [
        prose(
          `**${label}, from another angle.** A common mix-up here: ${quiz.misconception ? `“${quiz.misconception}”` : 'looking at one part on its own'}. The parts don't act alone: a change in one flows on to the next. Follow one change step by step and the question becomes much easier.`,
        ),
        block({
          type: 'diagram',
          diagram: miniDiagram(`${label} again`, [
            'One part changes',
            'the next reacts',
            'the result shifts',
          ]),
        }),
      ],
      assumes: [],
      explains: [concept(label)],
    };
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
function sliderWidget(max: number, label = 'Number of top-level parts'): string {
  return [
    '<style>',
    'body{padding:12px;font:14px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    'label{display:block;margin-bottom:8px}',
    'input{width:100%;accent-color:var(--cs-accent)}',
    'output{display:inline-block;margin-top:8px;font:600 18px var(--cs-mono)}',
    'input:focus-visible{outline:2px solid var(--cs-accent);outline-offset:2px}',
    '</style>',
    `<label for="s">${escapeHtml(label)}</label><input id="s" type="range" min="0" max="${max}" step="1" value="0">`,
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

function anotherQuestion(focus: { key: string; label: string }, general = false): RawQuestion {
  if (general)
    return quizQuestion({
      kind: 'choice',
      concept: focus,
      whyHard: 'It is easy to recognise the name without knowing how it works.',
      prompt: 'Quick check: what is the best way to really understand this part of the chapter?',
      options: [
        option('Follow one change through every part', true),
        option('Memorise the names', false, 'Names alone do not show how the parts work together.'),
        option('Skip it for now', false, 'The next chapters build on it.'),
      ],
      explanation: 'Following one change from part to part shows how the idea really works.',
    });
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
  if (t.focus && t.count === 1)
    return { questions: [anotherQuestion(t.focus, task.kind === 'general')] };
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
  const general = task.kind === 'general';
  const hit = (general ? /cause|effect|because/i : /import|depend/i).test(answer);
  const verdict = hit ? 'correct' : answer.trim().length >= 20 ? 'partial' : 'incorrect';
  const hint = general
    ? 'Think about what happens to the output when the input changes.'
    : 'Think about how one file uses another.';
  return {
    verdict,
    score: verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0,
    feedback:
      verdict === 'correct'
        ? general
          ? 'That is it: a change in what goes in flows through to what comes out.'
          : 'That is it: you described how one file gets at the code of another.'
        : verdict === 'partial'
          ? `Partly there. ${hint}`
          : `Not yet. ${hint}`,
    misconception:
      verdict === 'incorrect'
        ? general
          ? 'Treats the parts as independent'
          : 'Confuses files with modules'
        : '',
    blocks: [],
  };
}

// ---- general stories (no codebase) -------------------------------------------------------------

const TOPIC_LEAD =
  /^(?:(?:please\s+)?(?:explain|teach me|tell me about|help me understand|show me)\s+(?:about\s+)?(?:how\s+)?|(?:how|what|why)\s+(?:does|do|did|is|are|was|were|can|could)\s+)/i;

/** "[demo: broken quiz, long labels]" in a general story's question (see the header). */
const DEMO_FLAGS = /\s*\[demo:([^\]]*)\]/gi;

function demoFlags(question: string): Set<string> {
  const flags = new Set<string>();
  for (const m of question.matchAll(DEMO_FLAGS))
    for (const f of (m[1] ?? '').split(',')) if (f.trim()) flags.add(f.trim().toLowerCase());
  return flags;
}

/** A long German label: stored whole, shortened at a word boundary in chips. */
const LONG_LABEL = {
  key: 'waermeuebertragung',
  label: 'Wärmeübertragung zwischen heißen und kalten Flüssigkeiten',
  level: 'used',
  treatment: 'abbreviated',
};

/** "How does a jet engine work?" → subject "a jet engine", topic "jet engine" (≤ 4 words). */
function topicOf(question: string): { subject: string; topic: string } {
  const cleaned = question
    .replace(DEMO_FLAGS, '')
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(TOPIC_LEAD, '')
    .replace(/\s+(?:works?|happens?)$/i, '')
    .trim();
  const subject = words(cleaned || question, 5).replace(/…$/, '');
  const topic =
    words(subject.replace(/^(?:a|an|the)\s+/i, ''), 4).replace(/…$/, '') || 'this topic';
  return { subject: subject || topic, topic };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const topicConcept = (topic: string) => ({
  key: conceptKey(topic),
  label: words(capitalize(topic), 6),
});
const CAUSE_AND_EFFECT = { key: 'cause-and-effect', label: 'Cause and effect chains' };
const READING_PICTURES = {
  key: 'reading-diagrams',
  label: 'Reading simple diagrams',
  level: 'used',
  treatment: 'abbreviated',
};
const PARTS = ['Input', 'Process', 'Output', 'Feedback'];

const GENERAL_CHAPTERS = [
  {
    title: 'The big idea',
    goal: 'See what {topic} does as a whole, in one picture',
    why: 'Every later chapter fills in one part of this picture',
    explains: 'overview',
  },
  {
    title: 'The moving parts',
    goal: 'Name the parts of {topic} and what each one does',
    why: 'You can only follow the action once you know the players',
    explains: 'parts',
  },
  {
    title: 'Watch it work',
    goal: 'Follow one change through every part, step by step',
    why: 'Seeing cause and effect is what makes the idea click',
    explains: 'in action',
  },
  {
    title: 'Common pitfalls',
    goal: 'Spot the mistakes people usually make about {topic}',
    why: 'Knowing the traps keeps the picture from going wrong later',
    explains: 'pitfalls',
  },
];

const chapterConcept = (topic: string, what: string) =>
  concept(words(`${capitalize(topic)} ${what}`, 6));

async function generalCalibration(task: StoryTask, scan: Scan) {
  const t = task.target;
  const rounds = task.story.calibration.rounds;
  const index = t.purpose === 'story-calibration' ? rounds.findIndex((r) => r.id === t.roundId) : 0;
  const { subject, topic } = topicOf(task.story.question);
  const inferences = otherInferences(task);
  await scan.step('Thinking about what you already know');
  if (index <= 0) {
    const subtopics = [
      { label: 'Its basic terms', concept: chapterConcept(topic, 'terms') },
      { label: 'How its parts fit together', concept: chapterConcept(topic, 'parts') },
      { label: 'Where it is used', concept: chapterConcept(topic, 'uses') },
    ];
    return {
      status: 'ask',
      questions: [
        question({
          id: 'q1',
          concept: topicConcept(topic),
          text: `How much do you already know about ${subject}?`,
          why: `So I know how much of ${topic} to explain`,
        }),
        question({
          id: 'q2',
          concept: {
            key: conceptKey(`${topic} basics`),
            label: words(`${capitalize(topic)} basics`, 6),
          },
          kind: 'multi',
          text: 'Which of these sound familiar?',
          why: 'So I can skip what you already know',
          options: [
            ...subtopics.map((o, i) => ({
              id: `t${i + 1}`,
              label: o.label,
              level: 'idea',
              conceptKey: o.concept.key,
              conceptLabel: o.concept.label,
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
          concept: CAUSE_AND_EFFECT,
          text: 'How comfortable are you with cause and effect chains (one change leading to the next)?',
          parentQuestionId: first.id,
          why: 'The lesson follows changes from one part to the next',
        }),
      ],
      inferences,
    };
  return { status: 'ready', questions: [], inferences };
}

async function generalOutline(task: StoryTask, scan: Scan) {
  await scan.step('Planning the chapters');
  const { subject, topic } = topicOf(task.story.question);
  const main = topicConcept(topic);
  const level = knownLevel(task, main.key);
  const gap = level === 'none' || level === 'idea';
  const nutshell = gap
    ? [
        {
          title: `${words(capitalize(topic), 5).replace(/…$/, '')} in a nutshell`,
          goal: `Learn the basics of ${topic} the rest of this story relies on`,
          why: 'The later chapters build on these basics',
          assumes: [],
          explains: [main],
        },
      ]
    : [];
  const topicAssumption = level && !gap ? [{ ...main, level: 'used', treatment: 'skipped' }] : [];
  const long = demoFlags(task.story.question).has('long labels') ? [LONG_LABEL] : [];
  return {
    title: words(`How ${subject} works`, 7),
    summary: `A short lesson on ${subject}: the big idea, its parts, how they work together and the usual mistakes.`,
    prerequisites: [READING_PICTURES, ...long, ...topicAssumption],
    chapters: [
      ...nutshell,
      ...GENERAL_CHAPTERS.map((c, i) => ({
        title: c.title,
        goal: c.goal.replace('{topic}', subject),
        why: c.why,
        assumes: i === 0 ? [READING_PICTURES, ...long] : [],
        explains: [chapterConcept(topic, c.explains)],
      })),
    ],
    inferences: otherInferences(task),
  };
}

/** Animated SVG of the four parts with a dot travelling through them (< 6 KB, no script). */
function partsAnimation(topic: string, focus: number): string {
  const boxes = PARTS.slice(0, 3)
    .map((label, i) => {
      const x = 10 + i * 160;
      return `<rect x="${x}" y="20" width="140" height="44" rx="8" class="${i === focus ? 'box on' : 'box'}"/><text x="${x + 70}" y="47" text-anchor="middle">${label}</text>`;
    })
    .join('');
  return [
    '<style>',
    'body{margin:0;padding:12px;font:13px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    'h3{margin:0 0 8px;font-size:13px;color:var(--cs-muted);font-weight:500}',
    '.box{fill:var(--cs-surface);stroke:var(--cs-border)}.on{fill:var(--cs-accent);stroke:var(--cs-accent)}',
    'text{fill:var(--cs-fg);font:12px var(--cs-font)}.line{stroke:var(--cs-muted);fill:none;stroke-width:1.5}',
    '.dot{fill:var(--cs-warn)}',
    '@media (prefers-reduced-motion: reduce){.dot{display:none}}',
    '</style>',
    `<h3>The parts of ${escapeHtml(topic)}, and a change moving through them</h3>`,
    `<svg role="img" aria-label="Input, Process and Output in a row, with Feedback looping from Output back to Process; a dot moves from input to output" viewBox="0 0 480 150" width="100%">`,
    boxes,
    '<path class="line" d="M150 42H170M310 42H330"/>',
    `<rect x="170" y="96" width="140" height="40" rx="8" class="${focus === 3 ? 'box on' : 'box'}"/><text x="240" y="121" text-anchor="middle">Feedback</text>`,
    '<path class="line" d="M400 64V116H310M170 116H150V80"/>',
    '<circle class="dot" r="6" cx="0" cy="0"><animateMotion dur="4s" repeatCount="indefinite" path="M80 42H400V116H240"/></circle>',
    '</svg>',
  ].join('');
}

/** A slider (how much goes in) and a feedback switch with their visual effect (< 4 KB). */
function partsPlayground(): string {
  return [
    '<style>',
    'body{margin:0;padding:12px;font:14px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
    'label{display:flex;align-items:center;gap:8px;margin:6px 0}',
    'input[type=range]{flex:1;accent-color:var(--cs-accent)}',
    'input:focus-visible{outline:2px solid var(--cs-accent);outline-offset:2px}',
    '.track{height:18px;border-radius:var(--cs-radius);background:var(--cs-surface-2);border:1px solid var(--cs-border);overflow:hidden}',
    '.bar{height:100%;background:var(--cs-accent);transition:width .2s}',
    '.in{background:var(--cs-muted)}',
    '</style>',
    '<label for="amount">How much goes in <input id="amount" type="range" min="0" max="10" step="1" value="5"></label>',
    '<label><input id="loop" type="checkbox"> Feedback keeps the output in check</label>',
    '<p>Input</p><div class="track"><div id="inBar" class="bar in"></div></div>',
    '<p>Output</p><div class="track"><div id="outBar" class="bar"></div></div>',
    '<p id="caption" aria-live="polite"></p>',
    '<script>',
    'var a=document.getElementById("amount");var loop=document.getElementById("loop");',
    'var inBar=document.getElementById("inBar");var outBar=document.getElementById("outBar");var cap=document.getElementById("caption");',
    'function show(){var v=Number(a.value);var out=loop.checked?Math.round(20*v/(v+5)):v*2;',
    'inBar.style.width=(v*10)+"%";outBar.style.width=Math.min(100,out*5)+"%";',
    'cap.textContent="Input "+v+" gives output "+out+(loop.checked?": feedback flattens the curve.":": the output follows the input.");}',
    'a.addEventListener("input",show);loop.addEventListener("change",show);show();',
    '</script>',
  ].join('');
}

/** The four-part picture as a diagram (no refs: a general story has no code to point at). */
function partsDiagram(topic: string): RawSpec {
  const kinds = ['data', 'component', 'data', 'step'] as const;
  const nodes = PARTS.map((label, i) => ({
    id: label.toLowerCase(),
    label,
    kind: kinds[i] ?? 'step',
    detail: ['what goes in', 'what changes it', 'what comes out', 'adjusts the process'][i] ?? '',
    group: null,
    expandable: false,
    highlight: label === 'Process',
    refs: [],
  }));
  const edge = (from: string, to: string, label: string, kind: 'flow' | 'data' | 'event') => ({
    from,
    to,
    label,
    kind,
    step: null,
    refs: [],
  });
  return {
    title: words(`The parts of ${topic}`, 6),
    summary: 'A change flows from input to output; feedback adjusts the process.',
    kind: 'flow',
    direction: 'LR',
    nodes,
    edges: [
      edge('input', 'process', 'feeds', 'flow'),
      edge('process', 'output', 'produces', 'flow'),
      edge('output', 'feedback', 'is measured by', 'data'),
      edge('feedback', 'process', 'adjusts', 'event'),
    ],
    groups: [],
  };
}

const PITFALL_SNIPPET = [
  '# Pitfall: change one part, expect one effect',
  'input  = more',
  'output = process(input)       # the output changes too',
  'feedback(output) -> process   # ...and feedback changes the process',
  '',
  '# Better: follow the change through every part',
  'for part in [input, process, output, feedback]:',
  '    ask("what does this change here?")',
].join('\n');

async function generalChapter(task: StoryTask, scan: Scan, chapter: Chapter, index: number) {
  const { subject, topic } = topicOf(task.story.question);
  const intro = variantIntro(task);
  const simpler = task.target.purpose === 'story-chapter' && task.target.variant === 'simpler';
  const spec = GENERAL_CHAPTERS[index];
  const base = {
    status: 'content',
    summary: `${chapter.title}: ${chapter.goal}.`,
    keyPoints: [] as string[],
    blocks: [] as RawBlock[],
    assumes:
      index === 0
        ? [
            READING_PICTURES,
            ...(demoFlags(task.story.question).has('long labels') ? [LONG_LABEL] : []),
          ]
        : [],
    explains: [chapterConcept(topic, spec?.explains ?? chapter.title)],
    suggestQuiz: index === 1,
    questions: [] as unknown[],
    inferences: otherInferences(task),
  };
  const allowQuestions = task.target.purpose === 'story-chapter' && task.target.allowQuestions;
  if (
    index === 2 &&
    allowQuestions &&
    !task.knowledge.some((k) => k.key === CAUSE_AND_EFFECT.key)
  ) {
    await scan.step('Checking what you know about cause and effect');
    return {
      ...base,
      status: 'questions',
      blocks: [],
      keyPoints: [],
      questions: [
        question({
          id: 'q1',
          concept: CAUSE_AND_EFFECT,
          text: 'How comfortable are you with cause and effect chains (one change leading to the next)?',
          why: 'This chapter follows one change through every part',
        }),
      ],
    };
  }
  await scan.step(`Writing "${chapter.title}"`);
  await scan.step('Drawing the picture');
  const visual = block({
    type: 'html',
    title: index === 0 ? 'The whole picture' : `${chapter.title}: the picture`,
    html: partsAnimation(subject, index % PARTS.length),
    height: 200,
  });
  const playground = simpler
    ? []
    : [
        block({
          type: 'playground',
          title: 'Turn the input up and down',
          html: partsPlayground(),
          instructions: 'Drag the slider, then switch feedback on and watch the output bar.',
          height: 260,
        }),
      ];
  const texts = [
    `${intro}**The big idea.** Think of ${subject} as a small system: something goes in, a process changes it, something comes out, and feedback keeps it in check. The picture below shows the four parts; the playground lets you change what goes in.`,
    `${intro}**Four parts.** Every explanation of ${topic} comes back to the same players: the **input**, the **process** that changes it, the **output**, and the **feedback** that adjusts the process. The diagram shows how they connect.`,
    `${intro}**One change, step by step.** Turn up the input and the process has more to work with, so the output grows. Feedback then measures the output and nudges the process. Watch the dot travel through the parts.`,
    `${intro}**The usual traps.** The most common mistake is to change one part and expect only one effect. In ${topic} every change flows on: through the process, into the output and back through feedback.`,
  ];
  base.blocks = [
    prose(texts[index] ?? `${intro}${chapter.goal}.\n\n${chapter.why}.`),
    ...(index === 1 ? [block({ type: 'diagram', diagram: partsDiagram(subject) })] : []),
    visual,
    ...(index === 3
      ? [
          block({
            type: 'snippet',
            language: 'text',
            code: PITFALL_SNIPPET,
            caption: 'Illustrative pseudo-code: follow a change through every part',
          }),
        ]
      : []),
    ...playground,
  ];
  base.keyPoints = [
    [
      `${capitalize(subject)} can be pictured as input, process, output and feedback`,
      'Look at what goes in, what changes it and what comes out',
    ],
    ['The process turns input into output', 'Feedback measures the output and adjusts the process'],
    ['A change in the input flows on to the output', 'Feedback can flatten the effect'],
    ['One change rarely has only one effect', 'Follow the change through every part'],
  ][index] ?? [chapter.goal, chapter.why];
  return base;
}

function generalQuizOne(topic: string): RawQuestion[] {
  return [
    quizQuestion({
      kind: 'choice',
      concept: chapterConcept(topic, 'parts'),
      whyHard: 'The parts sound alike until you ask what each one does.',
      prompt: 'Which part turns what goes in into what comes out?',
      options: [
        option('Process', true),
        option('Input', false, 'Input is only what goes in; it changes nothing by itself.'),
        option('Feedback', false, 'Feedback only adjusts the system after the result is out.'),
      ],
      explanation: 'The process is where the input is changed into the output.',
    }),
    quizQuestion({
      kind: 'order',
      concept: chapterConcept(topic, 'in action'),
      whyHard: 'Feedback comes last but affects what happens next, which feels circular.',
      prompt: 'Put these steps in the order they happen.',
      items: [
        'Something goes in',
        'The process changes it',
        'The result comes out',
        'Feedback adjusts the process',
      ].map((label, i) => ({ id: `s${i + 1}`, label })),
      explanation: 'Input, then the process, then the output; feedback acts on the output last.',
    }),
    quizQuestion({
      kind: 'interactive-html',
      concept: chapterConcept(topic, 'overview'),
      whyHard: 'The loop at the bottom makes it easy to miscount the parts.',
      prompt:
        "Set the slider to the number of parts in the first chapter's picture, then press Check answer.",
      title: 'Count the parts',
      html: sliderWidget(8, 'Number of parts'),
      instructions: 'Drag the slider (or use the arrow keys).',
      height: 140,
      check: { type: 'equals', value: JSON.stringify(PARTS.length), min: null, max: null },
      explanation: `The picture has ${PARTS.length} parts: input, process, output and feedback.`,
    }),
  ];
}

function generalQuizTwo(topic: string): RawQuestion[] {
  const spec = partsDiagram(topic);
  const { mostDependedOn } = degrees(spec);
  return [
    quizQuestion({
      kind: 'multi',
      concept: chapterConcept(topic, 'overview'),
      whyHard: 'Everyday words sound like parts but are not in the picture.',
      prompt: 'Which of these are parts of the four-part picture?',
      options: [
        option('Input', true),
        option('Feedback', true),
        option('Decoration', false),
        option('Luck', false),
      ],
      explanation: 'Input and feedback are two of the four parts; the others are not.',
    }),
    quizQuestion({
      kind: 'match',
      concept: chapterConcept(topic, 'parts'),
      whyHard: 'Each part is easy to name and easy to mix up.',
      prompt: 'Match each part to its job.',
      left: [
        { id: 'input', label: 'Input' },
        { id: 'process', label: 'Process' },
        { id: 'output', label: 'Output' },
      ],
      right: [
        { id: 'in', label: 'what goes in', matchesLeftId: 'input' },
        { id: 'change', label: 'what changes it', matchesLeftId: 'process' },
        { id: 'out', label: 'what comes out', matchesLeftId: 'output' },
      ],
      explanation: 'Input goes in, the process changes it, the output comes out.',
    }),
    quizQuestion({
      kind: 'diagram-click',
      concept: chapterConcept(topic, 'in action'),
      whyHard: 'Arrows point from the part that acts to the part that is affected.',
      prompt: 'Click the part that the most other parts feed into.',
      diagram: { ...spec, summary: '', nodes: spec.nodes.map((n) => ({ ...n, highlight: false })) },
      correctNodeId: mostDependedOn?.id ?? 'process',
      explanation: `${mostDependedOn?.label ?? 'Process'} has the most incoming arrows: input and feedback both feed it.`,
    }),
  ];
}

function generalQuizThree(topic: string): RawQuestion[] {
  return [
    quizQuestion({
      kind: 'free-text',
      concept: CAUSE_AND_EFFECT,
      whyHard: 'It is easy to describe the parts without saying how they affect each other.',
      prompt: 'In your own words: why does the output change when the input changes?',
      rubric: 'mentions cause, effect or because',
      sample:
        'Because the process acts on the input, a change in what goes in causes a change in what comes out.',
      explanation: 'The output is the effect of the process acting on the input.',
    }),
    quizQuestion({
      kind: 'truefalse',
      concept: chapterConcept(topic, 'pitfalls'),
      whyHard: 'Feedback acts after the fact, so it is easy to think it changes nothing.',
      prompt: 'Feedback can change how the process behaves.',
      options: [
        option('True', true),
        option('False', false, 'Feedback exists to adjust the process.'),
      ],
      explanation: 'Feedback measures the output and adjusts the process.',
    }),
  ];
}

async function generalQuiz(task: StoryTask, scan: Scan) {
  const t = task.target;
  if (t.purpose !== 'story-quiz') throw new AgentError('unknown', 'Not a quiz task.');
  await scan.step('Picking the hardest concepts');
  if (t.focus && t.count === 1) return { questions: [anotherQuestion(t.focus, true)] };
  const chapter = task.story.chapters.find((c) => c.id === t.chapterId);
  const { topic } = topicOf(task.story.question);
  // "Add another question": one question on the chapter's concept.
  if (chapter?.quizzes.find((q) => q.id === t.quizId)?.origin === 'another')
    return {
      questions: [anotherQuestion(chapter.explains[0] ?? chapterConcept(topic, 'parts'), true)],
    };
  const own = chapter?.quizzes.filter((q) => q.origin === 'chapter') ?? [];
  const index = Math.max(
    0,
    own.findIndex((q) => q.id === t.quizId),
  );
  await scan.step('Writing the questions');
  if (index === 0 && demoFlags(task.story.question).has('broken quiz'))
    return { questions: [brokenQuestion(topic), ...generalQuizThree(topic)].slice(0, t.count) };
  const questions = [generalQuizOne(topic), generalQuizTwo(topic), generalQuizThree(topic)][
    index % 3
  ] as RawQuestion[];
  return { questions: questions.slice(0, t.count) };
}

/** A choice question without a correct option: the normaliser drops it ("broken quiz" flag). */
function brokenQuestion(topic: string): RawQuestion {
  return quizQuestion({
    kind: 'choice',
    concept: chapterConcept(topic, 'parts'),
    whyHard: 'Demo: this question has no correct option.',
    prompt: 'Demo broken question: which part has no correct answer?',
    options: [option('Input', false, 'Demo.'), option('Output', false, 'Demo.')],
    explanation: 'Demo: never shown.',
  });
}

/** Answers of a general story: the same purposes, no file reads, no code blocks, no refs. */
async function generalOutput(task: StoryTask, scan: Scan): Promise<unknown> {
  const { target, story } = task;
  switch (target.purpose) {
    case 'story-calibration':
      return generalCalibration(task, scan);
    case 'story-outline':
      return generalOutline(task, scan);
    case 'story-chapter': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      if (!chapter) throw new AgentError('unknown', 'Chapter not found.');
      const index = GENERAL_CHAPTERS.findIndex((c) => c.title === chapter.title);
      return index < 0
        ? nutshellAnswer(task, scan, chapter)
        : generalChapter(task, scan, chapter, index);
    }
    case 'story-quiz':
      return generalQuiz(task, scan);
    default:
      return codeOutput(task, scan);
  }
}

/** Answers of a code story (follow-ups, catch-ups and grading are shared with general stories). */
async function codeOutput(task: StoryTask, scan: Scan): Promise<unknown> {
  const { target, story } = task;
  switch (target.purpose) {
    case 'story-calibration':
      return calibrationAnswer(task, scan);
    case 'story-outline':
      return outline(task, scan);
    case 'story-chapter': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      if (!chapter) throw new AgentError('unknown', 'Chapter not found.');
      const regular = story.chapters.filter(
        (c) => c.kind === 'regular' && !/ in a nutshell$/i.test(c.title),
      );
      const known = CHAPTERS.findIndex((c) => c.title === chapter.title);
      const index = known >= 0 ? known : regular.indexOf(chapter);
      return index < 0
        ? nutshellAnswer(task, scan, chapter)
        : chapterAnswer(task, scan, chapter, index);
    }
    case 'story-followup': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      const fu = chapter?.followUps.find((f) => f.id === target.followUpId);
      if (!chapter || !fu) throw new AgentError('unknown', 'Question not found.');
      return followUpAnswer(scan, chapter, fu.question);
    }
    case 'story-catchup': {
      const chapter = story.chapters.find((c) => c.id === target.chapterId);
      const cu = chapter?.catchUps.find((c) => c.id === target.catchUpId);
      if (!cu) throw new AgentError('unknown', 'Catch-up not found.');
      return catchUpAnswer(scan, cu.concept.label, task);
    }
    case 'story-quiz':
      return quizAnswer(task, scan);
    case 'story-grade':
      return gradeAnswer(task, scan);
  }
}

export async function runMockStory(
  req: StoryRunRequest,
  scan: Scan,
  started: number,
): Promise<AgentRunResult> {
  const task = req.storyTask;
  const output =
    task.kind === 'general' ? await generalOutput(task, scan) : await codeOutput(task, scan);
  scan.check();
  return {
    output,
    rawText: JSON.stringify(output),
    usage: { durationMs: Date.now() - started },
    warnings: [],
  };
}
