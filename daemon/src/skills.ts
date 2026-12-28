import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { LocalSkill, SkillDetail, SkillFile } from './types';

const MAX_LOCAL_SKILL_DEPTH = 3;
const MAX_SKILL_CONTENT_BYTES = 512 * 1024;
const MAX_SKILL_FILE_BYTES = 1024 * 1024;
const MAX_SKILL_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_SKILL_FILES = 100;

interface LocalSkillRoot {
  path: string;
  provider: 'universal';
  root: 'universal';
}

export interface LocalSkillBundle {
  name: string;
  description: string;
  content: string;
  files: SkillFile[];
}

export interface MaterializedSkill {
  name: string;
  description: string;
  path: string;
  dir: string;
}

function localSkillRoots(home: string): LocalSkillRoot[] {
  return [{ path: join(home, '.agents', 'skills'), provider: 'universal', root: 'universal' }];
}

function parseFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/);
  const result: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const field = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!field) continue;
    const key = field[1];
    const raw = field[2].trim();
    if (/^[|>][-+]?$/.test(raw)) {
      const folded = raw.startsWith('>');
      const collected: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
        i++;
        collected.push(lines[i].replace(/^\s{1,2}/, ''));
      }
      result[key] = folded ? collected.join(' ').trim() : collected.join('\n').trim();
    } else {
      result[key] = raw.replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { name: result.name, description: result.description };
}

function countFiles(dir: string): number {
  let count = 0;
  const visited = new Set<string>();
  const walk = (current: string): void => {
    let real: string;
    try {
      real = realpathSync(current);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(current, entry.name);
      try {
        const stat = statSync(abs);
        if (stat.isDirectory()) walk(abs);
        else if (stat.isFile()) count++;
      } catch {
        /* skip broken link */
      }
    }
  };
  walk(dir);
  return count;
}

export function discoverLocalSkills(homeDir: string = process.env.LITECODE_SKILLS_HOME?.trim() || homedir()): LocalSkill[] {
  const skills: LocalSkill[] = [];
  const seenNames = new Set<string>();
  const walkRoot = (root: LocalSkillRoot, dir: string, depth: number, visited: Set<string>): void => {
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const skillDir = join(dir, entry.name);
      try {
        if (!statSync(skillDir).isDirectory()) continue;
      } catch {
        continue;
      }
      const skillFile = join(skillDir, 'SKILL.md');
      if (existsSync(skillFile)) {
        try {
          const content = readFileSync(skillFile, 'utf8');
          const meta = parseFrontmatter(content);
          const name = (meta.name ?? entry.name).trim() || entry.name;
          if (seenNames.has(name.toLowerCase())) continue;
          seenNames.add(name.toLowerCase());
          skills.push({
            key: relative(root.path, skillDir).split(sep).join('/'),
            name,
            description: (meta.description ?? '').trim(),
            source_path: skillDir,
            provider: root.provider,
            root: root.root,
            file_count: countFiles(skillDir),
          });
        } catch {
          /* unreadable skill */
        }
        continue;
      }
      if (depth < MAX_LOCAL_SKILL_DEPTH) walkRoot(root, skillDir, depth + 1, visited);
    }
  };
  for (const root of localSkillRoots(homeDir)) {
    if (!existsSync(root.path)) continue;
    walkRoot(root, root.path, 0, new Set<string>());
  }
  return skills;
}

function readSupportingFiles(skillDir: string, mainFile: string): SkillFile[] {
  const files: SkillFile[] = [];
  let totalBytes = 0;
  const visited = new Set<string>();
  const walk = (dir: string): void => {
    if (files.length >= MAX_SKILL_FILES || totalBytes >= MAX_SKILL_TOTAL_BYTES) return;
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const abs = join(dir, entry.name);
      let stat;
      try {
        stat = statSync(abs);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!stat.isFile() || abs === mainFile) continue;
      if (files.length >= MAX_SKILL_FILES) return;
      try {
        if (stat.size > MAX_SKILL_FILE_BYTES || totalBytes + stat.size > MAX_SKILL_TOTAL_BYTES) continue;
        const data = readFileSync(abs);
        if (data.subarray(0, 8192).includes(0)) continue;
        const rel = relative(skillDir, abs).split(sep).join('/');
        if (!rel || rel.startsWith('..')) continue;
        files.push({ path: rel, content: data.toString('utf8') });
        totalBytes += data.length;
      } catch {
        /* skip unreadable supporting file */
      }
    }
  };
  walk(skillDir);
  return files;
}

export function readLocalSkillBundle(sourcePath: string): LocalSkillBundle | null {
  const normalized = resolve(sourcePath);
  const skillFile = join(normalized, 'SKILL.md');
  if (!existsSync(skillFile)) return null;
  const raw = readFileSync(skillFile);
  const content = raw.subarray(0, MAX_SKILL_CONTENT_BYTES).toString('utf8');
  const meta = parseFrontmatter(content);
  const name = (meta.name ?? basename(normalized)).trim() || basename(normalized);
  return {
    name,
    description: (meta.description ?? '').trim(),
    content,
    files: readSupportingFiles(normalized, skillFile),
  };
}

function slugifySkillName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'skill';
}

function ensureSkillFrontmatter(content: string, name: string, description: string): string {
  const trimmed = content.trimStart();
  const cleanDescription = description.replace(/\s+/g, ' ').trim();
  if (trimmed.startsWith('---')) {
    const match = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (match) {
      const head = match[1];
      const extra: string[] = [];
      if (!/^name:/m.test(head)) extra.push(`name: ${name}`);
      if (cleanDescription && !/^description:/m.test(head)) extra.push(`description: ${cleanDescription}`);
      if (extra.length === 0) return trimmed;
      return `---\n${head}\n${extra.join('\n')}\n---\n${match[2]}`;
    }
  }
  const lines = ['---', `name: ${name}`];
  if (cleanDescription) lines.push(`description: ${cleanDescription}`);
  lines.push('---', '', trimmed);
  return lines.join('\n');
}

export function materializeSkills(skills: SkillDetail[], baseDir: string): MaterializedSkill[] {
  mkdirSync(baseDir, { recursive: true });
  const taken = new Set<string>();
  return skills.map((skill) => {
    const base = slugifySkillName(skill.name);
    let slug = base;
    let attempt = 2;
    while (taken.has(slug)) slug = `${base}-${attempt++}`;
    taken.add(slug);
    const dir = join(baseDir, slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), ensureSkillFrontmatter(skill.content, slug, skill.description));
    for (const file of skill.files) {
      const target = resolve(dir, file.path);
      if (target !== dir && !target.startsWith(dir + sep)) continue;
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    return {
      name: skill.name,
      description: skill.description,
      path: join(dir, 'SKILL.md'),
      dir,
    };
  });
}
