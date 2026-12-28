import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverLocalSkills, materializeSkills, readLocalSkillBundle } from '../src/skills';
import type { SkillDetail } from '../src/types';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'litecode-skills-'));
  tempDirs.push(dir);
  return dir;
}

function writeSkill(root: string, rel: string, content: string): string {
  const dir = join(root, rel);
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), content);
  writeFileSync(join(dir, 'scripts', 'helper.sh'), 'echo helper\n');
  return dir;
}

describe('local skills', () => {
  test('discovers skills only from the shared ~/.agents/skills root', () => {
    const home = makeTempDir();
    const content = '---\nname: review-helper\ndescription: |\n  Reviews changes\n  before merge\n---\n# Body\n';
    writeSkill(join(home, '.claude'), 'skills/claude-only', content);
    writeSkill(join(home, '.codebuddy'), 'skills/codebuddy-only', content);
    writeSkill(join(home, '.agents'), 'skills/review-helper', content);
    writeSkill(join(home, '.agents'), 'skills/article-writing', '---\nname: article-writing\ndescription: Writes\n---\nbody');

    const skills = discoverLocalSkills(home);
    expect(skills.map((skill) => skill.name)).toEqual(['article-writing', 'review-helper']);
    const review = skills.find((skill) => skill.name === 'review-helper')!;
    expect(review.description).toBe('Reviews changes\nbefore merge');
    expect(review.root).toBe('universal');
    expect(review.provider).toBe('universal');
    expect(review.file_count).toBe(2);
    expect(skills.some((skill) => skill.name === 'claude-only' || skill.name === 'codebuddy-only')).toBe(false);
  });

  test('follows symlinked skill directories', () => {
    const home = makeTempDir();
    const real = writeSkill(join(home, 'source'), 'linked-skill', '---\nname: linked-skill\ndescription: linked\n---\nbody');
    const universalRoot = join(home, '.agents', 'skills');
    mkdirSync(universalRoot, { recursive: true });
    symlinkSync(real, join(universalRoot, 'linked-skill'));
    const skills = discoverLocalSkills(home);
    expect(skills.map((skill) => skill.name)).toEqual(['linked-skill']);
    expect(skills[0].provider).toBe('universal');
    expect(skills[0].file_count).toBe(2);
  });

  test('reads a skill bundle with supporting files', () => {
    const home = makeTempDir();
    const dir = writeSkill(
      join(home, '.agents'),
      'skills/design-check',
      '---\nname: design-check\ndescription: Check UI\n---\n# Steps\n',
    );
    const bundle = readLocalSkillBundle(dir)!;
    expect(bundle.name).toBe('design-check');
    expect(bundle.description).toBe('Check UI');
    expect(bundle.content).toContain('# Steps');
    expect(bundle.files).toEqual([{ path: 'scripts/helper.sh', content: 'echo helper\n' }]);
  });

  test('materializes skills with frontmatter and safe supporting files', () => {
    const target = makeTempDir();
    const skills: SkillDetail[] = [
      {
        id: 's1',
        name: 'My Skill',
        description: 'Does things',
        content: '# Body content',
        file_count: 1,
        agent_count: 0,
        created_at: 1,
        updated_at: 1,
        files: [
          { path: 'scripts/run.sh', content: 'echo hi' },
          { path: '../escape.txt', content: 'nope' },
        ],
      },
      {
        id: 's2',
        name: 'My-Skill',
        description: '',
        content: '---\nname: existing\n---\nbody',
        file_count: 0,
        agent_count: 0,
        created_at: 1,
        updated_at: 1,
        files: [],
      },
    ];
    const materialized = materializeSkills(skills, target);
    expect(materialized).toHaveLength(2);
    expect(materialized[0].path).toBe(join(target, 'my-skill', 'SKILL.md'));
    expect(materialized[1].path).toBe(join(target, 'my-skill-2', 'SKILL.md'));
    const main = readFileSync(materialized[0].path, 'utf8');
    expect(main).toContain('name: my-skill');
    expect(main).toContain('description: Does things');
    expect(main).toContain('# Body content');
    expect(existsSync(join(target, 'my-skill', 'scripts', 'run.sh'))).toBe(true);
    expect(existsSync(join(target, 'escape.txt'))).toBe(false);
    expect(existsSync(join(target, 'my-skill', 'SKILL.md'))).toBe(true);
  });
});
