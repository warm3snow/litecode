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
  parser: 'claude' | 'codex' | 'opencode' | 'plain';
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: 'claude',
    displayName: 'Claude Code',
    description: 'Official Anthropic coding agent runtime with streaming stream-json output.',
    installHint: 'Install and sign in to Claude Code so `claude --version` works in the terminal',
    commands: ['claude'],
    models: ['sonnet', 'opus', 'fable', 'haiku'],
  },
  {
    id: 'codex',
    displayName: 'OpenAI Codex',
    description: 'OpenAI Codex runtime, executed non-interactively via codex exec --json.',
    installHint: 'Install and sign in to Codex so `codex --version` works in the terminal',
    commands: ['codex'],
    models: [
      'gpt-6.1-sol',
      'gpt-6.1-terra',
      'gpt-6-sol',
      'gpt-6-luna',
      'gpt-6-astra',
      'gpt-5.6-luna',
      'gpt-5.3-codex',
      'gpt-5.2-codex',
      'gpt-5.1-codex',
      'gpt-5',
      'gpt-4.1',
      'o3',
      'o4-mini',
    ],
  },
  {
    id: 'codebuddy',
    displayName: 'CodeBuddy',
    description: 'CodeBuddy Code runtime with streaming stream-json output.',
    installHint: 'Install and sign in to CodeBuddy so `codebuddy --version` works in the terminal',
    commands: ['codebuddy', 'cbc'],
    models: [
      'deepseek-v4.1-flash',
      'deepseek-v4-pro',
      'glm-5.3',
      'glm-5.4',
      'minimax-m4',
      'kimi-k3.2-flash',
      'qwen4-max',
      'hy4flash',
      'space-bunny',
      'custom-local:wlyd/deepseek-v4.1-flash-1214',
    ],
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    description: 'OpenCode runtime, executed via opencode run --format json.',
    installHint: 'Install and sign in to OpenCode so `opencode --version` works in the terminal',
    commands: ['opencode'],
    models: [
      'anthropic/claude-sonnet-4-5',
      'anthropic/claude-sonnet-4',
      'anthropic/claude-opus-4-1',
      'anthropic/claude-haiku-4-5',
      'openai/gpt-5',
      'openai/gpt-5-codex',
      'google/gemini-2.5-pro',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat',
      'deepseek/deepseek-reasoner',
      'qwen/qwen3-coder',
      'moonshotai/kimi-k2',
      'xai/grok-code-fast-1',
      'zhipuai/glm-4.6',
    ],
  },
  {
    id: 'custom',
    displayName: 'Custom Command',
    description: 'Run any command: the prompt is passed on stdin, with the project directory as cwd.',
    installHint: 'Provide an executable and optional args',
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
      if (!bin) throw new Error('claude command not found; install and sign in to Claude Code first');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
      if (agent.auto_approve) args.push('--dangerously-skip-permissions');
      else args.push('--permission-mode', 'auto', '--permission-prompts', 'none');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codebuddy': {
      const bin = resolveBin('codebuddy', ['codebuddy', 'cbc']);
      if (!bin) throw new Error('codebuddy command not found; install and sign in to CodeBuddy first');
      const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
      if (agent.auto_approve) args.push('-y');
      else args.push('--permission-mode', 'auto');
      if (model) args.push('--model', model);
      args.push(...extra);
      return { cmd: [bin, ...args], stdin: claudeStylePrompt(ctx.prompt), parser: 'claude' };
    }
    case 'codex': {
      const bin = resolveBin('codex', ['codex']);
      if (!bin) throw new Error('codex command not found; install and sign in to Codex first');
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
      if (!bin) throw new Error('opencode command not found; install and sign in to OpenCode first');
      const args = ['run', '--format', 'json'];
      if (agent.auto_approve) args.push('--auto');
      if (model) args.push('--model', model);
      args.push(...extra, ctx.prompt);
      return { cmd: [bin, ...args], parser: 'opencode' };
    }
    case 'custom': {
      const command = agent.command.trim();
      if (!command) throw new Error('Custom Agent has no command configured');
      const candidate = command.includes('/') && !isAbsolute(command) ? join(ctx.cwd, command) : command;
      const bin = findExecutable(candidate);
      if (!bin) throw new Error(`Custom command not found: ${command}`);
      return { cmd: [bin, ...extra], stdin: ctx.prompt, parser: 'plain' };
    }
    default:
      throw new Error(`Unsupported Provider: ${agent.provider}`);
  }
}

export function buildIssuePrompt(input: {
  issue: Issue;
  project: Project;
  comments: Comment[];
  agent: Agent;
  cwd: string;
  skills?: Array<{ name: string; description: string; path: string }>;
  attachmentPath?: (id: string) => string | null;
}): string {
  const { issue, project, comments, agent, cwd, skills = [], attachmentPath } = input;
  const recent = comments
    .slice(-20)
    .map((c) => {
      const body = c.body.replace(/\s+/g, ' ').trim().slice(0, 1600);
      const attachments = (c.attachments ?? [])
        .map((attachment) => {
          const path = attachmentPath?.(attachment.id) ?? null;
          return `[Screenshot attachment: ${attachment.name}${path ? ` (local path: ${path})` : ''}]`;
        })
        .join(' ');
      return `- ${c.author_name} (${c.author_type}): ${[body, attachments].filter(Boolean).join(' ') || '(empty)'}`;
    })
    .join('\n');
  return [
    `You are ${agent.name}, an agent working on an issue in the project "${project.name}" (${project.key}).`,
    '',
    `Task ${issue.identifier}: ${issue.title}`,
    `Status: ${issue.status}`,
    `Priority: ${issue.priority}`,
    '',
    '## Description',
    issue.description.trim() || '(no description)',
    '',
    '## Working directory',
    cwd,
    '',
    ...(skills.length > 0
      ? [
          '## Skills',
          "The following skills are bound to this agent. When a task matches a skill's description, read its SKILL.md first and follow its instructions. Resolve any supporting-file references relative to the skill directory:",
          ...skills.map((skill) => {
            const description = skill.description.replace(/\s+/g, ' ').trim();
            return `- **${skill.name}**${description ? ` — ${description}` : ''} (SKILL.md: ${skill.path})`;
          }),
          '',
        ]
      : []),
    '## Recent comments (oldest to newest, includes user feedback and screenshots)',
    recent || '(none)',
    '',
    '## Instructions',
    '- Work in the current working directory. Follow the issue description and recent comments as the source of truth.',
    '- The newest comments are the latest user feedback. Read them before making changes, including any screenshot attachments referenced by their local file paths.',
    '- Use the tools available for the task: for code, inspect and modify files and verify the changes; for other deliverables such as images, video, or documents, create the output files in the working directory and state where they are.',
    '- You are running non-interactively: do not ask the user questions. Make reasonable assumptions and state them in your summary.',
    '- Finish with a concise summary of the deliverable and what the user should check.',
  ].join('\n');
}
