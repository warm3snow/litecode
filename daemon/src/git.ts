import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';

export interface GitChangeFile {
  path: string;
  status: string;
  index_status: string;
  worktree_status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface GitFileDiff {
  path: string;
  available: boolean;
  diff: string;
  truncated: boolean;
  binary: boolean;
  message?: string;
}

export interface ProjectChanges {
  available: boolean;
  reason?: 'not_configured' | 'missing_dir' | 'not_git_repo' | 'git_error';
  message?: string;
  root?: string;
  branch?: string | null;
  has_head?: boolean;
  base_commit?: string | null;
  files: GitChangeFile[];
  generated_at: number;
}

export interface TaskChangesOptions {
  /** Captured baseline commit. null/undefined means legacy task without a stored snapshot. */
  baseCommit?: string | null;
  /** Files that were already untracked before the task started (when captured). */
  baseUntracked?: string[] | null;
  /** Used as a fallback boundary for legacy tasks without a stored snapshot. */
  startedAt?: number | null;
}

const MAX_FILE_DIFF_CHARS = 80_000;
const MAX_UNTRACKED_BYTES = 2_000_000;
const GIT_TIMEOUT_MS = 10_000;

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svgz',
  '.pdf', '.zip', '.gz', '.tar', '.tgz', '.7z', '.rar',
  '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.ogg', '.flac',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.class', '.jar', '.wasm',
]);

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface RepoContext {
  root: string;
  branch: string | null;
  hasHead: boolean;
}

async function runGit(cwd: string, args: string[]): Promise<GitResult> {
  try {
    const proc = Bun.spawn({
      cmd: ['git', '-C', cwd, '-c', 'core.quotepath=false', ...args],
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill(9);
      } catch {
        /* already exited */
      }
    }, GIT_TIMEOUT_MS);
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);
    if (timedOut) return { ok: false, stdout: '', stderr: 'git command timed out', exitCode: -1 };
    return { ok: exitCode === 0, stdout, stderr, exitCode };
  } catch (err) {
    return { ok: false, stdout: '', stderr: err instanceof Error ? err.message : String(err), exitCode: -1 };
  }
}

function parseStatus(output: string): GitChangeFile[] {
  const files: GitChangeFile[] = [];
  for (const raw of output.split('\n')) {
    if (!raw.trim()) continue;
    const x = raw[0] ?? ' ';
    const y = raw[1] ?? ' ';
    let filePath = raw.slice(3);
    if (filePath.includes(' -> ')) filePath = filePath.split(' -> ').pop() ?? filePath;
    const untracked = x === '?' && y === '?';
    files.push({
      path: filePath,
      status: untracked ? '??' : `${x}${y}`.trim(),
      index_status: x === ' ' ? '' : x,
      worktree_status: y === ' ' ? '' : y,
      staged: !untracked && x !== ' ' && x !== '?',
      unstaged: !untracked && y !== ' ' && y !== '?',
      untracked,
    });
  }
  return files;
}

function looksBinary(path: string, data: Buffer): boolean {
  if (BINARY_EXTENSIONS.has(extname(path).toLowerCase())) return true;
  const sample = data.subarray(0, 8192);
  return sample.includes(0);
}

async function openRepo(repoPath: string): Promise<{ ok: true; repo: RepoContext } | { ok: false; error: ProjectChanges }> {
  const base: ProjectChanges = {
    available: false,
    files: [],
    generated_at: Date.now(),
  };
  const configured = repoPath.trim();
  if (!configured) {
    return { ok: false, error: { ...base, reason: 'not_configured', message: 'Project has no local directory bound.' } };
  }
  if (!existsSync(configured) || !statSync(configured).isDirectory()) {
    return { ok: false, error: { ...base, reason: 'missing_dir', message: 'The bound local directory does not exist.' } };
  }

  const inside = await runGit(configured, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return { ok: false, error: { ...base, reason: 'not_git_repo', message: 'The project directory is not a Git repository; changes cannot be viewed.' } };
  }

  const rootRes = await runGit(configured, ['rev-parse', '--show-toplevel']);
  const root = rootRes.ok ? rootRes.stdout.trim() : configured;
  const branchRes = await runGit(root, ['symbolic-ref', '--short', 'HEAD']);
  const branch = branchRes.ok ? branchRes.stdout.trim() || null : null;
  const headRes = await runGit(root, ['rev-parse', '--verify', 'HEAD']);
  return { ok: true, repo: { root, branch, hasHead: headRes.ok } };
}

export async function resolveWorkspaceRoot(dir: string): Promise<string> {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return dir;
  const inside = await runGit(dir, ['rev-parse', '--is-inside-work-tree']);
  if (inside.ok && inside.stdout.trim() === 'true') {
    const rootRes = await runGit(dir, ['rev-parse', '--show-toplevel']);
    if (rootRes.ok && rootRes.stdout.trim()) return rootRes.stdout.trim();
  }
  return dir;
}

export async function ensureGitRepo(dir: string): Promise<{ ok: boolean; initialized: boolean; message?: string }> {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return { ok: false, initialized: false, message: 'Workspace directory does not exist.' };
  }
  const inside = await runGit(dir, ['rev-parse', '--is-inside-work-tree']);
  if (inside.ok && inside.stdout.trim() === 'true') return { ok: true, initialized: false };
  const init = await runGit(dir, ['init', '-q']);
  if (!init.ok) {
    return { ok: false, initialized: false, message: init.stderr.trim() || 'Failed to initialize Git repository.' };
  }
  return { ok: true, initialized: true };
}

export async function collectProjectChanges(repoPath: string): Promise<ProjectChanges> {
  const opened = await openRepo(repoPath);
  if (!opened.ok) return opened.error;
  const { root, branch, hasHead } = opened.repo;

  const statusRes = await runGit(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  if (!statusRes.ok) {
    return {
      available: false,
      reason: 'git_error',
      message: statusRes.stderr.trim() || 'Failed to read Git status.',
      root,
      branch,
      has_head: hasHead,
      files: [],
      generated_at: Date.now(),
    };
  }

  return {
    available: true,
    root,
    branch,
    has_head: hasHead,
    files: parseStatus(statusRes.stdout),
    generated_at: Date.now(),
  };
}

interface ResolvedTaskBase {
  base: string | null;
  baseUntracked: Set<string> | null;
  startedAt: number | null;
}

async function resolveTaskBase(root: string, hasHead: boolean, options: TaskChangesOptions): Promise<ResolvedTaskBase> {
  const startedAt = options.startedAt ?? null;
  if (options.baseCommit !== null && options.baseCommit !== undefined) {
    return {
      base: options.baseCommit || null,
      baseUntracked: new Set(options.baseUntracked ?? []),
      startedAt,
    };
  }
  if (hasHead && startedAt) {
    const before = Math.floor(startedAt / 1000);
    const res = await runGit(root, ['rev-list', '-1', `--before=${before}`, 'HEAD']);
    const base = res.ok ? res.stdout.trim() : '';
    if (base) return { base, baseUntracked: null, startedAt };
  }
  return { base: null, baseUntracked: options.baseUntracked ? new Set(options.baseUntracked) : null, startedAt };
}

function parseNameStatus(output: string): GitChangeFile[] {
  const files: GitChangeFile[] = [];
  for (const raw of output.split('\n')) {
    if (!raw.trim()) continue;
    const parts = raw.split('\t');
    if (parts.length < 2) continue;
    const statusCode = parts[0].trim();
    const status = statusCode[0] || 'M';
    const filePath = parts.length >= 3 ? parts[2] : parts[1];
    if (!filePath) continue;
    files.push({
      path: filePath,
      status,
      index_status: status,
      worktree_status: '',
      staged: status !== 'D',
      unstaged: false,
      untracked: false,
    });
  }
  return files;
}

function shouldIncludeUntracked(
  root: string,
  file: GitChangeFile,
  base: ResolvedTaskBase,
): boolean {
  if (base.baseUntracked) return !base.baseUntracked.has(file.path);
  if (base.startedAt) {
    try {
      const stat = statSync(resolve(root, file.path));
      return stat.mtimeMs >= base.startedAt - 1000;
    } catch {
      return true;
    }
  }
  return true;
}

async function collectTaskEntries(
  root: string,
  hasHead: boolean,
  options: TaskChangesOptions,
): Promise<{ files: GitChangeFile[]; base: ResolvedTaskBase } | { error: string }> {
  const base = await resolveTaskBase(root, hasHead, options);
  const statusRes = await runGit(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  if (!statusRes.ok) return { error: statusRes.stderr.trim() || 'Failed to read Git status.' };
  const statusEntries = parseStatus(statusRes.stdout);
  const untracked = statusEntries.filter(
    (entry) => entry.untracked && shouldIncludeUntracked(root, entry, base),
  );

  if (base.base) {
    const diffRes = await runGit(root, ['diff', '--name-status', '-M', base.base]);
    if (!diffRes.ok) return { error: diffRes.stderr.trim() || 'Failed to read task changes.' };
    const tracked = parseNameStatus(diffRes.stdout);
    const seen = new Set(tracked.map((file) => file.path));
    for (const file of untracked) {
      if (!seen.has(file.path)) tracked.push(file);
    }
    return { files: tracked, base };
  }

  const files = statusEntries.filter((entry) => {
    if (!entry.untracked) return true;
    return shouldIncludeUntracked(root, entry, base);
  });
  return { files, base };
}

export async function snapshotGitBaseline(repoPath: string): Promise<{ baseCommit: string; untracked: string[] } | null> {
  const opened = await openRepo(repoPath);
  if (!opened.ok) return null;
  const { root } = opened.repo;
  const headRes = await runGit(root, ['rev-parse', '--verify', 'HEAD']);
  const baseCommit = headRes.ok ? headRes.stdout.trim() : '';
  const statusRes = await runGit(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  const untracked = statusRes.ok
    ? parseStatus(statusRes.stdout)
        .filter((entry) => entry.untracked)
        .map((entry) => entry.path)
    : [];
  return { baseCommit, untracked };
}

export async function collectTaskChanges(
  repoPath: string,
  options: TaskChangesOptions = {},
): Promise<ProjectChanges> {
  const opened = await openRepo(repoPath);
  if (!opened.ok) return opened.error;
  const { root, branch, hasHead } = opened.repo;
  const result = await collectTaskEntries(root, hasHead, options);
  if ('error' in result) {
    return {
      available: false,
      reason: 'git_error',
      message: result.error,
      root,
      branch,
      has_head: hasHead,
      files: [],
      generated_at: Date.now(),
    };
  }
  return {
    available: true,
    root,
    branch,
    has_head: hasHead,
    base_commit: result.base.base,
    files: result.files,
    generated_at: Date.now(),
  };
}

export async function collectTaskFileDiff(
  repoPath: string,
  filePath: string,
  options: TaskChangesOptions = {},
): Promise<GitFileDiff> {
  const path = filePath.trim();
  const base: GitFileDiff = { path, available: false, diff: '', truncated: false, binary: false };
  if (!path) return { ...base, message: 'Missing file path.' };

  const opened = await openRepo(repoPath);
  if (!opened.ok) return { ...base, message: opened.error.message };

  const { root, hasHead } = opened.repo;
  const result = await collectTaskEntries(root, hasHead, options);
  if ('error' in result) return { ...base, message: result.error };
  const entry = result.files.find((file) => file.path === path);
  if (!entry) return { ...base, message: 'This file has no changes for this task.' };
  if (entry.untracked) return untrackedFileDiff(root, entry.path);

  const baseRef = result.base.base;
  const args = baseRef
    ? ['diff', baseRef, '--no-color', '--no-ext-diff', '--unified=3', '--', entry.path]
    : hasHead
      ? ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', '--', entry.path]
      : ['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=3', '--', entry.path];
  const diffRes = await runGit(root, args);
  if (!diffRes.ok) {
    return { ...base, available: true, message: diffRes.stderr.trim() || 'Failed to read file changes.' };
  }
  const raw = diffRes.stdout;
  const binary = /^Binary files .* differ$/m.test(raw) || raw.startsWith('GIT binary patch');
  if (binary) return { ...base, available: true, binary: true, message: 'Binary file; no text diff to display.' };
  if (!raw.trim()) return { ...base, available: true, message: 'No text diff to display.' };
  const truncated = raw.length > MAX_FILE_DIFF_CHARS;
  return {
    path: entry.path,
    available: true,
    diff: truncated ? raw.slice(0, MAX_FILE_DIFF_CHARS) : raw,
    truncated,
    binary: false,
  };
}

function untrackedFileDiff(root: string, path: string): GitFileDiff {
  const base: GitFileDiff = { path, available: true, diff: '', truncated: false, binary: false };
  const abs = resolve(root, path);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { ...base, available: false, message: 'File path is outside the project directory.' };
  }
  try {
    const stat = statSync(abs);
    if (!stat.isFile()) return { ...base, message: 'Not a previewable file.' };
    if (stat.size > MAX_UNTRACKED_BYTES) {
      return { ...base, binary: true, truncated: true, message: 'File is too large to preview.' };
    }
    const data = readFileSync(abs);
    if (looksBinary(path, data)) {
      return { ...base, binary: true, message: 'Binary file; no text diff to display.' };
    }
    const text = data.toString('utf8');
    if (!text) return { ...base, message: 'Empty file.' };
    const body = (text.endsWith('\n') ? text.slice(0, -1) : text)
      .split('\n')
      .map((line) => `+${line}`)
      .join('\n');
    const lineCount = body.split('\n').length;
    const full = `diff --git a/${path} b/${path}\nnew file\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lineCount} @@\n${body}`;
    const truncated = full.length > MAX_FILE_DIFF_CHARS;
    return { ...base, diff: truncated ? full.slice(0, MAX_FILE_DIFF_CHARS) : full, truncated };
  } catch {
    return { ...base, message: 'Unable to read file contents.' };
  }
}

export async function collectFileDiff(repoPath: string, filePath: string): Promise<GitFileDiff> {
  const path = filePath.trim();
  const base: GitFileDiff = { path, available: false, diff: '', truncated: false, binary: false };
  if (!path) return { ...base, message: 'Missing file path.' };

  const opened = await openRepo(repoPath);
  if (!opened.ok) return { ...base, message: opened.error.message };

  const { root, hasHead } = opened.repo;
  const statusRes = await runGit(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  if (!statusRes.ok) return { ...base, message: statusRes.stderr.trim() || 'Failed to read Git status.' };

  const entry = parseStatus(statusRes.stdout).find((file) => file.path === path);
  if (!entry) return { ...base, message: 'This file has no current changes.' };
  if (entry.untracked) return untrackedFileDiff(root, entry.path);

  const args = hasHead
    ? ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', '--', entry.path]
    : ['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=3', '--', entry.path];
  const diffRes = await runGit(root, args);
  if (!diffRes.ok) {
    return { ...base, available: true, message: diffRes.stderr.trim() || 'Failed to read file changes.' };
  }
  const raw = diffRes.stdout;
  const binary = /^Binary files .* differ$/m.test(raw) || raw.startsWith('GIT binary patch');
  if (binary) return { ...base, available: true, binary: true, message: 'Binary file; no text diff to display.' };
  if (!raw.trim()) return { ...base, available: true, message: 'No text diff to display.' };

  const truncated = raw.length > MAX_FILE_DIFF_CHARS;
  return {
    path: entry.path,
    available: true,
    diff: truncated ? raw.slice(0, MAX_FILE_DIFF_CHARS) : raw,
    truncated,
    binary: false,
  };
}
