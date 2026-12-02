/**
 * Kiro CLI over ACP (`kiro-cli acp --agent codesplainer`).
 *
 * Kiro discovers workspace agents from the *process* cwd (`.kiro/agents/*.json`), so we keep a
 * private agent home under the data dir with a read-only agent (tools read/grep/glob, all
 * pre-approved, no MCP servers), spawn kiro-cli there and point session/new at the workspace.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PROVIDER_LABELS,
  type ProviderModel,
  type Settings,
  type Usage,
} from '@codesplainer/shared';
import { runAcpGeneration } from '../acp/runner';
import { acceptsImages, AcpClient, acpModels } from '../acp/client';
import type { ProviderContext, ProviderFactory } from '../context';
import { binaryKey, locateBinary, runProbe, type BinarySpec } from '../detect';
import { SYSTEM_PROMPT } from '../prompt';
import {
  AgentError,
  type AgentRunRequest,
  type AgentRunResult,
  type DetectedProvider,
} from '../types';
import {
  asNumber,
  childEnv,
  clip,
  ensureFolder,
  errorMessage,
  isObject,
  toAgentError,
  TtlCache,
} from '../util';

export const KIRO_AGENT_NAME = 'codesplainer';
/** Second managed agent for story runs, so concurrent diagram and story runs never rewrite each other's instructions. */
export const KIRO_STORY_AGENT_NAME = 'codesplainer-story';
const KIRO_TOOLS = ['read', 'grep', 'glob'];
const MODELS_TTL_MS = 60 * 60 * 1000;
const MODELS_PROBE_TIMEOUT_MS = 20_000;
const HELP_TIMEOUT_MS = 5_000;

const SPEC: BinarySpec = {
  names: ['kiro-cli'],
  extraPaths: ['/Applications/Kiro CLI.app/Contents/MacOS/kiro-cli'],
};

/** `images` comes from the ACP handshake (initialize → promptCapabilities.image). */
const CAPABILITIES = {
  fork: false,
  structuredOutput: false,
  cost: false,
  streaming: true,
  images: false,
};

const UNSUPPORTED_RE = /UnsupportedClientVersionException|no longer supported/i;

/**
 * The Kiro service rejects an outdated CLI at the first prompt (initialize and session/new still
 * work). Built from the version only (no model text), with code 'unavailable', so quiz and grading
 * runs show it unmasked and the registry re-detects the provider.
 */
export function unsupportedKiroError(version: string | undefined): AgentError {
  return new AgentError(
    'unavailable',
    `Kiro CLI${version ? ` ${version}` : ''} is no longer supported by the Kiro service. Update it with "kiro-cli update", then press Re-detect in Settings → Providers.`,
  );
}
const DESCRIPTION = 'Kiro CLI over the Agent Client Protocol, limited to read, grep and glob.';

/** The arguments that select the engine honouring the read-only agent, or why there is none. */
export type KiroEngine =
  | { ok: true; args: string[] }
  | {
      ok: false;
      reason: string;
      /** A failed check (not a verdict about this CLI). */ retry?: true;
    };

const kiroName = (version: string | undefined) => `Kiro CLI${version ? ` ${version}` : ''}`;
const USE_ANOTHER =
  'Install a Kiro CLI that supports "kiro-cli acp --agent-engine v2" and press Re-detect, or use another provider.';

/**
 * Which engine runs the managed read-only agent, from `kiro-cli acp --help`. Codesplainer selects
 * it with `--agent`, which only the v2 engine reads on 3.x: a CLI with engines but without v2, or
 * without `--agent`, is unsupported (never another engine, which could ignore the agent's tool
 * limits). A CLI without engines (before 3.x) has one engine, which reads `--agent`.
 */
export function kiroEngineArgs(help: string, version?: string): KiroEngine {
  if (!/--agent\b(?!-)/.test(help))
    return {
      ok: false,
      reason: `${kiroName(version)} can't select an agent (kiro-cli acp has no --agent option), and Codesplainer runs Kiro only with its read-only agent (read, grep and glob). ${USE_ANOTHER}`,
    };
  const at = help.search(/--agent-engine\b/);
  if (at < 0) return { ok: true, args: [] };
  const rest = help.slice(at + '--agent-engine'.length);
  const next = rest.search(/\n\s*-{1,2}[a-z]/i);
  const section = next < 0 ? rest : rest.slice(0, next);
  if (/\bv2\b/.test(section)) return { ok: true, args: ['--agent-engine', 'v2'] };
  return {
    ok: false,
    reason: `${kiroName(version)} has no v2 agent engine. Codesplainer needs it: only the v2 engine applies Codesplainer's read-only agent (read, grep and glob). ${USE_ANOTHER}`,
  };
}

interface ModelsProbe {
  models: ProviderModel[];
  currentModelId?: string;
  /** The agent accepts image content blocks. */
  images?: boolean;
  error?: string;
  auth?: boolean;
}

/** Kiro agent config for Codesplainer (read-only tools, everything pre-approved, no MCP). */
export function kiroAgentConfig(name: string, system: string): Record<string, unknown> {
  const what = name === KIRO_STORY_AGENT_NAME ? 'story' : 'diagram';
  return {
    name,
    description: `Codesplainer ${what} agent (read-only). Managed by Codesplainer; edits are overwritten.`,
    prompt: system,
    mcpServers: {},
    tools: KIRO_TOOLS,
    toolAliases: {},
    allowedTools: KIRO_TOOLS,
    resources: [],
    hooks: {},
    toolsSettings: {},
    includeMcpJson: false,
    model: null,
  };
}

export const createKiroProvider: ProviderFactory = (ctx: ProviderContext) => {
  const kiroHome = join(ctx.dataDir, 'kiro-home');
  const agentDir = join(kiroHome, '.kiro', 'agents');
  const modelsFile = join(ctx.dataDir, 'cache', 'kiro-models.json');
  const modelCache = new TtlCache<ModelsProbe>(MODELS_TTL_MS);
  const engineCache = new TtlCache<KiroEngine>(MODELS_TTL_MS);
  let engineLogged = false;
  let writes: Promise<unknown> = Promise.resolve();

  /** Write (or refresh) an agent config when its content changed. Serialized, atomic via rename. */
  function ensureAgent(name: string, system: string): Promise<void> {
    const content = `${JSON.stringify(kiroAgentConfig(name, system), null, 2)}\n`;
    const agentFile = join(agentDir, `${name}.json`);
    const task = writes.then(async () => {
      const current = await readFile(agentFile, 'utf8').catch(() => '');
      if (current === content) return;
      await mkdir(agentDir, { recursive: true });
      const tmp = `${agentFile}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, content, 'utf8');
      await rename(tmp, agentFile);
    });
    writes = task.catch(() => undefined);
    return task;
  }

  const locate = (settings: Settings, refresh: boolean) =>
    locateBinary(SPEC, {
      override: settings.providers.kiro.command,
      homeDir: ctx.homeDir,
      refresh,
      tracker: ctx.tracker,
    });

  /**
   * `--agent-engine v2` when this kiro-cli has engines (3.x): `--agent` and `--model` are v2-only
   * and would pick v2 silently, so the choice is made visible. Older CLIs get nothing; a CLI
   * without a v2 engine is unsupported (`kiroEngineArgs`). A failed --help is retried next time.
   */
  function engineArgs(command: string, version?: string, refresh = false): Promise<KiroEngine> {
    return binaryKey(command).then((key) =>
      engineCache.get(
        key,
        async (): Promise<KiroEngine> => {
          const help = await runProbe(command, ['acp', '--help'], {
            timeoutMs: HELP_TIMEOUT_MS,
            tracker: ctx.tracker,
            env: childEnv(),
          });
          if (!help.ok && !help.output)
            return {
              ok: false,
              retry: true,
              reason: `Could not check which agent engines ${kiroName(version)} has ("kiro-cli acp --help" failed${help.error ? `: ${clip(help.error, 120)}` : ''}). Press Re-detect in Settings → Providers.`,
            };
          const engine = kiroEngineArgs(help.output, version);
          if (engine.ok && engine.args.length && !engineLogged) {
            engineLogged = true;
            ctx.log?.info(
              'Kiro CLI: using --agent-engine v2 (the managed read-only agent configs need the v2 engine).',
            );
          }
          return engine;
        },
        refresh,
        (engine) => engine.ok || !engine.retry,
      ),
    );
  }

  /** initialize + session/new in a scratch dir, then kill: lists models without using credits. */
  async function probeModels(command: string): Promise<ModelsProbe> {
    await ensureAgent(KIRO_AGENT_NAME, SYSTEM_PROMPT);
    const engine = await engineArgs(command);
    if (!engine.ok) return { models: [], error: engine.reason };
    const scratch = join(ctx.dataDir, 'scratch');
    await mkdir(scratch, { recursive: true });
    const client = new AcpClient({
      command,
      args: ['acp', ...engine.args, '--agent', KIRO_AGENT_NAME],
      cwd: kiroHome,
      env: childEnv(),
      tracker: ctx.tracker,
      timeoutMs: MODELS_PROBE_TIMEOUT_MS,
      label: PROVIDER_LABELS.kiro,
    });
    try {
      const init = await client.initialize();
      const session = await client.newSession(scratch);
      return {
        models: acpModels(session.models),
        currentModelId: session.models?.currentModelId,
        images: acceptsImages(init),
      };
    } catch (e) {
      const err = toAgentError(e, 'process');
      return { models: [], error: clip(err.message, 300), auth: err.code === 'auth' };
    } finally {
      await client.close('done');
    }
  }

  async function models(command: string, refresh: boolean): Promise<ModelsProbe> {
    const key = await binaryKey(command);
    return modelCache.get(
      key,
      async () => {
        if (!refresh) {
          try {
            const disk: unknown = JSON.parse(await readFile(modelsFile, 'utf8'));
            if (
              isObject(disk) &&
              disk.key === key &&
              typeof disk.at === 'number' &&
              Date.now() - disk.at < MODELS_TTL_MS &&
              Array.isArray(disk.models) &&
              typeof disk.images === 'boolean' // caches written before image support: re-probe
            ) {
              return {
                models: disk.models as ProviderModel[],
                currentModelId:
                  typeof disk.currentModelId === 'string' ? disk.currentModelId : undefined,
                images: disk.images,
              };
            }
          } catch {
            // no usable disk cache
          }
        }
        const probe = await probeModels(command);
        if (!probe.error && probe.models.length) {
          await mkdir(join(ctx.dataDir, 'cache'), { recursive: true }).catch(() => undefined);
          await writeFile(
            modelsFile,
            JSON.stringify({
              key,
              at: Date.now(),
              currentModelId: probe.currentModelId,
              models: probe.models,
              images: probe.images === true,
            }),
          ).catch(() => undefined);
        }
        return probe;
      },
      refresh,
      (probe) => !probe.error, // failures (e.g. not logged in yet) are retried next time
    );
  }

  async function detect(settings: Settings, opts: { refresh: boolean }): Promise<DetectedProvider> {
    const base: DetectedProvider = {
      id: 'kiro',
      name: PROVIDER_LABELS.kiro,
      description: DESCRIPTION,
      available: false,
      warnings: [],
      models: [],
      capabilities: CAPABILITIES,
      experimental: false,
    };
    const loc = await locate(settings, opts.refresh);
    if (!loc.ok) {
      return {
        ...base,
        reason:
          loc.reason === 'not found'
            ? 'Kiro CLI (kiro-cli) not found. Install it from https://kiro.dev/cli or set its path in settings.'
            : loc.reason,
      };
    }
    const found = { ...base, command: loc.binary.path, version: loc.binary.version };
    // Checked before anything is spawned with the agent: never mid-story.
    const engine = await engineArgs(loc.binary.path, loc.binary.version, opts.refresh);
    if (!engine.ok) return { ...found, reason: engine.reason };
    const probe = await models(loc.binary.path, opts.refresh).catch((e): ModelsProbe => ({
      models: [],
      error: errorMessage(e),
    }));
    if (probe.auth) {
      return {
        ...found,
        reason: 'Not logged in. Run `kiro-cli login` in a terminal, then refresh.',
      };
    }
    return {
      ...found,
      available: true,
      warnings: probe.error ? [`Could not list models: ${probe.error}`] : [],
      models: probe.models,
      defaultModel: probe.currentModelId ?? 'auto',
      capabilities: { ...CAPABILITIES, images: probe.images === true },
    };
  }

  async function run(req: AgentRunRequest): Promise<AgentRunResult> {
    const loc = await locate(req.settings, false);
    if (!loc.ok) throw new AgentError('unavailable', `Kiro CLI unavailable: ${loc.reason}`);
    const cwd = await ensureFolder(req.folders[0]?.path);
    const agent = req.prompt.agent === 'story' ? KIRO_STORY_AGENT_NAME : KIRO_AGENT_NAME;
    await ensureAgent(agent, req.prompt.system);
    const model = req.model && req.model !== 'default' ? req.model : undefined;
    const engine = await engineArgs(loc.binary.path, loc.binary.version);
    if (!engine.ok) throw new AgentError('unavailable', engine.reason);
    try {
      return await runAcpGeneration({
        req,
        label: PROVIDER_LABELS.kiro,
        command: loc.binary.path,
        args: [
          'acp',
          ...engine.args,
          '--agent',
          agent,
          ...(model ? ['--model', model] : []),
          ...req.providerSettings.extraArgs,
        ],
        spawnCwd: kiroHome,
        sessionCwd: cwd,
        env: childEnv(),
        promptText: req.prompt.user,
        allowKinds: new Set(['read', 'search']),
        tracker: ctx.tracker,
        onVendorNotification: (method, params, usage: Usage) => {
          if (!method.startsWith('_kiro.dev/metadata') || !isObject(params)) return;
          for (const [k, v] of Object.entries(params)) {
            const n = asNumber(v);
            if (n !== undefined && /credit/i.test(k)) usage.credits = n;
          }
        },
      });
    } catch (e) {
      const stopped = e instanceof AgentError && (e.code === 'cancelled' || e.code === 'timeout');
      if (!stopped && UNSUPPORTED_RE.test(errorMessage(e)))
        throw unsupportedKiroError(loc.binary.version);
      throw e;
    }
  }

  return { id: 'kiro', detect, run };
};
