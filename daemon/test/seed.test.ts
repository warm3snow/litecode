import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test } from 'bun:test';
import { seedStore, type SeedData } from '../src/seed';
import { Store } from '../src/store';

let store: Store;
let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'litecode-seed-test-'));
  store = new Store(':memory:', { attachmentsDir: join(tmp, 'attachments') });
});

function sampleData(): SeedData {
  return {
    agents: [{ name: 'Builder', provider: 'codebuddy', auto_approve: true }],
    projects: [
      {
        name: 'Seed Project',
        key: 'SEED',
        description: 'seeded project',
        issues: [
          { title: 'Backlog item', priority: 'low' },
          {
            title: 'Ready item',
            status: 'todo',
            assignee: 'Builder',
            comments: [{ body: 'Please check this' }],
          },
          {
            title: 'Review item',
            status: 'in_review',
            assignee: 'Builder',
            output: 'Delivered result',
            comments: [{ body: 'A bit more spacing' }],
          },
          {
            title: 'Done item',
            status: 'done',
            assignee: 'Builder',
            output: 'Accepted result',
          },
        ],
      },
    ],
  };
}

describe('seedStore', () => {
  test('creates projects, agents, issues, runs and comments', () => {
    const summary = seedStore(store, sampleData(), { baseDir: tmp });
    expect(summary).toMatchObject({ projects: 1, agents: 1, issues: 4, runs: 2, comments: 4 });

    const project = store.listProjects()[0];
    expect(project.key).toBe('SEED');
    const agent = store.listAgents()[0];
    expect(agent.name).toBe('Builder');
    expect(agent.auto_approve).toBe(true);

    const issues = store.listIssues({ project_id: project.id });
    const byTitle = Object.fromEntries(issues.map((issue) => [issue.title, issue]));
    expect(byTitle['Backlog item'].status).toBe('backlog');
    expect(byTitle['Ready item'].status).toBe('todo');
    expect(byTitle['Review item'].status).toBe('in_review');
    expect(byTitle['Done item'].status).toBe('done');

    const review = store.getIssue(byTitle['Review item'].id)!;
    expect(review.runs).toHaveLength(1);
    expect(review.runs[0].status).toBe('succeeded');
    expect(review.runs[0].output).toBe('Delivered result');
    expect(review.comments.map((comment) => comment.body)).toEqual(['Delivered result', 'A bit more spacing']);

    const done = store.getIssue(byTitle['Done item'].id)!;
    expect(done.runs[0].status).toBe('succeeded');
    expect(done.runs[0].prompt).toContain('[seed]');
  });

  test('is idempotent when run again and supports reset', () => {
    seedStore(store, sampleData(), { baseDir: tmp });
    const second = seedStore(store, sampleData(), { baseDir: tmp });
    expect(second.projects).toBe(0);
    expect(second.agents).toBe(0);
    expect(second.issues).toBe(0);
    expect(second.skipped).toEqual({ projects: 1, agents: 1, issues: 4 });
    expect(store.listIssues()).toHaveLength(4);

    const extra = store.createProject({ name: 'Extra', key: 'EXTRA' });
    store.createIssue({ project_id: extra.id, title: 'Will be removed' });
    const reset = seedStore(store, sampleData(), { baseDir: tmp, reset: true });
    expect(reset.projects).toBe(1);
    expect(store.listProjects().map((project) => project.key)).toEqual(['SEED']);
    expect(store.listIssues().map((issue) => issue.title).sort()).toEqual(
      ['Backlog item', 'Done item', 'Ready item', 'Review item'].sort(),
    );
  });

  test('seeds comment screenshot attachments from relative paths', () => {
    const imagePath = join(tmp, 'feedback.png');
    writeFileSync(imagePath, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const data: SeedData = {
      agents: [{ name: 'Builder', provider: 'codebuddy' }],
      projects: [
        {
          name: 'With Screenshot',
          key: 'SHOT',
          issues: [
            {
              title: 'Has feedback',
              status: 'todo',
              assignee: 'Builder',
              comments: [{ body: 'See screenshot', attachments: ['feedback.png'] }],
            },
          ],
        },
      ],
    };
    const summary = seedStore(store, data, { baseDir: tmp });
    expect(summary.attachments).toBe(1);
    const issue = store.listIssues()[0];
    const detail = store.getIssue(issue.id)!;
    expect(detail.comments[0].attachments).toHaveLength(1);
    expect(detail.comments[0].attachments[0].name).toBe('feedback.png');
    const attachmentId = detail.comments[0].attachments[0].id;
    expect(existsSync(join(tmp, 'attachments', attachmentId))).toBe(true);
  });

  test('rejects review/done issues without an assignee and missing attachments', () => {
    expect(() =>
      seedStore(
        store,
        {
          projects: [{ name: 'Bad', key: 'BAD', issues: [{ title: 'No agent', status: 'in_review' }] }],
        },
        { baseDir: tmp },
      ),
    ).toThrow(/assignee/);

    expect(() =>
      seedStore(
        store,
        {
          projects: [
            {
              name: 'Bad Shot',
              key: 'BADS',
              issues: [
                {
                  title: 'Missing shot',
                  status: 'todo',
                  comments: [{ body: 'x', attachments: ['missing.png'] }],
                },
              ],
            },
          ],
        },
        { baseDir: tmp },
      ),
    ).toThrow(/Comment attachment not found/);
  });
});
