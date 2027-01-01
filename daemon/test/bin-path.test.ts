import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { augmentedPath, findExecutable } from '../src/bin-path';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'litecode-home-'));
  tempDirs.push(home);
  return home;
}

function makeBin(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, '#!/bin/sh\necho 1.0.0\n');
  chmodSync(file, 0o755);
  return file;
}

describe('bin-path', () => {
  test('finds CLIs installed through node version managers and pnpm', () => {
    const home = makeHome();
    const nvm = makeBin(join(home, '.nvm', 'versions', 'node', 'v22.11.0', 'bin'), 'nvm-only-cli');
    const fnm = makeBin(join(home, '.fnm', 'node-versions', 'v20.18.0', 'installation', 'bin'), 'fnm-only-cli');
    const mise = makeBin(join(home, '.local', 'share', 'mise', 'installs', 'node', '22.3.0', 'bin'), 'mise-only-cli');
    const pnpm = makeBin(join(home, 'Library', 'pnpm'), 'pnpm-only-cli');
    expect(findExecutable('nvm-only-cli', { path: '', home })).toBe(nvm);
    expect(findExecutable('fnm-only-cli', { path: '', home })).toBe(fnm);
    expect(findExecutable('mise-only-cli', { path: '', home })).toBe(mise);
    expect(findExecutable('pnpm-only-cli', { path: '', home })).toBe(pnpm);
  });

  test('augmentedPath keeps base entries first and appends common install locations', () => {
    const home = makeHome();
    const parts = augmentedPath('/usr/bin', home).split(delimiter);
    expect(parts[0]).toBe('/usr/bin');
    expect(parts).toContain(join(home, '.local', 'bin'));
    expect(parts).toContain(join(home, 'Library', 'pnpm'));
    expect(new Set(parts).size).toBe(parts.length);
  });
});
