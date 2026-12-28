import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { dataDir, dbFile } from '../daemon/src/paths';
import { seedStore, type SeedData } from '../daemon/src/seed';
import { Store } from '../daemon/src/store';

const DEFAULT_SEED_DATA: SeedData = {
  agents: [
    {
      name: 'CodeBuddy',
      provider: 'codebuddy',
      description: 'Local CodeBuddy Agent Runtime for coding and general tasks.',
    },
    {
      name: 'Claude Code',
      provider: 'claude',
      description: 'Local Claude Code Agent Runtime.',
    },
  ],
  projects: [
    {
      name: 'Website Redesign',
      key: 'WEB',
      description: 'Homepage and docs site redesign to refine content, visual design, and frontend implementation.',
      issues: [
        {
          title: 'Refactor the homepage hero section',
          description: 'Clarify the information hierarchy above the fold, highlight key value props and the primary CTA, and avoid new fonts.',
          status: 'todo',
          priority: 'high',
          assignee: 'CodeBuddy',
          comments: [{ body: 'Follow the existing spacing rhythm and keep the headline to two lines max.' }],
        },
        {
          title: 'Unify button radii and colors',
          description: 'Standardize border radius, spacing, and hover states for primary and secondary buttons, and sync docs examples.',
          status: 'in_review',
          priority: 'medium',
          assignee: 'CodeBuddy',
          output: 'Unified primary and secondary button radii and spacing, and synced the docs examples.',
          comments: [{ body: 'Make the primary button hover color a bit darker.' }],
        },
        {
          title: 'Evaluate a blog section',
          description: 'Draft a section structure and two sample posts before deciding whether to launch it.',
          status: 'backlog',
          priority: 'low',
        },
        {
          title: 'Fix mobile horizontal overflow',
          description: 'Investigate horizontal overflow from code blocks and tables on narrow screens.',
          status: 'done',
          priority: 'urgent',
          assignee: 'CodeBuddy',
          output: 'Fixed horizontal overflow from code blocks on narrow screens and verified at 375px and 390px widths.',
        },
      ],
    },
    {
      name: 'Personal Productivity Tools',
      key: 'TOOLS',
      description: 'Collect ideas for local scripts, automation, and multimodal generation utilities.',
      issues: [
        {
          title: 'Organize common directory shortcuts',
          description: 'Turn frequently opened project directories into a list with one-click navigation.',
          status: 'todo',
          priority: 'medium',
        },
        {
          title: 'Research video and image generation workflows',
          description: 'Verify that non-coding tasks support screenshot feedback in comments, project change inspection, and follow-up runs after reopening.',
          status: 'backlog',
          priority: 'medium',
        },
      ],
    },
  ],
};

const HELP = `Litecode seed

Usage:
  bun run seed                         Write default sample data
  bun run seed --file <seed.json>      Use custom JSON data
  bun run seed --reset                 Clear existing projects and Agents before seeding
  bun run seed --file seed.json --reset

Notes:
  - Writes to LITECODE_HOME or ~/.litecode/litecode.db by default
  - Re-running skips projects/Agents with the same name and tasks with the same title
  - Custom JSON supports projects / agents / issues / comments; comments can reference local images with attachments
  - Quit Litecode completely before running, then reopen the app to see the changes`;

interface CliOptions {
  file?: string;
  reset: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { reset: false, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--reset') {
      options.reset = true;
    } else if (arg === '--file' || arg === '-f') {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} requires a JSON file path`);
      options.file = value;
      index++;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function readSeedFile(file: string): SeedData {
  const absolute = resolve(file);
  if (!existsSync(absolute)) throw new Error(`Seed file not found: ${absolute}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch {
    throw new Error('Seed file is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Seed file root must be an object');
  }
  const data = parsed as SeedData;
  if (data.projects !== undefined && !Array.isArray(data.projects)) {
    throw new Error('Seed file projects must be an array');
  }
  if (data.agents !== undefined && !Array.isArray(data.agents)) {
    throw new Error('Seed file agents must be an array');
  }
  for (const project of data.projects ?? []) {
    if (!project || typeof project !== 'object' || typeof project.name !== 'string' || !project.name.trim()) {
      throw new Error('Each project requires a name');
    }
    if (project.issues !== undefined && !Array.isArray(project.issues)) {
      throw new Error(`Project "${project.name}" issues must be an array`);
    }
    for (const issue of project.issues ?? []) {
      if (!issue || typeof issue !== 'object' || typeof issue.title !== 'string' || !issue.title.trim()) {
        throw new Error(`Each issue in project "${project.name}" requires a title`);
      }
    }
  }
  return data;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const data = options.file ? readSeedFile(options.file) : DEFAULT_SEED_DATA;
  const baseDir = options.file ? dirname(resolve(options.file!)) : process.cwd();
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  const store = new Store(dbFile());
  try {
    const summary = seedStore(store, data, { reset: options.reset, baseDir });
    console.log(`Data directory: ${dataDir()}`);
    if (options.reset) console.log('Cleared existing projects and Agents.');
    console.log(
      `Added: ${summary.projects} projects, ${summary.agents} Agents, ${summary.issues} tasks, ${summary.comments} comments, ${summary.runs} sample runs, ${summary.attachments} screenshots`,
    );
    if (summary.skipped.projects || summary.skipped.agents || summary.skipped.issues) {
      console.log(
        `Skipped existing: ${summary.skipped.projects} projects, ${summary.skipped.agents} Agents, ${summary.skipped.issues} tasks`,
      );
    }
    console.log('If Litecode is running, quit and reopen it to refresh the UI.');
  } finally {
    store.close();
  }
}

try {
  main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (/locked|busy/i.test(message)) {
    console.error('Seed failed: the database is busy. Quit Litecode completely and try again.');
  } else {
    console.error(`Seed failed: ${message}`);
  }
  process.exit(1);
}
