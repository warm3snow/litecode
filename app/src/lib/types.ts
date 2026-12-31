export type IssueStatus = 'todo' | 'in_progress' | 'in_review' | 'done';
export type IssuePriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type ProviderId = string;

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

export interface GitChangeFile {
  path: string;
  status: string;
  index_status: string;
  worktree_status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface GitFileDiff {
  path: string;
  available: boolean;
  diff: string;
  truncated: boolean;
  binary: boolean;
  message?: string;
}

export interface ProjectChanges {
  available: boolean;
  reason?: 'not_configured' | 'missing_dir' | 'not_git_repo' | 'git_error';
  message?: string;
  root?: string;
  branch?: string | null;
  has_head?: boolean;
  files: GitChangeFile[];
  generated_at: number;
}

export interface WorkspaceEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size?: number;
}

export interface WorkspaceListing {
  available: boolean;
  root?: string;
  path: string;
  entries: WorkspaceEntry[];
  message?: string;
}

export interface WorkspaceSearchResult {
  available: boolean;
  root?: string;
  query: string;
  results: WorkspaceEntry[];
  truncated: boolean;
  message?: string;
}

export interface WorkspaceFilePreview {
  available: boolean;
  path: string;
  root?: string;
  kind: 'text' | 'markdown' | 'image' | 'video' | 'audio' | 'pdf' | 'binary';
  mime?: string;
  size?: number;
  content?: string;
  truncated?: boolean;
  message?: string;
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
  kind: 'native' | 'acp' | 'manual';
  displayName: string;
  description: string;
  installHint: string;
  commands: string[];
  models: string[];
  installed: boolean;
  version?: string;
  path?: string;
  latest_version?: string;
  update_available?: boolean;
  can_update?: boolean;
  can_download?: boolean;
  manual?: boolean;
  custom_runtime_id?: string;
  logged_in?: boolean;
  login_required?: boolean;
  login_command?: string;
  login_hint?: string;
}

export interface CustomRuntime {
  id: string;
  name: string;
  command: string;
  args: string[];
  description: string;
  created_at: number;
  updated_at: number;
}

export interface Bootstrap {
  version: string;
  providers: ProviderDetection[];
  projects: Project[];
  agents: Agent[];
  issues: Issue[];
  skills: Skill[];
  custom_runtimes: CustomRuntime[];
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl: string | null;
  downloadSize: number | null;
  downloadSha256: string | null;
  assetName: string | null;
}

export interface AppUpdateProgress {
  stage: 'downloading' | 'installing' | 'restarting';
  version: string;
  downloaded: number;
  total: number;
  percent: number;
}

export type AppUpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'downloading'; version: string; percent: number; downloaded: number; total: number }
  | { kind: 'installing'; version: string }
  | { kind: 'restarting'; version: string };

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
  | { type: 'project.updated' }
  | { type: 'providers.updated' };
