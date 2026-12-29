import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectFileDiff, collectProjectChanges, collectTaskChanges, collectTaskFileDiff, ensureGitRepo, snapshotGitBaseline } from '../src/git';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'litecode-git-'));
  tempDirs.push(dir);
  return dir;
}

async function git(cwd: string, args: string[]): Promise<void> {
  const proc = Bun.spawn({
    cmd: ['git', '-C', cwd, ...args],
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed: ${stderr}`);
}

async function initRepo(dir: string): Promise<void> {
  await git(dir, ['init']);
  await git(dir, ['config', 'user.email', 'test@example.com']);
  await git(dir, ['config', 'user.name', 'Litecode Test']);
}

describe('ensureGitRepo', () => {
  test('initializes a plain directory once and keeps existing repositories', async () => {
    const dir = makeTempDir();
    const first = await ensureGitRepo(dir);
    expect(first.ok).toBe(true);
    expect(first.initialized).toBe(true);
    expect((await collectProjectChanges(dir)).available).toBe(true);

    const second = await ensureGitRepo(dir);
    expect(second.ok).toBe(true);
    expect(second.initialized).toBe(false);

    expect((await ensureGitRepo(join(dir, 'missing'))).ok).toBe(false);
  });
});

describe('collectProjectChanges', () => {
  test('reports unavailable states clearly', async () => {
    expect((await collectProjectChanges('')).reason).toBe('not_configured');
    const dir = makeTempDir();
    expect((await collectProjectChanges(join(dir, 'missing'))).reason).toBe('missing_dir');
    expect((await collectProjectChanges(dir)).reason).toBe('not_git_repo');
  });

  test('collects tracked diff, status entries and untracked previews', async () => {
    const dir = makeTempDir();
    await initRepo(dir);
    writeFileSync(join(dir, 'app.txt'), 'hello\nworld\n');
    await git(dir, ['add', 'app.txt']);
    await git(dir, ['commit', '-m', 'init']);

    writeFileSync(join(dir, 'app.txt'), 'hello\nchanged\n');
    writeFileSync(join(dir, 'new.txt'), 'brand new\n');
    writeFileSync(join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));

    const changes = await collectProjectChanges(dir);
    expect(changes.available).toBe(true);
    expect(changes.has_head).toBe(true);
    expect(changes.branch).toBeString();

    const byPath = Object.fromEntries(changes.files.map((file) => [file.path, file]));
    expect(byPath['app.txt'].status).toBe('M');
    expect(byPath['app.txt'].unstaged).toBe(true);
    expect(byPath['new.txt'].untracked).toBe(true);
    expect(byPath['image.png'].untracked).toBe(true);

    const appDiff = await collectFileDiff(dir, 'app.txt');
    expect(appDiff.available).toBe(true);
    expect(appDiff.diff).toContain('-world');
    expect(appDiff.diff).toContain('+changed');

    const newDiff = await collectFileDiff(dir, 'new.txt');
    expect(newDiff.available).toBe(true);
    expect(newDiff.diff).toContain('+brand new');

    const imageDiff = await collectFileDiff(dir, 'image.png');
    expect(imageDiff.available).toBe(true);
    expect(imageDiff.binary).toBe(true);

    const unchanged = await collectFileDiff(dir, 'untouched.txt');
    expect(unchanged.available).toBe(false);
  });

  test('handles an unborn repository with staged and untracked files', async () => {
    const dir = makeTempDir();
    await initRepo(dir);
    writeFileSync(join(dir, 'staged.txt'), 'stage me\n');
    await git(dir, ['add', 'staged.txt']);
    writeFileSync(join(dir, 'loose.txt'), 'loose\n');

    const changes = await collectProjectChanges(dir);
    expect(changes.available).toBe(true);
    expect(changes.has_head).toBe(false);
    expect(changes.files.some((file) => file.path === 'loose.txt' && file.untracked)).toBe(true);
    const stagedDiff = await collectFileDiff(dir, 'staged.txt');
    expect(stagedDiff.diff).toContain('+stage me');
    const looseDiff = await collectFileDiff(dir, 'loose.txt');
    expect(looseDiff.diff).toContain('+loose');
  });
});


describe('task changes', () => {
  test('includes committed files and excludes pre-existing untracked files', async () => {
    const dir = makeTempDir();
    await initRepo(dir);
    writeFileSync(join(dir, 'base.txt'), 'base\n');
    await git(dir, ['add', 'base.txt']);
    await git(dir, ['commit', '-m', 'init']);

    writeFileSync(join(dir, 'old-leftover.md'), 'already here\n');
    const baseline = await snapshotGitBaseline(dir);
    expect(baseline).toBeTruthy();
    expect(baseline!.untracked).toContain('old-leftover.md');

    mkdirSync(join(dir, 'drafts'), { recursive: true });
    mkdirSync(join(dir, 'artifacts', 'tool'), { recursive: true });
    writeFileSync(join(dir, 'drafts', 'article.md'), '# Draft\n');
    writeFileSync(join(dir, 'artifacts', 'tool', 'README.md'), '# Toolkit\n');
    writeFileSync(join(dir, 'base.txt'), 'changed\n');
    await git(dir, ['add', 'drafts/article.md', 'artifacts/tool/README.md', 'base.txt']);
    await git(dir, ['commit', '-m', 'task commit']);

    writeFileSync(join(dir, 'notes.txt'), 'uncommitted note\n');

    const changes = await collectTaskChanges(dir, {
      baseCommit: baseline!.baseCommit,
      baseUntracked: baseline!.untracked,
    });
    expect(changes.available).toBe(true);
    const paths = changes.files.map((file) => file.path).sort();
    expect(paths).toEqual(['artifacts/tool/README.md', 'base.txt', 'drafts/article.md', 'notes.txt']);
    expect(changes.files.find((file) => file.path === 'drafts/article.md')?.status).toBe('A');
    expect(changes.files.find((file) => file.path === 'base.txt')?.status).toBe('M');
    expect(changes.files.find((file) => file.path === 'notes.txt')?.untracked).toBe(true);

    const committedDiff = await collectTaskFileDiff(dir, 'drafts/article.md', {
      baseCommit: baseline!.baseCommit,
      baseUntracked: baseline!.untracked,
    });
    expect(committedDiff.available).toBe(true);
    expect(committedDiff.diff).toContain('+# Draft');
  });

  test('legacy tasks fall back to commits after the task start time', async () => {
    const dir = makeTempDir();
    await initRepo(dir);
    writeFileSync(join(dir, 'first.txt'), 'first\n');
    await git(dir, ['add', 'first.txt']);
    await git(dir, ['commit', '-m', 'existing']);

    const startedAt = Date.now();
    await Bun.sleep(1100);
    writeFileSync(join(dir, 'later.txt'), 'later\n');
    await git(dir, ['add', 'later.txt']);
    await git(dir, ['commit', '-m', 'after task start']);

    const changes = await collectTaskChanges(dir, { startedAt });
    expect(changes.available).toBe(true);
    expect(changes.files.some((file) => file.path === 'later.txt')).toBe(true);
    expect(changes.files.some((file) => file.path === 'first.txt')).toBe(false);
  });
});
