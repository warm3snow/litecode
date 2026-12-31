import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function write(rel: string, text: string): void {
  writeFileSync(join(root, rel), text);
}

function bump(version: string): void {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Invalid SemVer version: ${version}`);
  }
  const config = JSON.parse(read('app/src-tauri/tauri.conf.json')) as { version: string };
  const previous = config.version;
  if (previous === version) throw new Error(`Version is already ${version}`);
  const today = new Date().toISOString().slice(0, 10);

  const replace = (rel: string, pairs: Array<[string, string]>): void => {
    let text = read(rel);
    for (const [from, to] of pairs) {
      if (!text.includes(from)) throw new Error(`${rel} is missing ${JSON.stringify(from)}`);
      text = text.split(from).join(to);
    }
    write(rel, text);
  };

  replace('package.json', [[`"version": "${previous}"`, `"version": "${version}"`]]);
  replace('daemon/package.json', [[`"version": "${previous}"`, `"version": "${version}"`]]);
  replace('app/package.json', [[`"version": "${previous}"`, `"version": "${version}"`]]);
  replace('app/src-tauri/tauri.conf.json', [[`"version": "${previous}"`, `"version": "${version}"`]]);
  replace('app/src-tauri/Cargo.toml', [[`version = "${previous}"`, `version = "${version}"`]]);
  replace('app/src-tauri/Cargo.lock', [[`name = "litecode"\nversion = "${previous}"`, `name = "litecode"\nversion = "${version}"`]]);
  replace('daemon/src/version.ts', [[`export const VERSION = '${previous}';`, `export const VERSION = '${version}';`]]);
  const citation = read('CITATION.cff');
  if (!citation.includes(`version: ${previous}`)) throw new Error('CITATION.cff is missing version');
  write(
    'CITATION.cff',
    citation
      .replace(`version: ${previous}`, `version: ${version}`)
      .replace(/date-released: .*/, `date-released: ${today}`),
  );
  replace('README.md', [[`litecode-${previous}-`, `litecode-${version}-`]]);
  replace('README.zh-CN.md', [[`litecode-${previous}-`, `litecode-${version}-`]]);
  replace('.github/workflows/release.yml', [[`litecode-${previous}-`, `litecode-${version}-`]]);
  replace('site/index.html', [
    [`"softwareVersion": "${previous}"`, `"softwareVersion": "${version}"`],
    [`v${previous} · Free and open source`, `v${version} · Free and open source`],
    [`litecode-${previous}-`, `litecode-${version}-`],
  ]);
  replace('site/locales.js', [[`v${previous} · Free and open source`, `v${version} · Free and open source`], [`v${previous} · 免费开源`, `v${version} · 免费开源`]]);
  for (const rel of ['llms.txt', 'site/llms.txt']) {
    replace(rel, [
      [`**Current version:** ${previous}.`, `**Current version:** ${version}.`],
      [`## What's new in ${previous}`, `## What's new in ${version}`],
    ]);
  }
  const sitemap = read('site/sitemap.xml');
  if (!sitemap.includes('<lastmod>')) throw new Error('site/sitemap.xml is missing lastmod');
  write('site/sitemap.xml', sitemap.replace(/<lastmod>[^<]+<\/lastmod>/, `<lastmod>${today}</lastmod>`));

  const changelog = read('CHANGELOG.md');
  if (!changelog.includes(`## [${version}]`)) {
    const entry = `## [${version}] - ${today}\n\n### Changed\n\n- Describe changes for this release.\n\n### Release artifacts\n\n- macOS arm64: \`litecode-${version}-macos-arm64.dmg\`\n- macOS x64: \`litecode-${version}-macos-x64.dmg\`\n- Linux x64: \`litecode-${version}-linux-x64.deb\`, \`litecode-${version}-linux-x64.AppImage\`\n- Windows x64: \`litecode-${version}-windows-x64-setup.exe\`\n\n`;
    const marker = '## [';
    const index = changelog.indexOf(marker);
    if (index < 0) throw new Error('CHANGELOG.md has no version sections');
    write('CHANGELOG.md', `${changelog.slice(0, index)}${entry}${changelog.slice(index)}`);
  }

  console.log(`Bumped ${previous} -> ${version}. Review CHANGELOG.md and run check:versions.`);
}

const next = process.argv[2];
if (!next) {
  console.error('Usage: bun run scripts/bump-version.ts <x.y.z>');
  process.exit(1);
}
bump(next);
