import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { augmentedEnv, findExecutable, readVersion, readVersionAsync } from '../bin-path';
import type { Agent, Comment, CustomRuntime, Issue, Project, ProviderId } from '../types';
import { runAcpTurn } from './acp';
import { ACP_AGENT_SPECS, type AcpAgentSpec } from './acp-specs';
import { parseClaudeLine, parseCodexLine, parseGeminiLine, parseOpencodeLine } from './parse';
import type { AgentEvent } from './types';

export interface ProviderMeta {
  id: ProviderId;
  kind: 'native' | 'acp' | 'manual';
  displayName: string;
  description: string;
  installHint: string;
  commands: string[];
  models: string[];
  npmPackage?: string;
  brewFormula?: string;
  manual?: boolean;
  acp?: AcpAgentSpec;
  login_command?: string;
  login_hint?: string;
  loginDirs?: string[];
  login_required?: boolean;
}

export interface ProviderDetection extends ProviderMeta {
  installed: boolean;
  version?: string;
  path?: string;
  latest_version?: string;
  update_available?: boolean;
  can_update?: boolean;
  can_download?: boolean;
  custom_runtime_id?: string;
  logged_in?: boolean;
  login_required?: boolean;
}

export interface Invocation {
  cmd: string[];
  env?: Record<string, string>;
  unsetEnv?: string[];
  stdin?: string;
  parser: 'claude' | 'codex' | 'opencode' | 'gemini' | 'plain';
  acp?: { model?: string; resumeSessionId?: string };
}

const ACP_LOGIN_COMMANDS: Record<string, string> = {
  copilot: 'copilot',
  cursor: 'cursor-agent login',
  grok: 'grok',
  kimi: 'kimi',
  qwen: 'qwen',
  droid: 'droid',
  goose: 'goose configure',
  cline: 'cline',
  kilo: 'kilo',
  auggie: 'auggie login',
  hermes: 'hermes',
  antigravity: 'agy',
  kiro: 'kiro-cli login',
  devin: 'devin',
  dsh: 'dsh',
  qoder: 'qodercli login',
  omp: 'omp',
  muse: 'muse',
  mimo: 'mimo',
};

const NO_LOGIN_REQUIRED = new Set(['opencode', 'goose', 'cline', 'kilo', 'omp']);

const ACP_NPM_PACKAGES: Record<string, string> = {
  copilot: '@github/copilot',
  qwen: '@qwen-code/qwen-code',
  cline: 'cline',
  kilo: '@kilocode/cli',
  auggie: '@augmentcode/auggie',
  qoder: '@qoder-ai/qodercli',
  dsh: '@deepseek-ai/dsh',
};

function acpProviderMeta(spec: AcpAgentSpec): ProviderMeta {
  const command = spec.commands[0] ?? spec.id;
  return {
    id: spec.id as ProviderId,
    kind: 'acp',
    displayName: spec.displayName,
    description: `${spec.displayName} runtime connected over ACP (Agent Client Protocol). Auto-detected from the local \`${command}\` executable.`,
    installHint: `Install and sign in to ${spec.displayName} so \`${command} --version\` works in the terminal`,
    commands: spec.commands,
    models: spec.models ?? [],
    npmPackage: ACP_NPM_PACKAGES[spec.id],
    acp: spec,
    login_required: !NO_LOGIN_REQUIRED.has(spec.id),
    login_command: ACP_LOGIN_COMMANDS[spec.id] ?? command,
    login_hint: NO_LOGIN_REQUIRED.has(spec.id)
      ? `${spec.displayName} only needs its model and provider configured — no account sign-in is required.`
      : `${spec.displayName} uses its own official sign-in. Run \`${ACP_LOGIN_COMMANDS[spec.id] ?? command}\` in a terminal and complete the provider login flow; Litecode never stores your credentials.`,
    loginDirs: spec.loginDirs,
  };
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: 'claude',
    kind: 'native',
    displayName: 'Claude Code',
    description: 'Official Anthropic coding agent runtime with streaming stream-json output.',
    installHint: 'Install and sign in to Claude Code so `claude --version` works in the terminal',
    commands: ['claude'],
    models: ['sonnet', 'opus', 'fable', 'haiku'],
    npmPackage: '@anthropic-ai/claude-code',
    login_command: 'claude auth login',
    login_hint: 'Run `claude auth login` in a terminal to sign in with your Anthropic account.',
    loginDirs: ['.claude'],
  },
  {
    id: 'codex',
    kind: 'native',
    displayName: 'OpenAI Codex',
    description: 'OpenAI Codex runtime, executed non-interactively via codex exec --json.',
    installHint: 'Install and sign in to Codex so `codex --version` works in the terminal',
    commands: ['codex'],
    models: [
      'gpt-6.1-sol',
      'gpt-6.1-terra',
      'gpt-6-sol',
      'gpt-6-luna',
      'gpt-6-astra',
      'gpt-5.6-luna',
      'gpt-5.3-codex',
      'gpt-5.2-codex',
      'gpt-5.1-codex',
      'gpt-5',
      'gpt-4.1',
      'o3',
      'o4-mini',
    ],
    npmPackage: '@openai/codex',
    login_command: 'codex login',
    login_hint: 'Run `codex login` in a terminal to sign in with ChatGPT or your OpenAI account.',
    loginDirs: ['.codex'],
  },
  {
    id: 'codebuddy',
    kind: 'native',
    displayName: 'CodeBuddy',
    description: 'CodeBuddy Code runtime with streaming stream-json output.',
    installHint: 'Install and sign in to CodeBuddy so `codebuddy --version` works in the terminal',
    commands: ['codebuddy', 'cbc'],
    models: [
      'deepseek-v4.1-flash',
      'deepseek-v4-pro',
      'glm-5.3',
      'glm-5.4',
      'minimax-m4',
      'kimi-k3.2-flash',
      'qwen4-max',
      'hy4flash',
      'space-bunny',
      'custom-local:wlyd/deepseek-v4.1-flash-1214',
    ],
    npmPackage: '@tencent-ai/codebuddy-code',
    login_command: 'codebuddy',
    login_hint: 'Run `codebuddy` in a terminal and use `/login` to sign in with your CodeBuddy account.',
    loginDirs: ['.codebuddy'],
  },
  {
    id: 'gemini',
    kind: 'native',
    displayName: 'Gemini CLI',
    description: 'Google Gemini CLI runtime with stream-json output.',
    installHint: 'Install and sign in to Gemini CLI so `gemini --version` works in the terminal',
    commands: ['gemini'],
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    npmPackage: '@google/gemini-cli',
    brewFormula: 'gemini-cli',
    login_command: 'gemini',
    login_hint: 'Run `gemini` in a terminal and complete the official Google sign-in flow.',
    loginDirs: ['.gemini'],
  },
  {
    id: 'opencode',
    kind: 'native',
    displayName: 'OpenCode',
    description: 'OpenCode runtime, executed via opencode run --format json.',
    installHint: 'Install and sign in to OpenCode so `opencode --version` works in the terminal',
    commands: ['opencode'],
    models: [
      'anthropic/claude-sonnet-4-5',
      'anthropic/claude-sonnet-4',
      'anthropic/claude-opus-4-1',
      'anthropic/claude-haiku-4-5',
      'openai/gpt-5',
      'openai/gpt-5-codex',
      'google/gemini-2.5-pro',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat',
      'deepseek/deepseek-reasoner',
      'qwen/qwen3-coder',
      'moonshotai/kimi-k2',
      'xai/grok-code-fast-1',
      'zhipuai/glm-4.6',
    ],
    npmPackage: 'opencode-ai',
    login_required: false,
    login_command: 'opencode auth login',
    login_hint: 'OpenCode only needs its model and provider configured — no account sign-in is required.',
    loginDirs: ['.local/share/opencode', '.config/opencode'],
  },
  ...ACP_AGENT_SPECS.map(acpProviderMeta),
  {
    id: 'custom',
    kind: 'manual',
    displayName: 'Custom Command',
    description:
      'Manual option, not auto-detected. Type any executable in the Agent form; Litecode sends the task prompt on stdin with the project directory as cwd. For reusable commands, add a named Custom Runtime instead.',
    installHint: 'Configure the executable in each Agent, or add a reusable Custom Runtime from the Agent Runtime page',
    commands: [],
    models: [],
    manual: true,
  },
];

const latestVersionCache = new Map<string, string>();
let versionPrefetchDone = false;

export function getProviderMeta(id: string): ProviderMeta | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function compareVersions(a: string, b: string): number {
  const parse = (value: string): number[] => {
    const match = value.match(/\d+(?:\.\d+)*/);
    return match ? match[0].split('.').map((part) => Number(part) || 0) : [0];
  };
  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchLatestNpmVersion(pkg: string, timeoutMs = 2000): Promise<string | null> {
  const registry = (process.env.LITECODE_NPM_REGISTRY?.trim() || 'https://registry.npmjs.org').replace(/\/$/, '');
  try {
    const res = await fetch(`${registry}/${pkg}/latest`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: unknown };
    return typeof data.version === 'string' && data.version.trim() ? data.version.trim() : null;
  } catch {
    return null;
  }
}

/** Check latest versions once at daemon startup; results stay cached for the process lifetime. */
export async function prefetchLatestVersions(): Promise<void> {
  if (versionPrefetchDone) return;
  versionPrefetchDone = true;
  if (process.env.LITECODE_VERSION_CHECK === '0') return;
  const packages = [...new Set(PROVIDERS.map((p) => p.npmPackage).filter((pkg): pkg is string => Boolean(pkg)))];
  await Promise.all(
    packages.map(async (pkg) => {
      const latest = await fetchLatestNpmVersion(pkg);
      if (latest) latestVersionCache.set(pkg, latest);
    }),
  );
}

let detectionCache: ProviderDetection[] | null = null;
let detectionPromise: Promise<ProviderDetection[]> | null = null;

/** Apply fetched npm versions to an existing detection cache without re-probing local CLIs. */
export function applyLatestVersionsToDetectionCache(): boolean {
  if (!detectionCache) return false;
  let changed = false;
  detectionCache = detectionCache.map((provider) => {
    if (provider.id === 'custom' || provider.manual) return provider;
    const meta = getProviderMeta(provider.id);
    if (!meta) return provider;
    const latest = meta.npmPackage ? latestVersionCache.get(meta.npmPackage) : undefined;
    const updateAvailable = Boolean(
      provider.installed && latest && provider.version && compareVersions(latest, provider.version) > 0,
    );
    const plan = resolveInstallCommand(meta, {
      ...provider,
      latest_version: latest,
      update_available: updateAvailable,
    });
    const next: ProviderDetection = {
      ...provider,
      ...(latest ? { latest_version: latest } : {}),
      update_available: updateAvailable,
      can_update: Boolean(updateAvailable && plan),
    };
    if (
      next.latest_version !== provider.latest_version ||
      next.update_available !== provider.update_available ||
      next.can_update !== provider.can_update
    ) {
      changed = true;
    }
    return next;
  });
  return changed;
}

function resolveInstallCommand(meta: ProviderMeta, detection: ProviderDetection): string[] | null {
  if (meta.kind === 'manual' || meta.id === 'custom') return null;
  const bin = detection.path ?? '';
  let resolved = bin;
  try {
    if (bin) resolved = realpathSync(bin);
  } catch {
    /* keep raw path */
  }
  if (
    meta.id === 'codex' &&
    detection.installed &&
    (resolved.includes('/.codex/packages/standalone/') || resolved.includes('codex/packages/standalone'))
  ) {
    return [detection.path || 'codex', 'update'];
  }
  const looksBrew = resolved.includes('/Cellar/') || resolved.includes('/homebrew/') || bin.includes('/Cellar/');
  if (looksBrew && meta.brewFormula) {
    const brew = findExecutable('brew');
    if (brew) return [brew, detection.installed ? 'upgrade' : 'install', meta.brewFormula];
  }
  if (meta.npmPackage) {
    const looksBun = resolved.includes('/.bun/') || bin.includes('/.bun/');
    const bun = findExecutable('bun');
    const npm = findExecutable('npm');
    if (looksBun && bun) return [bun, 'add', '-g', `${meta.npmPackage}@latest`];
    if (npm) return [npm, 'install', '-g', `${meta.npmPackage}@latest`];
    if (bun) return [bun, 'add', '-g', `${meta.npmPackage}@latest`];
  }
  return null;
}

function versionFromPath(bin: string): string | undefined {
  try {
    const resolved = realpathSync(bin);
    const match = resolved.match(/(?:Cellar|node_modules)\/[^/]+\/(\d+\.\d+\.\d+[^/]*)/);
    if (match) return match[1].replace(/-.*$/, '');
  } catch {
    /* ignore */
  }
  return undefined;
}

function hasAuthFile(file: string): boolean {
  try {
    const raw = readFileSync(file, 'utf8').trim();
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (record.accounts && typeof record.accounts === 'object') {
        return Object.keys(record.accounts as Record<string, unknown>).length > 0;
      }
      if (record.tokens && typeof record.tokens === 'object') {
        return Object.keys(record.tokens as Record<string, unknown>).length > 0;
      }
      return Object.keys(record).length > 0;
    }
    return true;
  } catch {
    return false;
  }
}

function parseLoginProbe(meta: ProviderMeta, output: string | null): boolean | undefined {
  if (!output) return undefined;
  if (meta.id === 'claude') {
    try {
      const parsed = JSON.parse(output.trim()) as { loggedIn?: unknown };
      if (typeof parsed.loggedIn === 'boolean') return parsed.loggedIn;
    } catch {
      /* fall through to text parsing */
    }
  }
  const lower = output.toLowerCase();
  if (/not logged in|logged out|login required/.test(lower)) return false;
  if (/logged in|authenticated/.test(lower)) return true;
  return undefined;
}

function probeLoginCommand(bin: string, args: string[], timeoutMs = 1800): string | null {
  try {
    const proc = Bun.spawnSync({
      cmd: [bin, ...args],
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: timeoutMs,
      env: augmentedEnv(),
    });
    return `${proc.stdout.toString()}\n${proc.stderr.toString()}`;
  } catch {
    return null;
  }
}

async function probeLoginCommandAsync(
  bin: string,
  args: string[],
  timeoutMs = 1800,
): Promise<string | null> {
  try {
    const proc = Bun.spawn({
      cmd: [bin, ...args],
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: augmentedEnv(),
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        /* already exited */
      }
    }, timeoutMs);
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout as ReadableStream<Uint8Array>).text().catch(() => ''),
      new Response(proc.stderr as ReadableStream<Uint8Array>).text().catch(() => ''),
      proc.exited.catch(() => 0),
    ]);
    clearTimeout(timer);
    if (timedOut) return null;
    return `${stdout}\n${stderr}`;
  } catch {
    return null;
  }
}

function fileBasedLoginStatus(meta: ProviderMeta): boolean | undefined {
  const home = homedir();
  if (meta.id === 'qoder') {
    // Official qodercli login stores the session under ~/.qoder/.auth/user (or user.<env>).
    const authDir = join(home, '.qoder', '.auth');
    try {
      for (const name of readdirSync(authDir)) {
        if (name !== 'user' && !name.startsWith('user.')) continue;
        const stat = statSync(join(authDir, name));
        if (stat.isFile() && stat.size > 0) return true;
      }
    } catch {
      /* fall through to oauth credential file */
    }
    return hasAuthFile(join(home, '.qoder', 'qoder_oauth_creds.json'));
  }
  if (meta.id === 'opencode') {
    return hasAuthFile(join(home, '.local', 'share', 'opencode', 'auth.json'));
  }
  if (meta.id === 'gemini') {
    if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS) return true;
    return (
      hasAuthFile(join(home, '.gemini', 'oauth_creds.json')) ||
      hasAuthFile(join(home, '.gemini', 'google_accounts.json'))
    );
  }
  const dirs = meta.loginDirs ?? meta.acp?.loginDirs ?? [];
  if (dirs.length === 0) return undefined;
  return dirs.some((dir) => existsSync(join(home, dir)));
}

function loginStatus(meta: ProviderMeta, bin?: string): boolean | undefined {
  const home = homedir();
  if (meta.id === 'claude' && bin) {
    const parsed = parseLoginProbe(meta, probeLoginCommand(bin, ['auth', 'status']));
    if (parsed !== undefined) return parsed;
    return hasAuthFile(join(home, '.claude', '.credentials.json'));
  }
  if (meta.id === 'codex' && bin) {
    const parsed = parseLoginProbe(meta, probeLoginCommand(bin, ['login', 'status'], 1500));
    if (parsed !== undefined) return parsed;
    return hasAuthFile(join(home, '.codex', 'auth.json'));
  }
  return fileBasedLoginStatus(meta);
}

async function loginStatusAsync(meta: ProviderMeta, bin?: string): Promise<boolean | undefined> {
  const home = homedir();
  if (meta.id === 'claude' && bin) {
    const parsed = parseLoginProbe(meta, await probeLoginCommandAsync(bin, ['auth', 'status']));
    if (parsed !== undefined) return parsed;
    return hasAuthFile(join(home, '.claude', '.credentials.json'));
  }
  if (meta.id === 'codex' && bin) {
    const parsed = parseLoginProbe(meta, await probeLoginCommandAsync(bin, ['login', 'status'], 1500));
    if (parsed !== undefined) return parsed;
    return hasAuthFile(join(home, '.codex', 'auth.json'));
  }
  return fileBasedLoginStatus(meta);
}

function buildDetection(
  meta: ProviderMeta,
  bin: string | null,
  installed: boolean,
  rawVersion: string | undefined,
  loggedIn: boolean | undefined,
): ProviderDetection {
  const version = rawVersion && /\d+\.\d+/.test(rawVersion) ? rawVersion.slice(0, 40) : undefined;
  const latest = meta.npmPackage ? latestVersionCache.get(meta.npmPackage) : undefined;
  const updateAvailable = Boolean(installed && latest && version && compareVersions(latest, version) > 0);
  const detection: ProviderDetection = {
    ...meta,
    installed,
    ...(bin ? { path: bin } : {}),
    ...(version ? { version } : {}),
    ...(latest ? { latest_version: latest } : {}),
    update_available: updateAvailable,
  };
  const plan = resolveInstallCommand(meta, detection);
  detection.can_update = Boolean(updateAvailable && plan);
  detection.can_download = Boolean(!installed && plan);
  const loginRequired = meta.login_required !== false;
  detection.login_required = loginRequired;
  if (installed && loginRequired) detection.logged_in = loggedIn;
  return detection;
}

/** Detect local CLIs once at startup; results stay cached until an explicit install/update refresh. */
export function detectProviders(fresh = false): ProviderDetection[] {
  if (!fresh && detectionCache) return detectionCache;
  const data = PROVIDERS.map((meta) => {
    if (meta.id === 'custom') {
      return { ...meta, installed: true, manual: true };
    }
    const override = process.env[`LITECODE_${String(meta.id).toUpperCase()}_PATH`]?.trim();
    const bin = (override && findExecutable(override)) || findExecutable(meta.commands);
    const installed = Boolean(bin);
    const rawVersion = bin ? versionFromPath(bin) ?? readVersion(bin, 1200) : undefined;
    const loginRequired = meta.login_required !== false;
    const loggedIn = installed && loginRequired ? loginStatus(meta, bin ?? undefined) : undefined;
    return buildDetection(meta, bin, installed, rawVersion, loggedIn);
  });
  detectionCache = data;
  return data;
}

/** Non-blocking detection for daemon startup so HTTP requests are served immediately. */
export async function detectProvidersAsync(fresh = false): Promise<ProviderDetection[]> {
  if (!fresh && detectionCache) return detectionCache;
  if (detectionPromise) return detectionPromise;
  const run = (async () => {
    const data = await Promise.all(
      PROVIDERS.map(async (meta) => {
        if (meta.id === 'custom') {
          return { ...meta, installed: true, manual: true };
        }
        const override = process.env[`LITECODE_${String(meta.id).toUpperCase()}_PATH`]?.trim();
        const bin = (override && findExecutable(override)) || findExecutable(meta.commands);
        const installed = Boolean(bin);
        const loginRequired = meta.login_required !== false;
        const [rawVersion, loggedIn] = await Promise.all([
          bin
            ? Promise.resolve(versionFromPath(bin)).then((cached) => cached ?? readVersionAsync(bin, 1200))
            : Promise.resolve(undefined),
          installed && loginRequired ? loginStatusAsync(meta, bin ?? undefined) : Promise.resolve(undefined),
        ]);
        return buildDetection(meta, bin, installed, rawVersion, loggedIn);
      }),
    );
    detectionCache = data;
    return data;
  })();
  detectionPromise = run;
  try {
    return await run;
  } finally {
    if (detectionPromise === run) detectionPromise = null;
  }
}

/** Fast metadata snapshot used before background detection finishes (no subprocesses). */
function buildFallbackBuiltinProviders(): ProviderDetection[] {
  return PROVIDERS.map((meta) => {
    if (meta.id === 'custom') {
      return { ...meta, installed: true, manual: true };
    }
    const override = process.env[`LITECODE_${String(meta.id).toUpperCase()}_PATH`]?.trim();
    const bin = (override && findExecutable(override)) || findExecutable(meta.commands);
    const installed = Boolean(bin);
    const rawVersion = bin ? versionFromPath(bin) : undefined;
    const version = rawVersion && /\d+\.\d+/.test(rawVersion) ? rawVersion.slice(0, 40) : undefined;
    return {
      ...meta,
      installed,
      ...(bin ? { path: bin } : {}),
      ...(version ? { version } : {}),
      update_available: false,
      can_update: false,
      can_download: false,
      login_required: meta.login_required !== false,
    };
  });
}

const customDetectionCache = new Map<string, { key: string; detection: ProviderDetection }>();

function customRuntimeCacheKey(runtime: CustomRuntime): string {
  return `${runtime.updated_at}:${runtime.name}:${runtime.command}:${runtime.args.join('\u0000')}`;
}

function customRuntimeBin(runtime: CustomRuntime): string | null {
  const command = runtime.command.trim();
  const candidate = command.includes('/') && !isAbsolute(command) ? join(process.cwd(), command) : command;
  return command ? findExecutable(candidate) : null;
}

function buildCustomRuntimeDetection(
  runtime: CustomRuntime,
  bin: string | null,
  rawVersion?: string,
): ProviderDetection {
  const version = rawVersion && /\d+\.\d+/.test(rawVersion) ? rawVersion.slice(0, 40) : undefined;
  return {
    id: `custom:${runtime.id}` as ProviderId,
    kind: 'manual',
    displayName: runtime.name,
    description: runtime.description || 'Manually added custom runtime. Litecode sends the task prompt on stdin and uses the project directory as cwd.',
    installHint: `Command: ${[runtime.command, ...runtime.args].join(' ')}`,
    commands: [runtime.command],
    models: [],
    installed: Boolean(bin),
    ...(bin ? { path: bin } : {}),
    ...(version ? { version } : {}),
    manual: true,
    custom_runtime_id: runtime.id,
    update_available: false,
    can_update: false,
    can_download: false,
  };
}

async function customRuntimeDetectionAsync(runtime: CustomRuntime, fresh = false): Promise<ProviderDetection> {
  const cacheKey = customRuntimeCacheKey(runtime);
  const cached = customDetectionCache.get(runtime.id);
  if (!fresh && cached && cached.key === cacheKey) return cached.detection;
  const bin = customRuntimeBin(runtime);
  const rawVersion = bin ? await readVersionAsync(bin, 1500) : undefined;
  const detection = buildCustomRuntimeDetection(runtime, bin, rawVersion);
  customDetectionCache.set(runtime.id, { key: cacheKey, detection });
  return detection;
}

function customRuntimeSnapshot(runtime: CustomRuntime): ProviderDetection {
  const cacheKey = customRuntimeCacheKey(runtime);
  const cached = customDetectionCache.get(runtime.id);
  if (cached && cached.key === cacheKey) return cached.detection;
  const bin = customRuntimeBin(runtime);
  const rawVersion = bin ? versionFromPath(bin) : undefined;
  return buildCustomRuntimeDetection(runtime, bin, rawVersion);
}

/** Non-blocking provider snapshot for API responses; falls back to fast metadata until detection finishes. */
export function getProvidersSnapshot(customRuntimes: CustomRuntime[] = []): ProviderDetection[] {
  const builtins = detectionCache ?? buildFallbackBuiltinProviders();
  const customDetections = customRuntimes.map(customRuntimeSnapshot);
  const withoutTemplate = builtins.filter((provider) => provider.id !== 'custom');
  const template = builtins.find((provider) => provider.id === 'custom');
  return template ? [...withoutTemplate, ...customDetections, template] : [...withoutTemplate, ...customDetections];
}

export async function detectAllProvidersAsync(
  customRuntimes: CustomRuntime[] = [],
  fresh = false,
): Promise<ProviderDetection[]> {
  const [builtins, customDetections] = await Promise.all([
    detectProvidersAsync(fresh),
    Promise.all(customRuntimes.map((runtime) => customRuntimeDetectionAsync(runtime, fresh))),
  ]);
  const withoutTemplate = builtins.filter((provider) => provider.id !== 'custom');
  const template = builtins.find((provider) => provider.id === 'custom');
  return template ? [...withoutTemplate, ...customDetections, template] : [...withoutTemplate, ...customDetections];
}

export async function refreshProviderLogin(id: string): Promise<ProviderDetection | null> {
  const meta = getProviderMeta(id);
  if (!meta || meta.kind === 'manual') return null;
  const list = await detectProvidersAsync();
  const current = list.find((provider) => provider.id === id);
  if (!current) return null;
  const loginRequired = meta.login_required !== false;
  const updated: ProviderDetection = {
    ...current,
    login_required: loginRequired,
    logged_in:
      current.installed && loginRequired ? await loginStatusAsync(meta, current.path) : undefined,
  };
  if (detectionCache) {
    detectionCache = detectionCache.map((provider) => (provider.id === id ? updated : provider));
  }
  return updated;
}

export async function installProvider(id: string): Promise<ProviderDetection> {
  const meta = getProviderMeta(id);
  if (!meta) throw new Error(`Unknown Agent Runtime: ${id}`);
  const current = (await detectProvidersAsync(true)).find((provider) => provider.id === id);
  if (!current) throw new Error(`Unknown Agent Runtime: ${id}`);
  const cmd = resolveInstallCommand(meta, current);
  if (!cmd) throw new Error('No automatic install or update method is available for this runtime');
  const proc = Bun.spawn({
    cmd,
    env: augmentedEnv(),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timer = setTimeout(() => {
    try {
      proc.kill();
    } catch {
      /* already exited */
    }
  }, 180_000);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout as ReadableStream<Uint8Array>).text().catch(() => ''),
    new Response(proc.stderr as ReadableStream<Uint8Array>).text().catch(() => ''),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (exitCode !== 0) {
    const tail = `${stderr}\n${stdout}`.trim().split('\n').slice(-3).join(' ').slice(0, 400);
    throw new Error(`Install command failed (exit ${exitCode})${tail ? `: ${tail}` : ''}`);
  }
  if (meta.npmPackage) {
    latestVersionCache.delete(meta.npmPackage);
    const latest = await fetchLatestNpmVersion(meta.npmPackage);
    if (latest) latestVersionCache.set(meta.npmPackage, latest);
  }
  const fresh = await detectProvidersAsync(true);
  return fresh.find((provider) => provider.id === id)!;
}

export type AcpTurn = typeof runAcpTurn;

export function parserFor(parser: Invocation['parser']): (line: string) => AgentEvent[] {
  switch (parser) {
    case 'claude':
      return parseClaudeLine;
    case 'codex':
      return parseCodexLine;
    case 'opencode':
      return parseOpencodeLine;
    case 'gemini':
      return parseGeminiLine;
    default:
      return () => [];
  }
}

function claudeStylePrompt(prompt: string): string {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } })}\n`;
}

export interface InvocationContext {
  cwd: string;
  prompt: string;
  customRuntimes?: CustomRuntime[];
  resumeSessionId?: string;
}

/** Allow overriding a provider's executable, e.g. LITECODE_CLAUDE_PATH=/custom/claude. */
function resolveBin(provider: string, commands: string[]): string | null {
  const override = process.env[`LITECODE_${provider.toUpperCase()}_PATH`]?.trim();
  if (override) {
    const found = findExecutable(override);
    if (found) return found;
  }
  return findExecutable(commands);
}

export function buildInvocation(agent: Agent, ctx: InvocationContext): Invocation {
  const extra = agent.args ?? [];
  const model = agent.model.trim();

  if (agent.provider.startsWith('custom:')) {
    const runtimeId = agent.provider.slice('custom:'.length);
    const runtime = ctx.customRuntimes?.find((item) => item.id === runtimeId);
    if (!runtime) throw new Error('Custom runtime not found');
    const command = runtime.command.trim();
    if (!command) throw new Error('Custom runtime has no command configured');
    const candidate = command.includes('/') && !isAbsolute(command) ? join(ctx.cwd, command) : command;
    const bin = findExecutable(candidate);
    if (!bin) throw new Error(`Custom command not found: ${command}`);
    return { cmd: [bin, ...(runtime.args ?? []), ...extra], stdin: ctx.prompt, parser: 'plain' };
  }

  const meta = getProviderMeta(agent.provider);
  if (meta?.kind === 'acp' && meta.acp) {
    const bin = resolveBin(String(meta.id), meta.commands);
    if (!bin) throw new Error(`${meta.commands[0] ?? meta.id} command not found; install and sign in to ${meta.displayName} first`);
    return {
      cmd: [bin, ...meta.acp.args],
      env: meta.acp.env,
      unsetEnv: meta.acp.unsetEnv,
      parser: 'plain',
      acp: { model: model || undefined, resumeSessionId: ctx.resumeSessionId },
    };
  }

  switch (agent.provider) {
    case 'claude': {
      const bin = resolveBin('claude', ['claude']);
      if (!bin) throw new Error('claude command not found; install and sign in to Claude Code first');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--include-partial-messages'];
      if (ctx.resumeSessionId) args.push('--resume', ctx.resumeSessionId);
      if (agent.auto_approve) args.push('--dangerously-skip-permissions');
      else args.push('--permission-mode', 'auto', '--permission-prompts', 'none');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codebuddy': {
      const bin = resolveBin('codebuddy', ['codebuddy', 'cbc']);
      if (!bin) throw new Error('codebuddy command not found; install and sign in to CodeBuddy first');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--include-partial-messages'];
      if (ctx.resumeSessionId) args.push('--resume', ctx.resumeSessionId);
      if (agent.auto_approve) args.push('-y');
      else args.push('--permission-mode', 'auto');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codex': {
      const bin = resolveBin('codex', ['codex']);
      if (!bin) throw new Error('codex command not found; install and sign in to Codex first');
      const args = ['exec', '--json', '--skip-git-repo-check', '-C', ctx.cwd];
      if (model) args.push('--model', model);
      if (agent.auto_approve) {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-c', 'approval_policy="never"', '-c', 'sandbox_mode="workspace-write"');
      }
      args.push(...extra, ctx.prompt);
      return { cmd: [bin, ...args], parser: 'codex' };
    }
    case 'gemini': {
      const bin = resolveBin('gemini', ['gemini']);
      if (!bin) throw new Error('gemini command not found; install and sign in to Gemini CLI first');
      const args = ['-p', ctx.prompt, '--output-format', 'stream-json', '--approval-mode', agent.auto_approve ? 'yolo' : 'default'];
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], parser: 'gemini' };
    }
    case 'opencode': {
      const bin = resolveBin('opencode', ['opencode']);
      if (!bin) throw new Error('opencode command not found; install and sign in to OpenCode first');
      const args = ['run', '--format', 'json'];
      if (agent.auto_approve) args.push('--auto');
      if (model) args.push('--model', model);
      args.push(...extra, ctx.prompt);
      return { cmd: [bin, ...args], parser: 'opencode' };
    }
    case 'custom': {
      const command = agent.command.trim();
      if (!command) throw new Error('Custom Agent has no command configured');
      const candidate = command.includes('/') && !isAbsolute(command) ? join(ctx.cwd, command) : command;
      const bin = findExecutable(candidate);
      if (!bin) throw new Error(`Custom command not found: ${command}`);
      return { cmd: [bin, ...extra], stdin: ctx.prompt, parser: 'plain' };
    }
    default:
      throw new Error(`Unsupported Provider: ${agent.provider}`);
  }
}

export function buildFollowUpPrompt(input: {
  issue: Issue;
  project: Project;
  comment: Comment;
  agent: Agent;
  cwd: string;
  attachmentPath?: (id: string) => string | null;
}): string {
  const { issue, project, comment, agent, cwd, attachmentPath } = input;
  const attachments = (comment.attachments ?? [])
    .map((attachment) => {
      const path = attachmentPath?.(attachment.id) ?? null;
      return `[Screenshot attachment: ${attachment.name}${path ? ` (local path: ${path})` : ''}]`;
    })
    .join(' ');
  const body = [comment.body.trim(), attachments].filter(Boolean).join(' ') || '(empty)';
  return [
    `You are ${agent.name}, continuing work on task ${issue.identifier}: ${issue.title} in project "${project.name}".`,
    `Working directory: ${cwd}`,
    '',
    '## New feedback from the user',
    `- ${comment.author_name} (${comment.author_type}): ${body}`,
    '',
    '## Instructions',
    '- Continue in the existing session with the context from your previous work.',
    '- Apply the new feedback above. For code, inspect and modify files and verify the changes; for other deliverables, update the output files in the working directory and state where they are.',
    '- Do not ask the user questions; make reasonable assumptions and state them in your summary.',
    '- Finish with a concise summary of what changed and what the user should check.',
  ].join('\n');
}

export function buildIssuePrompt(input: {
  issue: Issue;
  project: Project;
  comments: Comment[];
  agent: Agent;
  cwd: string;
  skills?: Array<{ name: string; description: string; path: string }>;
  attachmentPath?: (id: string) => string | null;
}): string {
  const { issue, project, comments, agent, cwd, skills = [], attachmentPath } = input;
  const recent = comments
    .slice(-20)
    .map((c) => {
      const body = c.body.replace(/\s+/g, ' ').trim().slice(0, 1600);
      const attachments = (c.attachments ?? [])
        .map((attachment) => {
          const path = attachmentPath?.(attachment.id) ?? null;
          return `[Screenshot attachment: ${attachment.name}${path ? ` (local path: ${path})` : ''}]`;
        })
        .join(' ');
      return `- ${c.author_name} (${c.author_type}): ${[body, attachments].filter(Boolean).join(' ') || '(empty)'}`;
    })
    .join('\n');
  return [
    `You are ${agent.name}, an agent working on an issue in the project "${project.name}" (${project.key}).`,
    '',
    `Task ${issue.identifier}: ${issue.title}`,
    `Status: ${issue.status}`,
    `Priority: ${issue.priority}`,
    '',
    '## Description',
    issue.description.trim() || '(no description)',
    '',
    '## Working directory',
    cwd,
    '',
    ...(skills.length > 0
      ? [
          '## Skills',
          "The following skills are bound to this agent. When a task matches a skill's description, read its SKILL.md first and follow its instructions. Resolve any supporting-file references relative to the skill directory:",
          ...skills.map((skill) => {
            const description = skill.description.replace(/\s+/g, ' ').trim();
            return `- **${skill.name}**${description ? ` — ${description}` : ''} (SKILL.md: ${skill.path})`;
          }),
          '',
        ]
      : []),
    '## Recent comments (oldest to newest, includes user feedback and screenshots)',
    recent || '(none)',
    '',
    '## Instructions',
    '- Work in the current working directory. Follow the issue description and recent comments as the source of truth.',
    '- The newest comments are the latest user feedback. Read them before making changes, including any screenshot attachments referenced by their local file paths.',
    '- Use the tools available for the task: for code, inspect and modify files and verify the changes; for other deliverables such as images, video, or documents, create the output files in the working directory and state where they are.',
    '- You are running non-interactively: do not ask the user questions. Make reasonable assumptions and state them in your summary.',
    '- Finish with a concise summary of the deliverable and what the user should check.',
  ].join('\n');
}
