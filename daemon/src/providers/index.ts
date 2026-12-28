import { isAbsolute, join } from 'node:path';
import { findExecutable, readVersion } from '../bin-path';
import type { Agent, Comment, Issue, Project, ProviderId } from '../types';
import { parseClaudeLine, parseCodexLine, parseOpencodeLine } from './parse';
import type { AgentEvent } from './types';

export interface ProviderMeta {
  id: ProviderId;
  displayName: string;
  description: string;
  installHint: string;
  commands: string[];
  models: string[];
}

export interface ProviderDetection extends ProviderMeta {
  installed: boolean;
  version?: string;
  path?: string;
}

export interface Invocation {
  cmd: string[];
  env?: Record<string, string>;
  stdin?: string;
  parser: 'claude' | 'codex' | 'opencode' | 'plain' | 'demo';
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: 'claude',
    displayName: 'Claude Code',
    description: 'Anthropic 官方 coding agent CLI，支持 stream-json 流式输出。',
    installHint: '安装并登录 Claude Code，确保终端可执行 claude --version',
    commands: ['claude'],
    models: ['sonnet', 'opus', 'haiku'],
  },
  {
    id: 'codex',
    displayName: 'OpenAI Codex',
    description: 'OpenAI Codex CLI，通过 codex exec --json 非交互执行。',
    installHint: '安装并登录 Codex CLI，确保终端可执行 codex --version',
    commands: ['codex'],
    models: [],
  },
  {
    id: 'codebuddy',
    displayName: 'CodeBuddy',
    description: 'CodeBuddy Code CLI，支持 stream-json 流式输出。',
    installHint: '安装并登录 CodeBuddy，确保终端可执行 codebuddy --version',
    commands: ['codebuddy', 'cbc'],
    models: [],
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    description: 'OpenCode CLI，通过 opencode run --format json 执行。',
    installHint: '安装并登录 OpenCode，确保终端可执行 opencode --version',
    commands: ['opencode'],
    models: [],
  },
  {
    id: 'custom',
    displayName: '自定义命令',
    description: '执行任意命令：prompt 从 stdin 传入，工作目录为项目目录。',
    installHint: '填写可执行文件与参数即可',
    commands: [],
    models: [],
  },
  {
    id: 'demo',
    displayName: 'Demo Agent',
    description: '内置本地模拟 Agent，不调用任何模型，用于体验流程与测试。',
    installHint: '无需安装',
    commands: [],
    models: [],
  },
];

export function getProviderMeta(id: string): ProviderMeta | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

let detectionCache: { at: number; data: ProviderDetection[] } | null = null;
const DETECTION_TTL_MS = 15_000;

/** Detect local CLIs, caching `--version` probes for a short window to keep bootstrap fast. */
export function detectProviders(fresh = false): ProviderDetection[] {
  if (!fresh && detectionCache && Date.now() - detectionCache.at < DETECTION_TTL_MS) {
    return detectionCache.data;
  }
  const data = PROVIDERS.map((meta) => {
    if (meta.id === 'demo') return { ...meta, installed: true };
    if (meta.id === 'custom') return { ...meta, installed: true };
    const override = process.env[`LITECODE_${meta.id.toUpperCase()}_PATH`]?.trim();
    const bin = (override && findExecutable(override)) || findExecutable(meta.commands);
    if (!bin) return { ...meta, installed: false };
    return { ...meta, installed: true, path: bin, version: readVersion(bin) };
  });
  detectionCache = { at: Date.now(), data };
  return data;
}

export function parserFor(parser: Invocation['parser']): (line: string) => AgentEvent[] {
  switch (parser) {
    case 'claude':
      return parseClaudeLine;
    case 'codex':
      return parseCodexLine;
    case 'opencode':
      return parseOpencodeLine;
    default:
      return () => [];
  }
}

function claudeStylePrompt(prompt: string): string {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } })}\n`;
}

export interface InvocationContext {
  cwd: string;
  prompt: string;
}

/** Allow overriding a provider's executable, e.g. LITECODE_CLAUDE_PATH=/custom/claude. */
function resolveBin(provider: string, commands: string[]): string | null {
  const override = process.env[`LITECODE_${provider.toUpperCase()}_PATH`]?.trim();
  if (override) {
    const found = findExecutable(override);
    if (found) return found;
  }
  return findExecutable(commands);
}

export function buildInvocation(agent: Agent, ctx: InvocationContext): Invocation {
  const extra = agent.args ?? [];
  const model = agent.model.trim();

  switch (agent.provider) {
    case 'claude': {
      const bin = resolveBin('claude', ['claude']);
      if (!bin) throw new Error('未找到 claude 命令，请先安装并登录 Claude Code');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
      if (agent.auto_approve) args.push('--dangerously-skip-permissions');
      else args.push('--permission-mode', 'acceptEdits');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codebuddy': {
      const bin = resolveBin('codebuddy', ['codebuddy', 'cbc']);
      if (!bin) throw new Error('未找到 codebuddy 命令，请先安装并登录 CodeBuddy');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
      if (agent.auto_approve) args.push('-y');
      else args.push('--permission-mode', 'acceptEdits');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codex': {
      const bin = resolveBin('codex', ['codex']);
      if (!bin) throw new Error('未找到 codex 命令，请先安装并登录 Codex CLI');
      const args = ['exec', '--json', '--skip-git-repo-check', '-C', ctx.cwd];
      if (model) args.push('--model', model);
      if (agent.auto_approve) {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-c', 'approval_policy="never"', '-c', 'sandbox_mode="workspace-write"');
      }
      args.push(...extra, ctx.prompt);
      return { cmd: [bin, ...args], parser: 'codex' };
    }
    case 'opencode': {
      const bin = resolveBin('opencode', ['opencode']);
      if (!bin) throw new Error('未找到 opencode 命令，请先安装并登录 OpenCode');
      const args = ['run', '--format', 'json'];
      if (agent.auto_approve) args.push('--auto');
      if (model) args.push('--model', model);
      args.push(...extra, ctx.prompt);
      return { cmd: [bin, ...args], parser: 'opencode' };
    }
    case 'custom': {
      const command = agent.command.trim();
      if (!command) throw new Error('自定义 Agent 未配置命令');
      const candidate = command.includes('/') && !isAbsolute(command) ? join(ctx.cwd, command) : command;
      const bin = findExecutable(candidate);
      if (!bin) throw new Error(`未找到自定义命令: ${command}`);
      return { cmd: [bin, ...extra], stdin: ctx.prompt, parser: 'plain' };
    }
    case 'demo':
      return { cmd: [], parser: 'demo' };
    default:
      throw new Error(`不支持的 Provider: ${agent.provider}`);
  }
}

export function buildIssuePrompt(input: {
  issue: Issue;
  project: Project;
  comments: Comment[];
  agent: Agent;
  cwd: string;
}): string {
  const { issue, project, comments, agent, cwd } = input;
  const recent = comments
    .slice(-8)
    .map((c) => `- ${c.author_name} (${c.author_type}): ${c.body.replace(/\s+/g, ' ').trim().slice(0, 1200)}`)
    .join('\n');
  return [
    `You are ${agent.name}, a coding agent working on an issue in the project "${project.name}" (${project.key}).`,
    '',
    `Issue ${issue.identifier}: ${issue.title}`,
    `Status: ${issue.status}`,
    `Priority: ${issue.priority}`,
    '',
    '## Description',
    issue.description.trim() || '(no description)',
    '',
    '## Working directory',
    cwd,
    '',
    '## Recent comments',
    recent || '(none)',
    '',
    '## Instructions',
    '- Work directly in the current working directory.',
    '- Investigate the codebase, make the necessary changes, and verify them.',
    '- You are running non-interactively: do not ask the user questions. Make reasonable assumptions and state them in your summary.',
    '- Finish with a concise summary of what you changed and anything the user should check.',
  ].join('\n');
}
