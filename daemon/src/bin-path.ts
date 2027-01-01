import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

function versionedBinDirs(root: string, suffix: string[]): string[] {
  try {
    return readdirSync(root)
      .filter((name) => !name.startsWith('.'))
      .map((name) => join(root, name, ...suffix));
  } catch {
    return [];
  }
}

/** GUI apps on macOS inherit a minimal PATH, so add the common CLI install locations. */
export function commonBinDirs(home: string = homedir()): string[] {
  return [
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/sbin',
    join(home, '.local', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.codebuddy', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, 'Library', 'pnpm'),
    join(home, '.yarn', 'bin'),
    join(home, '.pnpm'),
    join(home, '.volta', 'bin'),
    join(home, '.asdf', 'shims'),
    join(home, '.local', 'share', 'mise', 'shims'),
    join(home, '.cargo', 'bin'),
    join(home, 'bin'),
    join(home, '.fnm', 'aliases', 'default', 'bin'),
    join(home, '.local', 'share', 'fnm', 'aliases', 'default', 'bin'),
    ...versionedBinDirs(join(home, '.nvm', 'versions', 'node'), ['bin']),
    ...versionedBinDirs(join(home, '.fnm', 'node-versions'), ['installation', 'bin']),
    ...versionedBinDirs(join(home, '.local', 'share', 'fnm', 'node-versions'), ['installation', 'bin']),
    ...versionedBinDirs(join(home, '.local', 'share', 'mise', 'installs', 'node'), ['bin']),
  ];
}

export function augmentedPath(basePath: string | undefined = process.env.PATH, home: string = homedir()): string {
  const parts = (basePath ?? '').split(delimiter).filter(Boolean);
  const seen = new Set(parts);
  for (const dir of commonBinDirs(home)) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    parts.push(dir);
  }
  return parts.join(delimiter);
}

export function augmentedEnv(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
  home: string = homedir(),
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') out[key] = value;
  }
  out.PATH = augmentedPath(env.PATH, home);
  return out;
}

function isExecutable(file: string): boolean {
  try {
    const st = statSync(file);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function findExecutable(
  names: string | string[],
  opts: { path?: string; home?: string } = {},
): string | null {
  const list = Array.isArray(names) ? names : [names];
  const home = opts.home ?? homedir();
  const dirs = augmentedPath(opts.path, home).split(delimiter).filter(Boolean);
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const name of list) {
      if (name.includes('/')) {
        if (isExecutable(name)) return name;
        continue;
      }
      const candidate = join(dir, name);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function parseVersionOutput(raw: string): string | undefined {
  const match = raw.match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
  if (match) return match[0];
  const first = raw
    .split('\n')
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .find(Boolean);
  return first?.slice(0, 80);
}

export function readVersion(bin: string, timeoutMs = 3000): string | undefined {
  try {
    const proc = Bun.spawnSync({
      cmd: [bin, '--version'],
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: timeoutMs,
      env: augmentedEnv(),
    });
    return parseVersionOutput(`${proc.stdout.toString()}\n${proc.stderr.toString()}`);
  } catch {
    return undefined;
  }
}

export async function readVersionAsync(bin: string, timeoutMs = 3000): Promise<string | undefined> {
  try {
    const proc = Bun.spawn({
      cmd: [bin, '--version'],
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
    if (timedOut) return undefined;
    return parseVersionOutput(`${stdout}\n${stderr}`);
  } catch {
    return undefined;
  }
}
