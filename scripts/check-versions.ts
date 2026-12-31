import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function fail(message: string): never {
  console.error(`version check failed: ${message}`);
  process.exit(1);
}

function expectIncludes(rel: string, needle: string): void {
  const text = read(rel);
  if (!text.includes(needle)) fail(`${rel} is missing ${JSON.stringify(needle)}`);
}

function expectPattern(rel: string, pattern: RegExp, label: string): void {
  const text = read(rel);
  if (!pattern.test(text)) fail(`${rel} does not match ${label}`);
}

const tauriConfig = JSON.parse(read('app/src-tauri/tauri.conf.json')) as { version?: string };
const version = tauriConfig.version?.trim();
if (!version) fail('app/src-tauri/tauri.conf.json has no version');

expectIncludes('package.json', `"version": "${version}"`);
expectIncludes('daemon/package.json', `"version": "${version}"`);
expectIncludes('app/package.json', `"version": "${version}"`);
expectPattern('app/src-tauri/Cargo.toml', new RegExp(`^version = "${version.replace(/\./g, '\\.')}"$`, 'm'), 'Cargo.toml version');
expectIncludes('app/src-tauri/Cargo.lock', `name = "litecode"\nversion = "${version}"`);
expectIncludes('daemon/src/version.ts', `export const VERSION = '${version}';`);
expectIncludes('CITATION.cff', `version: ${version}`);

for (const rel of ['README.md', 'README.zh-CN.md', 'site/index.html']) {
  expectPattern(rel, new RegExp(`litecode-${version.replace(/\./g, '\\.')}-`), `litecode-${version}- asset names`);
}
expectIncludes('.github/workflows/release.yml', `litecode-${version}-`);
expectIncludes('site/index.html', `"softwareVersion": "${version}"`);
expectIncludes('site/index.html', `v${version} · Free and open source`);
expectIncludes('site/locales.js', `v${version} · Free and open source`);
for (const rel of ['llms.txt', 'site/llms.txt']) {
  expectIncludes(rel, `**Current version:** ${version}.`);
  expectIncludes(rel, `## What's new in ${version}`);
}
expectIncludes('CHANGELOG.md', `## [${version}]`);

if (read('llms.txt') !== read('site/llms.txt')) {
  fail('llms.txt and site/llms.txt are out of sync');
}

console.log(`version ${version} is consistent across release files`);
