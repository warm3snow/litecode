export type IssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
export type IssuePriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type ProviderId = 'claude' | 'codex' | 'codebuddy' | 'opencode' | 'custom' | 'demo';

export interface Project {
  id: string;
  name: string;
  key: string;
  description: string;
  repo_path: string;
  created_at: number;
  updated_at: number;
  issue_count: number;
  open_count: number;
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
  created_at: number;
  updated_at: number;
  project?: Project;
  assignee?: Agent | null;
  active_run?: Run | null;
}

export interface Comment {
  id: string;
  issue_id: string;
  author_type: 'user' | 'agent' | 'system';
  author_id: string | null;
  author_name: string;
  body: string;
  created_at: number;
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

export interface ProviderDetection {
  id: ProviderId;
  displayName: string;
  description: string;
  installHint: string;
  commands: string[];
  models: string[];
  installed: boolean;
  version?: string;
  path?: string;
}

export interface Bootstrap {
  version: string;
  providers: ProviderDetection[];
  projects: Project[];
  agents: Agent[];
  issues: Issue[];
}

export interface DaemonInfo {
  url: string;
  wsUrl: string;
  port: number;
  token: string;
  version: string;
  dataDir: string;
}

export type WSMessage =
  | { type: 'hello'; version: string }
  | { type: 'pong' }
  | { type: 'issue.updated'; issueId: string }
  | { type: 'run.updated'; runId: string; issueId: string; run: Run }
  | { type: 'run.event'; runId: string; issueId: string; event: RunEvent }
  | { type: 'agent.updated' }
  | { type: 'project.updated' };
