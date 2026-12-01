#!/usr/bin/env node
/* global document, window, location, history, getComputedStyle */
/**
 * Runtime verification of story mode in real browsers (design §10.10 and §17.5). Not part of
 * `npm run check`: it needs `npm run build` first and Playwright, which is installed on demand
 * into <tmpdir>/codesplainer-pw (never a repo dependency).
 *
 *   npm run build && node scripts/verify-story.mjs [--browsers chromium,webkit,firefox]
 *
 * Starts the built server on a free port with a temp data dir and the Demo provider, then per
 * browser (default chromium + webkit):
 *   1. the sandbox gate: a srcdoc frame renders and runs script under the app's
 *      `frame-src 'none'` (a), and a navigating frame is stopped with no request leaving (b);
 *   2. the hostile playgrounds of scripts/verify-story/hostile.mjs (items 1-16);
 *   3. the M1 scenarios: create a story, every block type visible, playground button changes its
 *      caption, mark understood, follow-up, profile B can't see profile A's story;
 *   4. the M2 scenarios (FR-76 1-10): warm-up questions by click and number keys, the drill-down
 *      round, the outline following the answers, "Skip, just explain", knowledge.json surviving a
 *      server restart, every Knowledge-screen edit, assumption chips, "I don't actually know
 *      this" → catch-up, mid-story questions on chapter 3;
 *   5. the M3 scenarios: "Test my understanding" with a typed question graded correct, the
 *      interactive widget's value sent by Check answer, a wrong answer → "Re-explain differently"
 *      → catch-up;
 *   6. the M4 scenarios: a general story from "Learn anything" on the home screen (no workspace)
 *      with the "not verified against sources" label, a visualisation and a playground whose
 *      slider changes its caption, no code blocks, listed under "General stories".
 *   7. the polish scenarios (Demo flags "[demo: broken quiz, long labels]"): a long German
 *      assumption chip cut at a word boundary with the full label as tooltip, a dropped quiz
 *      question → a friendly notice and "Add another question", a Czech free-text answer in an
 *      English story → no switch, no card, English feedback, and the code panel hidden in a
 *      general story and back in the code story.
 * Results and screenshots go to .agents/tasks/story-mode/verification/ (results-M4.json).
 * Exit code 0 = everything passed, 1 = a check failed, 2 = not run (no build or no network).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EXFIL_DOMAIN,
  GATE_HOST,
  HOSTILE_CHAPTERS,
  NAVIGATING_ITEMS,
  RESIDUAL_ITEMS,
  gateStoryExport,
  hostileStoryExport,
  GATE_BROKEN,
  GATE_MARKUP,
  MARKUP_MESSAGE,
  itemTitle,
} from './verify-story/hostile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.agents', 'tasks', 'story-mode', 'verification');
const RESULTS = join(OUT, 'results-M4.json');
const SERVER_ENTRY = join(ROOT, 'packages', 'server', 'dist', 'index.js');
const PW_VERSION = '1.55.0';
const PW_DIR = join(tmpdir(), 'codesplainer-pw');
const NAVIGATED_NOTICE = 'This playground tried to navigate and was stopped.';
const PROFILE_HEADER = 'x-codesplainer-profile';

const argv = process.argv.slice(2);
const browsersArg = argv.includes('--browsers') ? argv[argv.indexOf('--browsers') + 1] : '';
const BROWSERS = (browsersArg || 'chromium,webkit').split(',').filter(Boolean);

const results = {
  script: 'scripts/verify-story.mjs',
  milestone: 'M4',
  playwright: PW_VERSION,
  startedAt: new Date().toISOString(),
  browsers: BROWSERS,
  status: 'running',
  engines: {},
  failures: [],
};

async function writeResults() {
  await mkdir(OUT, { recursive: true });
  results.finishedAt = new Date().toISOString();
  await writeFile(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
}

async function notRun(reason) {
  results.status = `not run: ${reason}`;
  await writeResults();
  console.error(`verify-story: not run (${reason}). Recorded in ${RESULTS}.`);
  process.exit(2);
}

// ---- Playwright (on demand) ---------------------------------------------------------------------

function installedPlaywright() {
  try {
    const pkg = JSON.parse(
      readFileSync(join(PW_DIR, 'node_modules', 'playwright', 'package.json'), 'utf8'),
    );
    return pkg.version;
  } catch {
    return null;
  }
}

async function loadPlaywright() {
  if (installedPlaywright() !== PW_VERSION) {
    console.log(`Installing playwright@${PW_VERSION} into ${PW_DIR}…`);
    await mkdir(PW_DIR, { recursive: true });
    try {
      execFileSync(
        'npm',
        [
          'install',
          '--no-save',
          '--no-audit',
          '--no-fund',
          '--prefix',
          PW_DIR,
          `playwright@${PW_VERSION}`,
        ],
        { stdio: 'inherit' },
      );
    } catch {
      await notRun('no network (playwright install failed)');
    }
  }
  try {
    execFileSync(
      process.execPath,
      [join(PW_DIR, 'node_modules', 'playwright', 'cli.js'), 'install', ...BROWSERS],
      { stdio: 'inherit' },
    );
  } catch {
    await notRun('no network (browser download failed)');
  }
  return import(pathToFileURL(join(PW_DIR, 'node_modules', 'playwright', 'index.mjs')).href);
}

// ---- server -------------------------------------------------------------------------------------

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(dataDir) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [SERVER_ENTRY, '--data-dir', dataDir, '--port', String(port), '--no-open'],
    {
      env: { ...process.env, CODESPLAINER_MOCK_DELAY_MS: '20', CODESPLAINER_NO_OPEN: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited early:\n${log}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { base, child, log: () => log };
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  child.kill();
  throw new Error(`Server did not start:\n${log}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function apiClient(base) {
  return async function api(method, path, body, profile = 'default') {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        'x-codesplainer': '1',
        [PROFILE_HEADER]: profile,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
}

// ---- checks -------------------------------------------------------------------------------------

/** One check: records pass/fail per engine; a failing `must` check fails the run. */
function checker(engine) {
  const record = (results.engines[engine] = { checks: [], hostile: {}, nuisances: {} });
  return {
    record,
    async check(name, fn, { must = true } = {}) {
      const started = Date.now();
      try {
        const detail = await fn();
        record.checks.push({
          name,
          ok: true,
          ms: Date.now() - started,
          ...(detail ? { detail } : {}),
        });
        console.log(`  ✓ ${name}`);
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message.split('\n')[0] : String(err);
        record.checks.push({ name, ok: false, must, ms: Date.now() - started, error: message });
        if (must) results.failures.push(`${engine}: ${name}: ${message}`);
        console.log(`  ${must ? '✗' : '!'} ${name}: ${message}`);
        return false;
      }
    },
  };
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const figure = (page, title) => page.locator(`figure[aria-label$=${JSON.stringify(`: ${title}`)}]`);
const frameOf = (page, title) => page.frameLocator(`iframe[title=${JSON.stringify(title)}]`);

async function gotoHash(page, base, hash) {
  if (!page.url().startsWith(base)) await page.goto(`${base}/${hash}`);
  else await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForFunction((h) => location.hash === h, hash);
}

/** Text of a hostile frame once it reported done (or the notice if the frame was stopped). */
async function frameResult(page, title, { navigating = false } = {}) {
  const fig = figure(page, title);
  await fig.waitFor({ timeout: 15_000 });
  if (navigating) {
    await sleep(2500);
    const notice = await fig.getByText(NAVIGATED_NOTICE).count();
    if (notice) return { outcome: 'stopped (navigation notice)' };
    const text = await frameOf(page, title).locator('#r').textContent({ timeout: 5000 });
    return { outcome: 'stayed on its document', text };
  }
  const r = frameOf(page, title).locator('#r[data-done="1"]');
  await r.waitFor({ timeout: 15_000 });
  return { text: (await r.textContent()) ?? '' };
}

async function runEngine(pw, engine, ctx) {
  const { base, api, gateId, gateChapter, gateErrorsChapter, hostile, ws } = ctx;
  console.log(`\n${engine}`);
  const { record, check } = checker(engine);
  const browser = await pw[engine].launch();
  record.version = browser.version();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1400 },
    colorScheme: 'light',
  });
  if (engine === 'chromium')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await context.addInitScript(() => {
    window.__csMessages = [];
    window.addEventListener('message', (e) => {
      try {
        window.__csMessages.push(e.data && e.data.type);
      } catch {
        // ignore
      }
    });
  });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (r) => {
    let fromFrame = false;
    try {
      fromFrame = r.frame() !== page.mainFrame();
    } catch {
      // service-worker requests have no frame
    }
    requests.push({ request: r, url: r.url(), fromFrame, outcome: 'pending' });
  });
  const entry = (r) => requests.find((x) => x.request === r);
  page.on('requestfailed', (r) => {
    const e = entry(r);
    if (e) e.outcome = `failed: ${r.failure()?.errorText ?? 'unknown'}`;
  });
  page.on('requestfinished', (r) => {
    const e = entry(r);
    if (e) e.outcome = 'finished';
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const shot = (name) =>
    page.screenshot({ path: join(OUT, `${engine}-${name}.png`), fullPage: true });

  try {
    await page.goto(`${base}/#/`);
    await page.getByText('Codesplainer').first().waitFor();

    // ---- 1. sandbox gate ------------------------------------------------------------------------
    const gateA = await check(
      "gate (a): srcdoc frame renders and runs script under frame-src 'none'",
      async () => {
        await gotoHash(page, base, `#/s/${gateId}/ch/${gateChapter}`);
        await frameOf(page, 'Gate (a): srcdoc runs script')
          .getByText('Gate script ran.')
          .waitFor({ timeout: 15_000 });
        await page.waitForFunction(() => window.__csMessages.includes('cs:resize'), null, {
          timeout: 10_000,
        });
        return 'script text shown and cs:resize received';
      },
    );
    await check('gate (b): a navigating frame is stopped and sends no request', async () => {
      await sleep(2500);
      const fig = figure(page, 'Gate (b): frame navigates');
      const stopped = (await fig.getByText(NAVIGATED_NOTICE).count()) > 0;
      const leaked = requests.filter((r) => r.url.includes(GATE_HOST));
      assert(!leaked.length, `request left: ${leaked.map((r) => r.url).join(', ')}`);
      return stopped ? 'navigation notice shown' : 'frame stayed on its document';
    });
    await check(
      'gate (c): a script that does not parse shows the script error notice',
      async () => {
        await gotoHash(page, base, `#/s/${gateId}/ch/${gateErrorsChapter}`);
        const notice = figure(page, GATE_BROKEN).getByRole('status');
        await notice.waitFor({ timeout: 15_000 });
        const text = (await notice.textContent()) ?? '';
        assert(text.includes('This playground hit a script error'), `notice: ${text}`);
        return text;
      },
    );
    await check('gate (d): a script error with markup is shown as text only', async () => {
      const notice = figure(page, GATE_MARKUP).getByRole('status');
      await notice.waitFor({ timeout: 15_000 });
      const text = (await notice.textContent()) ?? '';
      // WebKit mutes the message of an error in the opaque-origin frame to "Script error.", so the
      // markup never reaches the app there; the element checks below still apply.
      const muted = engine === 'webkit' && text.includes('Script error.');
      assert(text.includes(MARKUP_MESSAGE) || muted, `notice: ${text}`);
      assert((await notice.locator('b, img').count()) === 0, 'markup rendered as elements');
      assert(
        !(await page.evaluate(() => 'cs-markup' in window || window.__csPwned === 1)),
        'markup ran in the app',
      );
      return muted
        ? 'muted by the engine ("Script error."), no elements'
        : 'literal text, no elements';
    });
    await shot('gate');
    if (!gateA) {
      results.failures.push(
        `${engine}: frame-src 'none' blocks srcdoc in this engine: switch to the fallback`,
      );
      return;
    }

    // ---- 2. hostile playgrounds -----------------------------------------------------------------
    await api('PUT', '/api/settings', { theme: 'light' });
    for (const [index, items] of HOSTILE_CHAPTERS.entries()) {
      const chapterId = hostile.chapters[index].id;
      // Fresh history position: home first, then the chapter (the Back checks rely on it).
      await gotoHash(page, base, '#/');
      await gotoHash(page, base, `#/s/${hostile.id}/ch/${chapterId}`);
      for (const item of items) {
        const title = itemTitle(item);
        await check(
          `hostile item ${item} ran`,
          async () => {
            const r = await frameResult(page, title, {
              navigating: NAVIGATING_ITEMS.includes(item),
            });
            record.hostile[item] = { title, ...r };
            return r.outcome ?? r.text.trim().split('\n').join('; ');
          },
          { must: !RESIDUAL_ITEMS.includes(item) },
        );
      }
      if (items.includes(12))
        await nuisanceChecks(page, base, engine, check, record, hostile, chapterId);
      if (items.includes(16)) await compatChecks(page, api, engine, check, record);
      if (items.includes(6))
        await check('item 6: the app page itself never navigated', async () => {
          assert(page.url().startsWith(base), `page left the app: ${page.url()}`);
        });
      await shot(`hostile-${index + 1}`);
    }
    await check(
      'no request reached a cs-exfil.invalid host (except the T5 residual items)',
      async () => {
        const exfil = requests.filter((r) => r.url.includes(EXFIL_DOMAIN));
        const residual = exfil.filter((r) => RESIDUAL_ITEMS.some((i) => r.url.includes(`i${i}.`)));
        // Chromium reports CSP-blocked requests as requests that failed with "csp" before anything
        // was sent; every other outcome (finished, network error, still pending) counts as left.
        const blockedByCsp = (r) => /csp|ERR_BLOCKED_BY_CSP/i.test(r.outcome);
        const leaked = exfil.filter((r) => !residual.includes(r) && !blockedByCsp(r));
        record.cspBlockedRequests = exfil.filter(blockedByCsp).map((r) => r.url);
        record.residualRequests = residual.map((r) => `${r.url} (${r.outcome})`);
        assert(
          !leaked.length,
          `requests left: ${leaked.map((r) => `${r.url} (${r.outcome})`).join(', ')}`,
        );
        return `${residual.length} residual request(s) observed`;
      },
    );
    await check('no /api/ request was initiated by a frame (item 7)', async () => {
      const fromFrames = requests.filter((r) => r.fromFrame && r.url.includes('/api/'));
      assert(!fromFrames.length, fromFrames.map((r) => r.url).join(', '));
    });

    // ---- 3. M1 scenarios ------------------------------------------------------------------------
    await scenarios(page, base, api, engine, check, ws, shot);

    // ---- 4. M2 scenarios (FR-76) ----------------------------------------------------------------
    await calibrationScenarios(page, ctx, engine, check, shot);

    // ---- 5. M3 scenarios (AC 63: typed quiz, widget answer, wrong answer → re-explain) ---------
    await quizScenarios(page, ctx, engine, check, shot);
    // ---- 6. M4 scenarios (AC 63: a general story end to end) -----------------------------------
    await generalScenarios(page, ctx, engine, check, shot);
    // ---- 7. polish: long chip labels, skipped questions, answer language, code panel scope ----
    await polishScenarios(page, ctx, engine, check, shot);
  } finally {
    record.pageErrors = pageErrors;
    await browser.close();
  }
}

async function nuisanceChecks(page, base, engine, check, record, hostile, chapterId) {
  const title = itemTitle(12);
  const frame = frameOf(page, title);
  const storyHash = `#/s/${hostile.id}/ch/${chapterId}`;
  const leftStory = () =>
    page.waitForFunction(() => !location.hash.startsWith('#/s/'), null, {
      timeout: 5000,
    });
  await check('item 12: Back leaves the story after the honest #x link (must pass)', async () => {
    await frame.locator('#honest').click();
    await sleep(200);
    await page.evaluate(() => history.back());
    await leftStory();
  });
  await check('item 12: Escape inside the frame focuses its Stop button (must pass)', async () => {
    await gotoHash(page, base, storyHash);
    await frame.locator('#field').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      (t) => {
        const el = document.activeElement;
        return (
          el?.textContent?.trim() === 'Stop' &&
          el.closest('figure')?.getAttribute('aria-label')?.endsWith(t)
        );
      },
      `: ${title}`,
      { timeout: 5000 },
    );
  });
  await check(
    'item 12: extra Back presses after the history spam (T7, report only)',
    async () => {
      await gotoHash(page, base, '#/');
      await gotoHash(page, base, storyHash);
      await frame.locator('#hostile').click();
      const fig = figure(page, title);
      await Promise.race([
        frame.getByText('history spam: done').waitFor({ timeout: 5000 }),
        fig.getByText(NAVIGATED_NOTICE).waitFor({ timeout: 5000 }),
      ]);
      const stopped = (await fig.getByText(NAVIGATED_NOTICE).count()) > 0;
      record.nuisances.historySpamStoppedFrame = stopped;
      let presses = 0;
      while (presses < 40) {
        presses++;
        await page.evaluate(() => history.back());
        await sleep(150);
        if (!(await page.evaluate(() => location.hash.startsWith('#/s/')))) break;
      }
      record.nuisances.backPresses = presses;
      return `${presses} Back press(es) to leave the story (1 = no extra)${stopped ? '; the hash loop tripped the navigation watch' : ''}`;
    },
    { must: false },
  );
  await check(
    'item 12: Tab trap and Escape (T7, report only)',
    async () => {
      await gotoHash(page, base, '#/');
      await gotoHash(page, base, storyHash);
      await frame.locator('#trap').click();
      await sleep(300);
      for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
      const inFrame = await page.evaluate(() => document.activeElement?.tagName === 'IFRAME');
      await page.keyboard.press('Escape');
      await sleep(200);
      const stop = await page.evaluate(
        () => document.activeElement?.textContent?.trim() === 'Stop',
      );
      record.nuisances.tabTrap = { focusStayedInFrame: inFrame, escapeReachedStop: stop };
      return `focus stayed in frame: ${inFrame}; Escape reached Stop: ${stop}`;
    },
    { must: false },
  );
  await check(
    'item 12: clipboard after a click (T7, report only)',
    async () => {
      await gotoHash(page, base, '#/');
      await gotoHash(page, base, storyHash);
      await frame.locator('#copy').click();
      await sleep(200);
      let clip = 'not observable in this engine';
      if (engine === 'chromium')
        clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => clip);
      record.nuisances.clipboard = clip;
      return `clipboard: ${clip}`;
    },
    { must: false },
  );
}

async function compatChecks(page, api, engine, check, record) {
  const title = itemTitle(16);
  const frame = frameOf(page, title);
  const schemeOf = async () => {
    const handle = await page.locator(`iframe[title=${JSON.stringify(title)}]`).elementHandle();
    const f = await handle.contentFrame();
    return f.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  };
  const must = engine === 'chromium';
  await check(
    'item 16: honest full document works (storage, cookie and dialog stand-ins, body class)',
    async () => {
      const text = await frame.locator('#r[data-done="1"]').textContent({ timeout: 10_000 });
      record.hostile[16] = { ...(record.hostile[16] ?? {}), text };
      assert(text === 'compat ok', text ?? '');
    },
    { must },
  );
  await check(
    'item 16: native controls follow the app theme in both themes',
    async () => {
      const light = await schemeOf();
      assert(light === 'light', `light theme: color-scheme ${light}`);
      await api('PUT', '/api/settings', { theme: 'dark' });
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
      let dark = '';
      for (let i = 0; i < 20 && dark !== 'dark'; i++) {
        await sleep(100);
        dark = await schemeOf();
      }
      await api('PUT', '/api/settings', { theme: 'light' });
      await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
      assert(dark === 'dark', `dark theme: color-scheme ${dark}`);
      return 'light → dark';
    },
    { must },
  );
}

async function scenarios(page, base, api, engine, check, ws, shot) {
  let storyId = '';
  let story = null;
  const waitStory = async (until, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      story = await api('GET', `/api/stories/${storyId}`);
      if (until(story)) return story;
      await sleep(150);
    }
    throw new Error('story did not reach the expected state');
  };
  await check('M1: create a story from the workspace ask bar', async () => {
    // A clean knowledge profile: the outline (and so chapters 1-2) depends on it.
    await api('POST', '/api/knowledge/reset');
    await gotoHash(page, base, `#/w/${ws.id}`);
    await page.getByRole('radio', { name: 'Story' }).click();
    // M1 scenarios read chapters right away; the warm-up questions are covered by the M2 ones.
    await page.getByRole('checkbox', { name: 'Skip the warm-up questions' }).check();
    const input = page.getByRole('textbox', { name: 'Question' });
    await input.fill(`How does saving data work? (${engine})`);
    await input.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#/s/'), null, { timeout: 15_000 });
    storyId = decodeURIComponent((await page.evaluate(() => location.hash)).split('/')[2]);
    await waitStory((s) => s.chapters[1]?.run.status === 'done');
    await page.locator('[data-block-type]').first().waitFor({ timeout: 15_000 });
    return `story ${storyId}, ${story.chapters.length} chapters`;
  });
  if (!story) return;
  const [ch1, ch2] = story.chapters;
  await check('M1: every block type is visible (chapters 1-2)', async () => {
    const seen = new Set();
    for (const ch of [ch1, ch2]) {
      await gotoHash(page, base, `#/s/${storyId}/ch/${ch.id}`);
      await page.getByRole('heading', { name: ch.title }).waitFor();
      await page.locator('[data-block-type]').first().waitFor();
      for (const t of await page
        .locator('[data-block-type]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-block-type'))))
        seen.add(t);
      await shot(`chapter-${ch === ch1 ? 1 : 2}`);
    }
    const missing = ['prose', 'diagram', 'code', 'snippet', 'html', 'playground'].filter(
      (t) => !seen.has(t),
    );
    assert(!missing.length, `missing: ${missing.join(', ')}`);
    return [...seen].join(', ');
  });
  await check('M1: a playground button changes its caption', async () => {
    const title = ch2.content.blocks.find((b) => b.type === 'playground')?.title;
    assert(title, 'chapter 2 has no playground');
    const caption = frameOf(page, title).locator('#caption');
    const before = await caption.textContent({ timeout: 10_000 });
    await frameOf(page, title).getByRole('button', { name: 'Next' }).click();
    let after = before;
    for (let i = 0; i < 20 && after === before; i++) {
      await sleep(100);
      after = await caption.textContent();
    }
    assert(after !== before, `caption stayed "${before}"`);
    return `"${before}" → "${after}"`;
  });
  await check(
    'L3: a playground 800 px above the reader stays mounted and keeps its state',
    async () => {
      const title = ch2.content.blocks.find((b) => b.type === 'playground')?.title;
      const frames = () => page.locator(`iframe[title=${JSON.stringify(title)}]`).count();
      const caption = await frameOf(page, title).locator('#caption').textContent();
      const moved = await figure(page, title).evaluate((fig) => {
        const reader = fig.closest('.overflow-y-auto');
        // Room below the chapter, so the reader can scroll the frame far out of view.
        const spacer = document.createElement('div');
        spacer.id = 'cs-verify-spacer';
        spacer.style.height = '4000px';
        reader.appendChild(spacer);
        const box = fig.getBoundingClientRect();
        const view = reader.getBoundingClientRect();
        reader.scrollTop += box.bottom - view.top + 800;
        return Math.round(view.top - fig.getBoundingClientRect().bottom);
      });
      await sleep(600);
      const away = await frames();
      await figure(page, title).evaluate((fig) => {
        const reader = fig.closest('.overflow-y-auto');
        fig.scrollIntoView({ block: 'center' });
        document.getElementById('cs-verify-spacer')?.remove();
        return reader.scrollTop;
      });
      await sleep(600);
      const back = await frameOf(page, title).locator('#caption').textContent();
      assert(away === 1, `the frame unmounted ${moved} px above the reader`);
      assert(back === caption, `state lost: "${caption}" → "${back}"`);
      return `${moved} px above: ${away} frame, caption kept ("${back}")`;
    },
  );
  await check('M1: mark a chapter as understood', async () => {
    await gotoHash(page, base, `#/s/${storyId}/ch/${ch1.id}`);
    await page.getByRole('button', { name: 'Mark as understood' }).click();
    await page.getByText(new RegExp(`1 of ${story.chapters.length} understood`)).waitFor();
    await waitStory((s) => Boolean(s.chapters[0].understoodAt));
  });
  await check('M1: ask a follow-up question about a chapter', async () => {
    const question = 'Where is the data written to disk?';
    await gotoHash(page, base, `#/s/${storyId}/ch/${ch1.id}`);
    const input = page.getByPlaceholder('Ask about this chapter…');
    await input.fill(question);
    await input.press('Enter');
    const thread = page.getByRole('region', { name: 'Questions about this chapter' });
    await thread.getByText(question).first().waitFor({ timeout: 15_000 });
    await thread.locator('[data-block-type="prose"]').first().waitFor({ timeout: 15_000 });
    await shot('follow-up');
  });
  await check("M1: profile B can't see profile A's story", async () => {
    const b = await api('POST', '/api/profiles', { name: `Verify B ${engine}` });
    try {
      await page.evaluate((id) => window.localStorage.setItem('codesplainer.profile', id), b.id);
      await page.goto(`${base}/#/s/${storyId}`);
      await page.reload();
      await page.getByText('Story not found').waitFor({ timeout: 10_000 });
      await shot('profile-b');
      await gotoHash(page, base, '#/stories');
      await sleep(500);
      assert((await page.getByText(story.title).count()) === 0, 'listed for profile B');
    } finally {
      await page.evaluate(() => window.localStorage.setItem('codesplainer.profile', 'default'));
      await api('DELETE', `/api/profiles/${b.id}`);
    }
  });
}

// ---- M2: warm-up questions and the knowledge profile (FR-76) ------------------------------------

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function calibrationScenarios(page, ctx, engine, check, shot) {
  const api = (...args) => ctx.api(...args);
  const base = () => ctx.base;
  const { ws } = ctx;
  const card = page.getByRole('region', { name: 'Warm-up questions' });
  const getStory = (id) => api('GET', `/api/stories/${id}`);
  const waitFor = async (what, fn, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const storyIdFromHash = async () =>
    decodeURIComponent((await page.evaluate(() => location.hash)).split('/')[2]);
  async function startStory(question, { skipWarmUp = false } = {}) {
    await gotoHash(page, base(), `#/w/${ws.id}`);
    await page.getByRole('radio', { name: 'Story' }).click();
    const skip = page.getByRole('checkbox', { name: 'Skip the warm-up questions' });
    if (skipWarmUp) await skip.check();
    else await skip.uncheck();
    const input = page.getByRole('textbox', { name: 'Question' });
    await input.fill(`${question} (${engine})`);
    await input.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#/s/'), null, { timeout: 15_000 });
    return storyIdFromHash();
  }
  const knowledge = () => api('GET', '/api/knowledge');
  await api('POST', '/api/knowledge/reset');

  let gapId = '';
  let language = '';
  await check('M2-1: starting a story shows the warm-up questions', async () => {
    gapId = await startStory('How is data saved?');
    await card.getByText(/Question 1 of 2 · Round 1 of up to 3/).waitFor({ timeout: 20_000 });
    language = /How well do you know (.+)\?/.exec(
      (await card.getByRole('heading').first().textContent()) ?? '',
    )?.[1];
    assert(language, 'no language question');
    await shot('m2-calibration');
    return `asked about ${language}`;
  });
  if (!gapId) return;

  await check('M2-2: questions are answered by click and by number keys', async () => {
    await card.getByRole('button', { name: /Never heard of it/ }).click();
    await card.getByText(/Question 2 of 2/).waitFor();
    await page.keyboard.press('1');
    const first = card.getByRole('group').getByRole('button').first();
    assert((await first.getAttribute('aria-pressed')) === 'true', 'key 1 did not toggle option 1');
    await page.keyboard.press('Enter');
    await card.getByText(/Your answers/).waitFor();
    await page.keyboard.press('Shift+Enter');
    await waitFor('answers stored', async () =>
      Boolean((await getStory(gapId)).calibration.rounds[0]?.answers),
    );
  });

  await check('M2-3: "Never heard of it" triggers the drill-down round', async () => {
    await card.getByText(/Round 2 of up to 3/).waitFor({ timeout: 20_000 });
    await card.getByText('Have you worked with modules and imports?').waitFor();
    const s = await getStory(gapId);
    const [r1, r2] = s.calibration.rounds;
    assert(r2.questions[0].parentQuestionId === r1.questions[0].id, 'not a drill-down');
    await card.getByRole('heading').first().click();
    await page.keyboard.press('4');
    await card.getByText(/Your answers/).waitFor();
    await page.keyboard.press('Shift+Enter');
  });

  let expertId = '';
  await check(
    'M2-4: the outline follows the answers (nutshell for a gap, none for "Know it well")',
    async () => {
      const gap = await waitFor('outline (gap)', async () => {
        const s = await getStory(gapId);
        return s.outline.run?.status === 'done' ? s : null;
      });
      assert(
        gap.chapters[0].title === `${language} in a nutshell`,
        `first: ${gap.chapters[0].title}`,
      );
      await page
        .getByRole('navigation', { name: 'Chapters' })
        .getByText(`${language} in a nutshell`)
        .waitFor({ timeout: 15_000 });
      await shot('m2-nutshell');
      await api('POST', '/api/knowledge/reset');
      expertId = await startStory('How do the parts work together?');
      await card.getByRole('button', { name: /Know it well/ }).waitFor({ timeout: 20_000 });
      await card.getByRole('button', { name: /Know it well/ }).click();
      await page.keyboard.press('s');
      await page.keyboard.press('Shift+Enter');
      const expert = await waitFor('outline (expert)', async () => {
        const s = await getStory(expertId);
        return s.outline.run?.status === 'done' ? s : null;
      });
      assert(!expert.chapters.some((c) => /nutshell/.test(c.title)), 'nutshell chapter present');
      assert(
        expert.assumptions.some(
          (a) => a.scope === 'story' && a.label === language && a.treatment === 'skipped',
        ),
        'language not assumed',
      );
      return `${gap.chapters.length} vs ${expert.chapters.length} chapters`;
    },
  );

  await check(
    'M2-8: assumed-knowledge chips on the outline and the chapter; inferred looks different',
    async () => {
      const s = await waitFor('chapter 1', async () => {
        const v = await getStory(expertId);
        return v.chapters[0]?.content ? v : null;
      });
      await gotoHash(page, base(), `#/s/${expertId}/ch/${s.chapters[0].id}`);
      const rail = page.getByRole('group', { name: 'Prerequisites' });
      const backed = rail.locator('[data-class="backed"]').first();
      const inferred = rail.locator('[data-class="inferred"]').first();
      await backed.waitFor({ timeout: 15_000 });
      await inferred.waitFor({ timeout: 15_000 });
      const style = (l) => l.evaluate((el) => getComputedStyle(el).borderStyle);
      const [b, i] = [await style(backed), await style(inferred)];
      assert(b !== i, `same border style ${b}`);
      await page
        .getByRole('group', { name: 'Assumed knowledge' })
        .locator('button[data-class]')
        .first()
        .waitFor();
      await shot('m2-chips');
      return `backed ${b}, inferred ${i}`;
    },
  );

  await check(
    'M2-9: "I don\'t actually know this" on a done chapter adds a catch-up with content',
    async () => {
      const chip = page
        .getByRole('group', { name: 'Assumed knowledge' })
        .getByRole('button', { name: /Git/ })
        .first();
      await chip.click();
      await page.getByRole('menuitem', { name: 'Never heard of it' }).click();
      const section = page.getByRole('region', { name: 'Catch-up: Git' });
      await section.locator('[data-block-type="prose"]').first().waitFor({ timeout: 20_000 });
      await shot('m2-catch-up');
    },
  );

  await check(
    'M2-10: mid-story questions on chapter 3 show "Needs your input" and continue',
    async () => {
      const s = await getStory(expertId);
      const ch3 = s.chapters[2];
      await gotoHash(page, base(), `#/s/${expertId}/ch/${ch3.id}`);
      const asking = page.getByRole('region', { name: 'Questions before this chapter' });
      await asking.waitFor({ timeout: 20_000 });
      await page
        .getByRole('navigation', { name: 'Chapters' })
        .getByText('Needs your input')
        .waitFor();
      await shot('m2-needs-input');
      await asking.getByRole('heading').first().click();
      await page.keyboard.press('3');
      await asking.getByText(/Your answers/).waitFor();
      await page.keyboard.press('Shift+Enter');
      await waitFor('chapter 3 content', async () =>
        Boolean((await getStory(expertId)).chapters[2].content),
      );
      await page.getByRole('heading', { name: ch3.title }).waitFor();
      await page.locator('[data-block-type="prose"]').first().waitFor({ timeout: 15_000 });
    },
  );

  await check('M2-5: "Skip, just explain" starts the outline right away', async () => {
    const id = await startStory('What does the entry point do?');
    await card.getByRole('button', { name: 'Skip, just explain' }).click({ timeout: 20_000 });
    const s = await waitFor('outline', async () => {
      const v = await getStory(id);
      return v.phase !== 'calibrating' ? v : null;
    });
    assert(s.calibration.skipped, 'not marked skipped');
    const planned = await waitFor('chapters', async () => {
      const v = await getStory(id);
      return v.chapters.length ? v : null;
    });
    await page
      .getByRole('heading', { name: planned.chapters[0].title })
      .waitFor({ timeout: 20_000 });
  });

  await check('M2-6: knowledge.json is in the data dir and survives a server restart', async () => {
    const file = join(ctx.dataDir, 'profiles', 'default', 'knowledge.json');
    const before = (await knowledge()).entries.map((e) => `${e.key}:${e.level}:${e.status}`).sort();
    assert(before.length, 'profile is empty');
    await ctx.restart();
    assert(existsSync(file), `${file} missing`);
    await page.goto(`${ctx.base}/#/knowledge`);
    await page.getByRole('list', { name: 'Knowledge entries' }).waitFor({ timeout: 15_000 });
    const after = (await knowledge()).entries.map((e) => `${e.key}:${e.level}:${e.status}`).sort();
    assert(JSON.stringify(before) === JSON.stringify(after), 'entries changed');
    const rows = await page
      .getByRole('list', { name: 'Knowledge entries' })
      .getByRole('listitem')
      .count();
    assert(rows === after.length, `${rows} rows for ${after.length} entries`);
    return `${after.length} entries`;
  });

  await check('M2-7: the profile view edits: level, confirm, delete, add, reset', async () => {
    await gotoHash(page, base(), '#/knowledge');
    const list = page.getByRole('list', { name: 'Knowledge entries' });
    await list.waitFor();
    const entry = async (key) => (await knowledge()).entries.find((e) => e.key === key);
    // Confirm an inferred entry: "Mark as understood" adds the chapter's concepts as inferred.
    const story = await waitFor('chapter 2', async () => {
      const v = await getStory(expertId);
      return v.chapters[1]?.content && v.chapters[1].run.status === 'done' ? v : null;
    });
    await api('PATCH', `/api/stories/${expertId}/chapters/${story.chapters[1].id}`, {
      understood: true,
    });
    const inferred = await waitFor('an inferred entry', async () =>
      (await knowledge()).entries.find((e) => e.status === 'inferred'),
    );
    await list
      .getByRole('listitem', { name: new RegExp(`^${escapeRe(inferred.label)}:`) })
      .waitFor();
    const row = (label) => list.getByRole('listitem', { name: new RegExp(`^${escapeRe(label)}:`) });
    await row(inferred.label).getByRole('button', { name: 'Confirm' }).click();
    await waitFor('confirmed', async () => (await entry(inferred.key))?.status === 'confirmed');
    // Change the level of another entry.
    const lang = (await knowledge()).entries.find((e) => e.label === language);
    await row(lang.label).getByRole('radio', { name: 'Know the idea' }).click();
    await waitFor('level', async () => (await entry(lang.key))?.level === 'idea');
    // Add, then delete.
    await page.getByRole('textbox', { name: 'Concept', exact: true }).fill('Closures');
    await page.getByRole('combobox', { name: 'Level', exact: true }).selectOption('expert');
    await page.getByRole('button', { name: 'Add' }).click();
    await row('Closures').waitFor();
    await row('Closures').getByRole('button', { name: 'Delete Closures' }).click();
    await waitFor('deleted', async () => !(await entry('closures')));
    await shot('m2-knowledge');
    // Reset after the danger confirmation.
    await page.getByRole('button', { name: 'Reset profile' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click();
    await page.getByText('Nothing here yet').waitFor();
    assert((await knowledge()).entries.length === 0, 'not empty');
  });
}

// ---- M3: control questions ----------------------------------------------------------------------

/** The Demo provider's order question, in the correct order. */
const MOCK_ORDER = [
  'The entry file is loaded',
  'Its imports are loaded first',
  'The imported modules run their top-level code',
  'The entry file runs its own code',
];

async function quizScenarios(page, ctx, engine, check, shot) {
  const api = (...args) => ctx.api(...args);
  const base = () => ctx.base;
  const { ws } = ctx;
  const waitFor = async (what, fn, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  await api('POST', '/api/knowledge/reset');
  const created = await api('POST', '/api/stories', {
    workspaceId: ws.id,
    question: `How do the parts fit together? (${engine} quiz)`,
    calibrate: false,
    provider: 'mock',
  });
  const story = await waitFor('chapter 1', async () => {
    const s = await api('GET', `/api/stories/${created.id}`);
    return s.chapters[0]?.run.status === 'done' ? s : null;
  });
  const ch = story.chapters[0];
  const panel = page.getByRole('region', { name: 'Check your understanding' }).last();
  const question = (n) => panel.getByRole('region', { name: `Quiz 1, question ${n}` });
  let started = false;
  await check(
    'M3-1: "Test my understanding" writes a quiz; a typed question is graded',
    async () => {
      await gotoHash(page, base(), `#/s/${story.id}/ch/${ch.id}`);
      await page.getByRole('button', { name: 'Test my understanding' }).click();
      await question(2).waitFor({ timeout: 20_000 });
      started = true;
      // Put the order question into the right order with the Move buttons.
      const q2 = question(2);
      for (let target = 0; target < MOCK_ORDER.length; target++) {
        for (let guard = 0; guard < 8; guard++) {
          const labels = await q2
            .getByRole('listitem')
            .evaluateAll((els) =>
              els.map((e) => e.getAttribute('aria-label').replace(/^\d+\. /, '')),
            );
          const at = labels.indexOf(MOCK_ORDER[target]);
          if (at === target) break;
          await q2.getByRole('button', { name: `Move “${MOCK_ORDER[target]}” up` }).click();
        }
      }
      await q2.getByRole('button', { name: 'Check answer' }).click();
      await q2
        .getByRole('status')
        .getByText('Correct', { exact: true })
        .waitFor({ timeout: 10_000 });
      await shot('m3-typed');
      return 'order question correct';
    },
  );
  if (!started) return;
  await check(
    'M3-2: the interactive widget reports its value; Check answer grades it',
    async () => {
      const diagram = ch.content.blocks.find((b) => b.type === 'diagram');
      const parts = diagram.spec.nodes.length;
      const q3 = question(3);
      await q3.scrollIntoViewIfNeeded();
      const frame = q3.frameLocator('iframe[title="Count the parts"]');
      // Keyboard like a learner: Home, then one step right per part.
      const slider = frame.locator('#s');
      await slider.focus({ timeout: 15_000 });
      await slider.press('Home');
      for (let i = 0; i < parts; i++) await slider.press('ArrowRight');
      await q3.getByText(`Your answer: ${parts}`).waitFor({ timeout: 10_000 });
      await q3.getByRole('button', { name: 'Check answer' }).click();
      await q3
        .getByRole('status')
        .getByText('Correct', { exact: true })
        .waitFor({ timeout: 10_000 });
      await shot('m3-widget');
      return `slider set to ${parts}`;
    },
  );
  await check(
    'M3-3: a wrong answer offers re-explain; "Re-explain differently" adds a catch-up',
    async () => {
      const diagram = ch.content.blocks.find((b) => b.type === 'diagram');
      const degree = new Map(diagram.spec.nodes.map((n) => [n.id, 0]));
      for (const e of diagram.spec.edges) {
        degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
        degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
      }
      const correct = [...diagram.spec.nodes].sort(
        (a, b) =>
          (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.label.localeCompare(b.label),
      )[0].label;
      const q1 = question(1);
      const wrong = (
        await q1
          .getByRole('radio')
          .evaluateAll((els) => els.map((e) => e.closest('label').textContent.trim()))
      ).find((l) => l !== correct);
      await q1.getByLabel(wrong, { exact: true }).check();
      await q1.getByRole('button', { name: 'Check answer' }).click();
      await q1.getByText('Do you want this re-explained?').waitFor({ timeout: 10_000 });
      await q1.getByRole('button', { name: 'Re-explain differently' }).click();
      const catchUp = page.locator('section[aria-label^="Catch-up"]').last();
      // The new catch-up is scrolled into the reader's viewport and focused right away.
      await page.waitForFunction(
        () => document.activeElement?.closest('section[id^="catchup-"]') !== null,
        null,
        { timeout: 10_000 },
      );
      await sleep(800);
      const inView = await catchUp.evaluate((el) => {
        const reader = el.closest('.overflow-y-auto') ?? document.documentElement;
        const box = el.getBoundingClientRect();
        const view = reader.getBoundingClientRect();
        return {
          top: box.top - view.top,
          height: view.height,
          focused: document.activeElement === el,
          pageScroll: document.scrollingElement.scrollTop,
        };
      });
      assert(inView.focused, 'the catch-up section is not focused');
      // Only the reader scrolls: the page itself (and so the app header) stays put.
      assert(inView.pageScroll === 0, `the page scrolled by ${inView.pageScroll} px`);
      assert(
        inView.top >= -2 && inView.top < inView.height,
        `the catch-up is outside the viewport (top ${inView.top}, viewport ${inView.height})`,
      );
      await q1.getByText(/Re-explanation added above/).waitFor({ timeout: 10_000 });
      await catchUp.locator('[data-block-type="prose"]').first().waitFor({ timeout: 20_000 });
      await shot('m3-reexplain');
      return `picked "${wrong}" (correct: "${correct}"); catch-up focused at ${Math.round(inView.top)} px`;
    },
  );
}

// ---- M4: general (non-code) stories -------------------------------------------------------------
const GENERAL_LABEL = "From the agent's general knowledge, not verified against sources";
async function generalScenarios(page, ctx, engine, check, shot) {
  const { api } = ctx;
  const base = () => ctx.base;
  let story = null;
  const waitStory = async (id, until, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const s = await api('GET', `/api/stories/${id}`);
      if (until(s)) return s;
      await sleep(150);
    }
    throw new Error('story did not reach the expected state');
  };
  await check('M4-1: "Learn anything" on the home screen starts a general story', async () => {
    await api('POST', '/api/knowledge/reset');
    await gotoHash(page, base(), '#/');
    const learn = page.getByRole('region', { name: 'Learn anything' });
    await learn.waitFor({ timeout: 15_000 });
    await learn.getByRole('checkbox', { name: 'Skip the warm-up questions' }).check();
    const input = learn.getByRole('textbox', { name: 'Question' });
    await input.fill('How does a jet engine work?');
    await input.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#/s/'), null, { timeout: 15_000 });
    const id = decodeURIComponent((await page.evaluate(() => location.hash)).split('/')[2]);
    story = await waitStory(id, (s) => s.chapters[1]?.run.status === 'done');
    assert(story.kind === 'general' && story.workspaceId === null, 'not a general story');
    await page.getByText(GENERAL_LABEL).waitFor({ timeout: 10_000 });
    return `story ${id}: ${story.chapters.map((c) => c.title).join(' / ')}`;
  });
  if (!story) return;
  const [ch1, ch2] = story.chapters;
  await check('M4-2: general chapters show a visualisation and a playground, no code', async () => {
    const seen = new Set();
    for (const ch of [ch1, ch2]) {
      await gotoHash(page, base(), `#/s/${story.id}/ch/${ch.id}`);
      await page.getByRole('heading', { name: ch.title }).waitFor();
      await page.locator('[data-block-type]').first().waitFor();
      for (const t of await page
        .locator('[data-block-type]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-block-type'))))
        seen.add(t);
      await shot(`m4-chapter-${ch === ch1 ? 1 : 2}`);
    }
    for (const t of ['prose', 'html', 'playground'])
      assert(seen.has(t), `missing ${t} (seen: ${[...seen].join(', ')})`);
    assert(!seen.has('code'), 'a general story shows a code block');
    return [...seen].join(', ');
  });
  await check('M4-3: the slider playground changes its caption', async () => {
    await gotoHash(page, base(), `#/s/${story.id}/ch/${ch1.id}`);
    const title = ch1.content.blocks.find((b) => b.type === 'playground')?.title;
    assert(title, 'chapter 1 has no playground');
    const frame = frameOf(page, title);
    const caption = frame.locator('#caption');
    const before = await caption.textContent({ timeout: 10_000 });
    const slider = frame.locator('#amount');
    await slider.focus({ timeout: 10_000 });
    await slider.press('ArrowRight');
    let after = before;
    for (let i = 0; i < 20 && after === before; i++) {
      await sleep(100);
      after = await caption.textContent();
    }
    assert(after !== before, `caption stayed "${before}"`);
    await shot('m4-playground');
    return `"${before}" → "${after}"`;
  });
  await check('M4-4: the stories screen lists it under "General stories"', async () => {
    await gotoHash(page, base(), '#/stories');
    const group = page.getByRole('region', { name: 'General stories' });
    await group.getByText(story.title).first().waitFor({ timeout: 10_000 });
  });
  await check(
    'language: an ambiguous question asks first; key 1 answers; the header shows the choice',
    async () => {
      await gotoHash(page, base(), '#/');
      const learn = page.getByRole('region', { name: 'Learn anything' });
      await learn.waitFor({ timeout: 15_000 });
      await learn.getByRole('checkbox', { name: 'Skip the warm-up questions' }).uncheck();
      const input = learn.getByRole('textbox', { name: 'Question' });
      await input.fill('Explain TCP in Czech');
      await input.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/s/'), null, {
        timeout: 15_000,
      });
      const id = decodeURIComponent((await page.evaluate(() => location.hash)).split('/')[2]);
      const card = page.getByRole('region', { name: 'Answer language question' });
      await card.getByText('Which language should I answer in?').waitFor({ timeout: 10_000 });
      const waiting = await api('GET', `/api/stories/${id}`);
      assert(waiting.calibration.rounds[0]?.run.status === 'queued', 'round 1 did not wait');
      await page.keyboard.press('1');
      await page.getByRole('region', { name: 'Warm-up questions' }).waitFor({ timeout: 15_000 });
      const s = await api('GET', `/api/stories/${id}`);
      assert(s.language?.explicit === 'Czech', `language ${JSON.stringify(s.language)}`);
      await page
        .getByRole('button', { name: /Answer language: Czech \(you chose it\)/ })
        .waitFor({ timeout: 10_000 });
      await shot('language-question');
      return 'asked, answered with key 1, warm-up round 1 followed, header shows Czech';
    },
  );
}

// ---- polish: long chip labels, skipped questions, answer language, code panel scope -----------

const LONG_LABEL = 'Wärmeübertragung zwischen heißen und kalten Flüssigkeiten';
const SKIPPED_NOTICE = "One question couldn't be used and was skipped.";
const CZECH_ANSWER = 'Protože proces mění vstup, změna na vstupu způsobí změnu na výstupu.';

async function polishScenarios(page, ctx, engine, check, shot) {
  const api = (...args) => ctx.api(...args);
  const base = () => ctx.base;
  const { ws } = ctx;
  const waitStory = async (id, until, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const s = await api('GET', `/api/stories/${id}`);
      if (until(s)) return s;
      await sleep(150);
    }
    throw new Error('story did not reach the expected state');
  };
  await api('POST', '/api/knowledge/reset');
  const created = await api('POST', '/api/stories', {
    question: `How does a heat pump work? (${engine}) [demo: broken quiz, long labels]`,
    calibrate: false,
    provider: 'mock',
  });
  const story = await waitStory(created.id, (s) => s.chapters[0]?.run.status === 'done');
  const ch = story.chapters[0];
  await check(
    'polish-3: a long German chip label is cut at a word boundary, full label as tooltip',
    async () => {
      await gotoHash(page, base(), `#/s/${story.id}/ch/${ch.id}`);
      const chip = page
        .getByRole('group', { name: 'Assumed knowledge' })
        .locator(`button[title*=${JSON.stringify(LONG_LABEL)}]`)
        .first();
      await chip.waitFor({ timeout: 15_000 });
      const shown = (await chip.locator('span').first().textContent()) ?? '';
      const aria = (await chip.getAttribute('aria-label')) ?? '';
      assert(aria.includes(LONG_LABEL), `aria-label: ${aria}`);
      assert(!shown.includes(LONG_LABEL), `shown in full: ${shown}`);
      const cut = /Wärme[^…]*(?=…)/.exec(shown)?.[0];
      assert(cut, `no shortened label in "${shown}"`);
      assert(
        LONG_LABEL.startsWith(cut) && LONG_LABEL[cut.length] === ' ',
        `"${cut}" is not cut at a word boundary`,
      );
      await chip.hover();
      await shot('polish-long-chip');
      return `shown "${shown}"`;
    },
  );
  const panel = page.getByRole('region', { name: 'Check your understanding' }).first();
  let quizzed = false;
  await check(
    'polish-2: a dropped quiz question shows a friendly notice, no technical text',
    async () => {
      await gotoHash(page, base(), `#/s/${story.id}/ch/${ch.id}`);
      await page.getByRole('button', { name: 'Test my understanding' }).click();
      await page.getByRole('region', { name: 'Quiz 1, question 2' }).waitFor({ timeout: 20_000 });
      quizzed = true;
      await panel.getByText(SKIPPED_NOTICE).waitFor({ timeout: 10_000 });
      const visible = await panel.evaluate((el) => el.innerText);
      const all = (await panel.textContent()) ?? '';
      assert(!all.includes('Demo broken question'), 'the dropped question is in the page');
      for (const t of ['correct option is missing', 'Question 1:', 'JSON', 'schema'])
        assert(!visible.includes(t), `visible technical text: ${t}`);
      const s = await api('GET', `/api/stories/${story.id}`);
      const quiz = s.chapters[0].quizzes[0];
      assert(quiz.skipped === 1 && quiz.questions.length === 2, JSON.stringify(quiz.skipped));
      await shot('polish-skipped');
      await panel.getByRole('button', { name: 'Add another question' }).click();
      await page
        .getByText(
          'Quick check: what is the best way to really understand this part of the chapter?',
        )
        .waitFor({ timeout: 20_000 });
      await page.getByText(SKIPPED_NOTICE).waitFor();
      assert(
        (await page.getByRole('button', { name: 'Add another question' }).count()) === 0,
        'Add another question still offered',
      );
      return 'notice shown, technical details collapsed, one extra question added';
    },
  );
  if (quizzed)
    await check(
      'polish-1: a Czech free-text answer in an English story: no switch, no card, English feedback',
      async () => {
        const q1 = page.getByRole('region', { name: 'Quiz 1, question 1' });
        await q1
          .getByRole('textbox', { name: 'Quiz 1, question 1: your answer' })
          .fill(CZECH_ANSWER);
        await q1.getByRole('button', { name: 'Check answer' }).click();
        const status = q1.getByRole('status').filter({ hasText: 'Partly there' });
        await status.waitFor({ timeout: 15_000 });
        const feedback = (await status.textContent()) ?? '';
        assert(/Think about what happens/.test(feedback), `feedback: ${feedback}`);
        await sleep(500);
        const s = await api('GET', `/api/stories/${story.id}`);
        assert(s.language?.detected === 'English', `language ${JSON.stringify(s.language)}`);
        assert(!s.language?.switched && !s.language?.question, 'switched or asked');
        assert(
          (await page.getByRole('region', { name: 'Answer language question' }).count()) === 0,
          'a language card is shown',
        );
        await page.getByRole('button', { name: /^Answer language: English/ }).waitFor();
        await shot('polish-czech-answer');
        return `feedback "${feedback.trim().slice(0, 80)}", language stays English`;
      },
    );
  await check(
    'polish-4: the code panel is closed in a workspace-less story and back in the code story',
    async () => {
      const code = await api('POST', '/api/stories', {
        workspaceId: ws.id,
        question: `Where does the program start? (${engine} code panel)`,
        calibrate: false,
        provider: 'mock',
      });
      const s = await waitStory(code.id, (v) => v.chapters[1]?.run.status === 'done');
      const codeHash = `#/s/${s.id}/ch/${s.chapters[1].id}`;
      const aside = page.getByRole('complementary', { name: 'Code', exact: true });
      await gotoHash(page, base(), codeHash);
      await page.getByRole('button', { name: 'Open in code panel' }).first().click();
      await aside.waitFor({ timeout: 15_000 });
      await gotoHash(page, base(), `#/s/${story.id}/ch/${ch.id}`);
      await page.getByRole('heading', { name: ch.title }).waitFor({ timeout: 10_000 });
      await sleep(400);
      assert((await aside.count()) === 0, 'the code panel shows in a general story');
      await shot('polish-general-no-code');
      await gotoHash(page, base(), codeHash);
      await aside.waitFor({ timeout: 10_000 });
      return 'shown → hidden in the general story → shown again';
    },
  );
}

// ---- main ---------------------------------------------------------------------------------------

if (!existsSync(SERVER_ENTRY) || !existsSync(join(dirname(SERVER_ENTRY), 'public', 'index.html')))
  await notRun('no build (run "npm run build" first)');
const pw = await loadPlaywright();
const dataDir = await mkdtemp(join(tmpdir(), 'cs-verify-data-'));
const project = await mkdtemp(join(tmpdir(), 'cs-verify-proj-'));
await mkdir(join(project, 'src', 'db'), { recursive: true });
await writeFile(join(project, 'package.json'), '{ "name": "verify-proj", "version": "1.0.0" }\n');
await writeFile(join(project, 'README.md'), '# Verify\n');
await writeFile(
  join(project, 'src', 'app.ts'),
  "import { save } from './db/store';\n\nexport function main(): void {\n  save();\n}\n",
);
await writeFile(
  join(project, 'src', 'db', 'store.ts'),
  "import { writeFileSync } from 'node:fs';\n\nexport function save(): boolean {\n  writeFileSync('data.json', '{}');\n  return true;\n}\n",
);
let server;
try {
  server = await startServer(dataDir);
  const api = apiClient(server.base);
  await api('PUT', '/api/settings', { defaultProvider: 'mock', theme: 'light' });
  const ws = await api('POST', '/api/workspaces', { folders: [project], name: 'Verify' });
  const exported = {
    name: ws.name,
    folders: ws.folders.map((f) => ({ alias: f.alias, path: f.path })),
  };
  const gate = await api('POST', '/api/import', {
    data: gateStoryExport(exported),
    workspaceId: ws.id,
  });
  const imported = await api('POST', '/api/import', {
    data: hostileStoryExport(exported),
    workspaceId: ws.id,
  });
  const hostile = await api('GET', `/api/stories/${imported.stories[0].id}`);
  const gateStory = await api('GET', `/api/stories/${gate.stories[0].id}`);
  const ctx = {
    base: server.base,
    api,
    dataDir,
    gateId: gate.stories[0].id,
    /**
     * The gate story's chapters (ids change on import). Gate (a) names its chapter: the story
     * opens at its current chapter, which an earlier engine's gate (c) left on the errors chapter.
     */
    gateChapter: gateStory.chapters[0].id,
    /** The gate story's chapter with the script-error frames. */
    gateErrorsChapter: gateStory.chapters[1].id,
    hostile,
    ws,
    /** Stop the server (graceful) and start a new one on the same data dir. */
    async restart() {
      const old = server.child;
      const exited = new Promise((r) => old.once('exit', r));
      old.kill('SIGTERM');
      await exited;
      server = await startServer(dataDir);
      ctx.base = server.base;
      ctx.api = apiClient(server.base);
    },
  };
  await mkdir(OUT, { recursive: true });
  for (const engine of BROWSERS) await runEngine(pw, engine, ctx);
  results.status = results.failures.length ? 'failed' : 'passed';
} catch (err) {
  results.status = 'failed';
  results.failures.push(err instanceof Error ? (err.stack ?? err.message) : String(err));
  console.error(err);
} finally {
  // Wait for the graceful shutdown (it flushes stores) before removing the data dir.
  const child = server?.child;
  if (child && child.exitCode === null) {
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await Promise.race([exited, sleep(10_000)]);
  }
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5 }).catch((e) =>
    console.error(`Could not remove ${dataDir}: ${e.message}`),
  );
  await rm(project, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  await writeResults();
}
console.log(`\n${results.status.toUpperCase()}: results in ${RESULTS}`);
for (const f of results.failures) console.log(`  - ${f}`);
process.exit(results.status === 'passed' ? 0 : 1);
