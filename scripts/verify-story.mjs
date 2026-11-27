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
 *      caption, mark understood, follow-up, profile B can't see profile A's story.
 * Results and screenshots go to .agents/tasks/story-mode/verification/ (results-M1.json).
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
  itemTitle,
} from './verify-story/hostile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.agents', 'tasks', 'story-mode', 'verification');
const RESULTS = join(OUT, 'results-M1.json');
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
  const { base, api, gateId, hostile, ws } = ctx;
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
        await gotoHash(page, base, `#/s/${gateId}`);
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
    await gotoHash(page, base, `#/w/${ws.id}`);
    await page.getByRole('radio', { name: 'Story' }).click();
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
  const ctx = { base: server.base, api, gateId: gate.stories[0].id, hostile, ws };
  await mkdir(OUT, { recursive: true });
  for (const engine of BROWSERS) await runEngine(pw, engine, ctx);
  results.status = results.failures.length ? 'failed' : 'passed';
} catch (err) {
  results.status = 'failed';
  results.failures.push(err instanceof Error ? (err.stack ?? err.message) : String(err));
  console.error(err);
} finally {
  server?.child.kill();
  await rm(dataDir, { recursive: true, force: true });
  await rm(project, { recursive: true, force: true });
  await writeResults();
}
console.log(`\n${results.status.toUpperCase()}: results in ${RESULTS}`);
for (const f of results.failures) console.log(`  - ${f}`);
process.exit(results.status === 'passed' ? 0 : 1);
