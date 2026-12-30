export const ISSUE_STATUSES = ['todo', 'in_progress', 'in_review', 'done'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

export const RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'canceled'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ACTIVE_RUN_STATUSES: RunStatus[] = ['queued', 'running'];

export const PROVIDER_IDS = [
  'claude',
  'codex',
  'codebuddy',
  'gemini',
  'opencode',
  'copilot',
  'cursor',
  'grok',
  'kimi',
  'qwen',
  'droid',
  'goose',
  'cline',
  'kilo',
  'auggie',
  'hermes',
  'antigravity',
  'kiro',
  'devin',
  'dsh',
  'qoder',
  'omp',
  'muse',
  'mimo',
  'custom',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number] | `custom:${string}`;

export interface CustomRuntime {
  id: string;
  name: string;
  command: string;
  args: string[];
  description: string;
  created_at: number;
  updated_at: number;
}

export interface Project {
  id: string;
  name: string;
  key: string;
  description: string;
  repo_path: string;
  git_enabled: boolean;
  created_at: number;
  updated_at: number;
  issue_count: number;
  open_count: number;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
}

export interface Agent {
  id: string;
  name: string;
  provider: ProviderId;
  model: string;
  command: string;
  args: string[];
  description: string;
  auto_approve: boolean;
  created_at: number;
  updated_at: number;
  status: 'idle' | 'working';
  current_issue_id: string | null;
  skills: AgentSkill[];
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  content: string;
  file_count: number;
  agent_count: number;
  created_at: number;
  updated_at: number;
}

export interface SkillFile {
  path: string;
  content: string;
}

export interface SkillDetail extends Skill {
  files: SkillFile[];
}

export interface LocalSkill {
  key: string;
  name: string;
  description: string;
  source_path: string;
  provider: string;
  root: 'provider' | 'universal';
  file_count: number;
}

export interface Issue {
  id: string;
  project_id: string;
  number: number;
  identifier: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assignee_agent_id: string | null;
  auto_run: boolean;
  canceled_at: number | null;
  created_at: number;
  updated_at: number;
  project?: Project;
  assignee?: Agent | null;
  active_run?: Run | null;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  created_at: number;
}

export interface Comment {
  id: string;
  issue_id: string;
  author_type: 'user' | 'agent' | 'system';
  author_id: string | null;
  author_name: string;
  body: string;
  created_at: number;
  run_id: string | null;
  attachments: Attachment[];
}

export interface Run {
  id: string;
  issue_id: string;
  agent_id: string | null;
  status: RunStatus;
  prompt: string;
  output: string;
  error: string;
  exit_code: number | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface RunEvent {
  id: number;
  run_id: string;
  seq: number;
  type: string;
  content: string;
  created_at: number;
}

export interface IssueDetail extends Issue {
  project: Project;
  assignee: Agent | null;
  comments: Comment[];
  runs: Run[];
  active_run: Run | null;
}

export interface RunDetail {
  run: Run;
  events: RunEvent[];
  issue: Issue | null;
  agent: Agent | null;
}
