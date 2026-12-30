import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveWorkspaceFile,
  searchWorkspaceFiles,
} from '../src/files';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'litecode-files-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'drafts', 'nested'), { recursive: true });
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'config'), '[core]\n');
  writeFileSync(join(dir, 'drafts', 'article.md'), '# Hello\n');
  writeFileSync(join(dir, 'drafts', 'nested', 'notes.txt'), 'line one\nline two\n');
  writeFileSync(join(dir, 'cover.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
  writeFileSync(join(dir, 'archive.bin'), Buffer.from([0x00, 0x01, 0x02]));
  writeFileSync(join(dir, '.DS_Store'), 'junk');
  return dir;
}

describe('workspace files', () => {
  test('lists directories lazily, dirs first, hiding .git and .DS_Store', async () => {
    const dir = makeWorkspace();
    const root = await listWorkspaceDirectory(dir);
    expect(root.available).toBe(true);
    expect(root.root).toBe(dir);
    expect(root.entries.map((entry) => `${entry.type}:${entry.name}`)).toEqual([
      'dir:drafts',
      'file:archive.bin',
      'file:cover.png',
    ]);

    const drafts = await listWorkspaceDirectory(dir, 'drafts');
    expect(drafts.available).toBe(true);
    expect(drafts.path).toBe('drafts');
    expect(drafts.entries.map((entry) => entry.path)).toEqual(['drafts/nested', 'drafts/article.md']);
  });

  test('previews markdown, text, images and binary files', async () => {
    const dir = makeWorkspace();
    const markdown = await readWorkspaceFile(dir, 'drafts/article.md');
    expect(markdown.available).toBe(true);
    expect(markdown.kind).toBe('markdown');
    expect(markdown.content).toBe('# Hello\n');

    const text = await readWorkspaceFile(dir, 'drafts/nested/notes.txt');
    expect(text.kind).toBe('text');
    expect(text.content).toContain('line two');

    const image = await readWorkspaceFile(dir, 'cover.png');
    expect(image.available).toBe(true);
    expect(image.kind).toBe('image');
    expect(image.mime).toBe('image/png');

    const binary = await readWorkspaceFile(dir, 'archive.bin');
    expect(binary.available).toBe(true);
    expect(binary.kind).toBe('binary');

    const directory = await readWorkspaceFile(dir, 'drafts');
    expect(directory.available).toBe(false);
  });

  test('blocks path traversal and symlink escapes', async () => {
    const dir = makeWorkspace();
    const outside = mkdtempSync(join(tmpdir(), 'litecode-outside-'));
    tempDirs.push(outside);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    const { symlinkSync } = await import('node:fs');
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'escape.txt'));

    const traversal = await readWorkspaceFile(dir, '../secret.txt');
    expect(traversal.available).toBe(false);
    const escaped = await readWorkspaceFile(dir, 'escape.txt');
    expect(escaped.available).toBe(false);
    const raw = await resolveWorkspaceFile(dir, '../secret.txt');
    expect(raw.ok).toBe(false);
    const rawEscape = await resolveWorkspaceFile(dir, 'escape.txt');
    expect(rawEscape.ok).toBe(false);
  });

  test('searches workspace files while skipping heavy directories', async () => {
    const dir = makeWorkspace();
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'pkg', 'notes.txt'), 'ignored');

    const results = await searchWorkspaceFiles(dir, 'notes');
    expect(results.available).toBe(true);
    expect(results.results.map((entry) => entry.path)).toEqual(['drafts/nested/notes.txt']);
    expect(results.truncated).toBe(false);

    const empty = await searchWorkspaceFiles(dir, '   ');
    expect(empty.available).toBe(true);
    expect(empty.results).toEqual([]);
  });
});
