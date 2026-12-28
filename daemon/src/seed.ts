import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { ValidationError, type Store } from './store';
import type { IssuePriority, IssueStatus, ProviderId } from './types';

export type SeedIssueStatus = Extract<IssueStatus, 'backlog' | 'todo' | 'in_review' | 'done'>;

export interface SeedAgentInput {
  name: string;
  provider: ProviderId;
  model?: string;
  command?: string;
  args?: string[];
  description?: string;
  auto_approve?: boolean;
}

export interface SeedCommentInput {
  author_type?: 'user' | 'agent' | 'system';
  author_name?: string;
  body?: string;
  attachments?: string[];
}

export interface SeedIssueInput {
  title: string;
  description?: string;
  status?: SeedIssueStatus;
  priority?: IssuePriority;
  assignee?: string | null;
  output?: string;
  comments?: SeedCommentInput[];
}

export interface SeedProjectInput {
  name: string;
  key?: string;
  description?: string;
  repo_path?: string;
  issues?: SeedIssueInput[];
}

export interface SeedData {
  agents?: SeedAgentInput[];
  projects?: SeedProjectInput[];
}

export interface SeedOptions {
  reset?: boolean;
  baseDir?: string;
}

export interface SeedSummary {
  projects: number;
  agents: number;
  issues: number;
  comments: number;
  attachments: number;
  runs: number;
  skipped: { projects: number; agents: number; issues: number };
}

const IMAGE_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

function attachmentMime(path: string): string {
  const mime = IMAGE_MIMES[extname(path).toLowerCase()];
  if (!mime) throw new ValidationError(`Unsupported attachment image type: ${path}`);
  return mime;
}

export function seedStore(store: Store, data: SeedData, options: SeedOptions = {}): SeedSummary {
  const baseDir = options.baseDir ?? process.cwd();
  const summary: SeedSummary = {
    projects: 0,
    agents: 0,
    issues: 0,
    comments: 0,
    attachments: 0,
    runs: 0,
    skipped: { projects: 0, agents: 0, issues: 0 },
  };

  if (options.reset) {
    for (const project of store.listProjects()) store.deleteProject(project.id);
    for (const agent of store.listAgents()) store.deleteAgent(agent.id);
  }

  const agentsByName = new Map(store.listAgents().map((agent) => [agent.name, agent]));
  for (const input of data.agents ?? []) {
    const existing = agentsByName.get(input.name);
    if (existing) {
      summary.skipped.agents++;
      continue;
    }
    const agent = store.createAgent({
      name: input.name,
      provider: input.provider,
      model: input.model,
      command: input.command,
      args: input.args,
      description: input.description,
      auto_approve: input.auto_approve,
    });
    agentsByName.set(agent.name, agent);
    summary.agents++;
  }

  const projects = store.listProjects();
  for (const projectInput of data.projects ?? []) {
    const desiredKey = projectInput.key?.trim().toUpperCase();
    const existingProject = desiredKey
      ? projects.find((project) => project.key === desiredKey)
      : projects.find((project) => project.name === projectInput.name);
    let project = existingProject;
    if (!project) {
      project = store.createProject({
        name: projectInput.name,
        key: desiredKey,
        description: projectInput.description,
        repo_path: projectInput.repo_path,
      });
      projects.push(project);
      summary.projects++;
    } else {
      summary.skipped.projects++;
    }

    const existingIssues = new Map(
      store.listIssues({ project_id: project.id }).map((issue) => [issue.title, issue]),
    );
    for (const issueInput of projectInput.issues ?? []) {
      if (existingIssues.has(issueInput.title)) {
        summary.skipped.issues++;
        continue;
      }
      const status: SeedIssueStatus = issueInput.status ?? 'backlog';
      const allowedStatuses: SeedIssueStatus[] = ['backlog', 'todo', 'in_review', 'done'];
      if (!allowedStatuses.includes(status)) {
        throw new ValidationError(`Unsupported Seed task status: ${String(status)}`);
      }
      const assignee = issueInput.assignee ? agentsByName.get(issueInput.assignee) : undefined;
      if (issueInput.assignee && !assignee) {
        throw new ValidationError(`Agent not found for assignment: ${issueInput.assignee}`);
      }
      if ((status === 'in_review' || status === 'done') && !assignee) {
        throw new ValidationError(`Task "${issueInput.title}" with status ${status} must specify an assignee`);
      }

      const initialStatus = status === 'in_review' || status === 'done' ? 'todo' : status;
      const issue = store.createIssue({
        project_id: project.id,
        title: issueInput.title,
        description: issueInput.description,
        status: initialStatus,
        priority: issueInput.priority ?? 'medium',
        assignee_agent_id: assignee?.id ?? null,
      });
      existingIssues.set(issue.title, issue);
      summary.issues++;

      if (status === 'in_review' || status === 'done') {
        const output = (issueInput.output ?? 'Sample deliverable completed and ready for review.').trim() || 'Sample deliverable completed and ready for review.';
        const startedAt = Date.now();
        store.updateIssue(issue.id, { status: 'in_progress' }, 'run');
        const run = store.createRun({
          issue_id: issue.id,
          agent_id: assignee!.id,
          prompt: `[seed] ${issue.title}`,
        });
        store.updateRun(run.id, { status: 'running', started_at: startedAt });
        store.addRunEvent(run.id, 'status', 'Seed data: sample run completed');
        store.updateRun(run.id, {
          status: 'succeeded',
          output,
          exit_code: 0,
          finished_at: startedAt + 1,
        });
        store.addRunEvent(run.id, 'status', 'Run completed');
        store.addComment(issue.id, {
          author_type: 'agent',
          author_id: assignee!.id,
          author_name: assignee!.name,
          body: output,
        });
        summary.comments++;
        store.updateIssue(issue.id, { status: 'in_review' }, 'run');
        summary.runs++;
        if (status === 'done') store.updateIssue(issue.id, { status: 'done' });
      }

      for (const commentInput of issueInput.comments ?? []) {
        const attachmentIds: string[] = [];
        for (const attachmentPath of commentInput.attachments ?? []) {
          const absolute = isAbsolute(attachmentPath) ? attachmentPath : resolve(baseDir, attachmentPath);
          if (!existsSync(absolute)) {
            throw new ValidationError(`Comment attachment not found: ${absolute}`);
          }
          const attachment = store.saveAttachment({
            name: basename(absolute),
            mime: attachmentMime(absolute),
            data: new Uint8Array(readFileSync(absolute)),
          });
          attachmentIds.push(attachment.id);
          summary.attachments++;
        }
        const body = (commentInput.body ?? '').trim();
        if (!body && attachmentIds.length === 0) {
          throw new ValidationError('Seed comments must provide body or attachments');
        }
        const authorType = commentInput.author_type ?? 'user';
        const fallbackName = authorType === 'user' ? 'You' : authorType === 'agent' ? (assignee?.name ?? 'Agent') : 'Litecode';
        store.addComment(issue.id, {
          author_type: authorType,
          author_id: authorType === 'agent' ? assignee?.id ?? null : null,
          author_name: (commentInput.author_name ?? fallbackName).trim() || fallbackName,
          body,
          attachment_ids: attachmentIds,
        });
        summary.comments++;
      }
    }
  }

  return summary;
}
