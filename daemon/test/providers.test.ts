import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInvocation, buildIssuePrompt, compareVersions, detectProviders } from '../src/providers';
import type { Agent, Comment, Issue, Project } from '../src/types';

const ENV_KEYS = ['CLAUDE', 'CODEX', 'CODEBUDDY', 'OPENCODE', 'GEMINI', 'COPILOT', 'CURSOR'].map((name) => `LITECODE_${name}_PATH`);
const tempDirs: string[] = [];

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'a1',
    name: 'Builder',
    provider: 'claude',
    model: '',
    command: '',
    args: [],
    description: '',
    auto_approve: false,
    is_default: false,
    created_at: 0,
    updated_at: 0,
    status: 'idle',
    current_issue_id: null,
    skills: [],
    ...overrides,
  };
}

function useFakeBins(): void {
  for (const key of ENV_KEYS) process.env[key] = '/bin/sh';
}

describe('buildInvocation', () => {
  test('claude uses stream-json stdin and respects permissions and model', () => {
    useFakeBins();
    const safe = buildInvocation(agent({ model: 'sonnet', args: ['--max-turns', '4'] }), { cwd: '/tmp', prompt: 'do the thing' });
    expect(safe.cmd[0]).toBe('/bin/sh');
    expect(safe.cmd).toContain('-p');
    expect(safe.cmd).toContain('--output-format');
    expect(safe.cmd).toContain('--input-format');
    expect(safe.cmd).toContain('--verbose');
    expect(safe.cmd).toContain('--permission-mode');
    expect(safe.cmd).toContain('auto');
    expect(safe.cmd).toContain('--permission-prompts');
    expect(safe.cmd).toContain('none');
    expect(safe.cmd).not.toContain('acceptEdits');
    expect(safe.cmd).not.toContain('--dangerously-skip-permissions');
    expect(safe.cmd.slice(-2)).toEqual(['--max-turns', '4']);
    expect(safe.cmd).toContain('sonnet');
    expect(safe.parser).toBe('claude');
    const payload = JSON.parse((safe.stdin ?? '').trim());
    expect(payload.type).toBe('user');
    expect(payload.message.content[0].text).toBe('do the thing');

    const risky = buildInvocation(agent({ auto_approve: true }), { cwd: '/tmp', prompt: 'x' });
    expect(risky.cmd).toContain('--dangerously-skip-permissions');
    expect(risky.cmd).not.toContain('--permission-mode');
  });

  test('codebuddy uses auto mode in headless runs and -y when auto-approved', () => {
    useFakeBins();
    const safe = buildInvocation(agent({ provider: 'codebuddy' }), { cwd: '/tmp', prompt: 'hi' });
    expect(safe.cmd).toContain('--permission-mode');
    expect(safe.cmd).toContain('auto');
    expect(safe.cmd).not.toContain('acceptEdits');
    expect(safe.cmd).not.toContain('-y');
    expect(safe.parser).toBe('claude');

    const buddy = buildInvocation(agent({ provider: 'codebuddy', auto_approve: true, model: 'glm' }), { cwd: '/tmp', prompt: 'hi' });
    expect(buddy.cmd).toContain('-y');
    expect(buddy.cmd).not.toContain('--permission-mode');
    expect(buddy.cmd).toContain('glm');
    expect(buddy.parser).toBe('claude');
  });

  test('resumes the previous session for claude and codebuddy', () => {
    useFakeBins();
    const claude = buildInvocation(agent({ provider: 'claude' }), {
      cwd: '/tmp',
      prompt: 'follow up',
      resumeSessionId: 'sess-9',
    });
    const claudeIndex = claude.cmd.indexOf('--resume');
    expect(claudeIndex).toBeGreaterThan(-1);
    expect(claude.cmd[claudeIndex + 1]).toBe('sess-9');

    const buddy = buildInvocation(agent({ provider: 'codebuddy' }), {
      cwd: '/tmp',
      prompt: 'follow up',
      resumeSessionId: 'sess-9',
    });
    const buddyIndex = buddy.cmd.indexOf('--resume');
    expect(buddyIndex).toBeGreaterThan(-1);
    expect(buddy.cmd[buddyIndex + 1]).toBe('sess-9');
  });

  test('codex supports approval flags', () => {
    useFakeBins();
    const codex = buildInvocation(agent({ provider: 'codex', model: 'gpt-test' }), { cwd: '/repo', prompt: 'fix it' });
    expect(codex.cmd.slice(0, 4)).toEqual(['/bin/sh', 'exec', '--json', '--skip-git-repo-check']);
    expect(codex.cmd).toContain('-C');
    expect(codex.cmd).toContain('/repo');
    expect(codex.cmd).toContain('approval_policy="never"');
    expect(codex.cmd).toContain('sandbox_mode="workspace-write"');
    expect(codex.cmd[codex.cmd.length - 1]).toBe('fix it');
    expect(codex.parser).toBe('codex');

    const riskyCodex = buildInvocation(agent({ provider: 'codex', auto_approve: true }), { cwd: '/repo', prompt: 'x' });
    expect(riskyCodex.cmd).toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(riskyCodex.cmd).not.toContain('approval_policy="never"');
  });

  test('opencode uses run --format json and appends prompt last', () => {
    useFakeBins();
    const opencode = buildInvocation(agent({ provider: 'opencode', auto_approve: true, model: 'anthropic/x' }), { cwd: '/repo', prompt: 'hello' });
    expect(opencode.cmd.slice(0, 3)).toEqual(['/bin/sh', 'run', '--format']);
    expect(opencode.cmd).toContain('json');
    expect(opencode.cmd).toContain('--auto');
    expect(opencode.cmd).toContain('anthropic/x');
    expect(opencode.cmd[opencode.cmd.length - 1]).toBe('hello');
    expect(opencode.parser).toBe('opencode');
  });

  test('gemini uses stream-json, prompt arg and model flag', () => {
    useFakeBins();
    const gemini = buildInvocation(
      agent({ provider: 'gemini', model: 'gemini-2.5-pro', auto_approve: true, args: ['--debug'] }),
      { cwd: '/repo', prompt: 'summarize' },
    );
    expect(gemini.cmd.slice(0, 4)).toEqual(['/bin/sh', '-p', 'summarize', '--output-format']);
    expect(gemini.cmd).toContain('stream-json');
    expect(gemini.cmd).toContain('--approval-mode');
    expect(gemini.cmd).toContain('yolo');
    expect(gemini.cmd).toContain('--model');
    expect(gemini.cmd).toContain('gemini-2.5-pro');
    expect(gemini.cmd).toContain('--debug');
    expect(gemini.parser).toBe('gemini');
  });

  test('ACP runtimes launch the CLI in ACP mode and keep the model selection', () => {
    useFakeBins();
    const copilot = buildInvocation(agent({ provider: 'copilot', model: 'gpt-5' }), { cwd: '/repo', prompt: 'hello' });
    expect(copilot.cmd).toEqual(['/bin/sh', '--acp']);
    expect(copilot.acp).toEqual({ model: 'gpt-5' });
    expect(copilot.unsetEnv).toContain('COPILOT_ALLOW_ALL');
    const cursor = buildInvocation(agent({ provider: 'cursor' }), { cwd: '/repo', prompt: 'hello' });
    expect(cursor.cmd).toEqual(['/bin/sh', '--disable-auto-update', 'acp']);
  });

  test('named custom runtimes run their configured command with runtime args first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'litecode-custom-runtime-'));
    tempDirs.push(dir);
    writeFileSync(join(dir, 'agent.sh'), '#!/bin/sh\necho hi\n');
    chmodSync(join(dir, 'agent.sh'), 0o755);
    const runtime = {
      id: 'r1',
      name: 'My Agent',
      command: './agent.sh',
      args: ['--mode', 'fast'],
      description: '',
      created_at: 0,
      updated_at: 0,
    };
    const invocation = buildInvocation(agent({ provider: 'custom:r1', args: ['--extra'] }), {
      cwd: dir,
      prompt: 'from stdin',
      customRuntimes: [runtime],
    });
    expect(invocation.cmd).toEqual([join(dir, 'agent.sh'), '--mode', 'fast', '--extra']);
    expect(invocation.stdin).toBe('from stdin');
    expect(invocation.parser).toBe('plain');
    expect(() => buildInvocation(agent({ provider: 'custom:missing' }), { cwd: dir, prompt: 'x' })).toThrow(/not found/);
  });

  test('custom resolves a relative command against the project directory and passes the prompt on stdin', () => {
    const dir = mkdtempSync(join(tmpdir(), 'litecode-provider-'));
    tempDirs.push(dir);
    writeFileSync(join(dir, 'agent.sh'), '#!/bin/sh\necho hi\n');
    chmodSync(join(dir, 'agent.sh'), 0o755);
    const custom = buildInvocation(agent({ provider: 'custom', command: './agent.sh', args: ['--flag'] }), {
      cwd: dir,
      prompt: 'from stdin',
    });
    expect(custom.cmd).toEqual([join(dir, 'agent.sh'), '--flag']);
    expect(custom.stdin).toBe('from stdin');
    expect(custom.parser).toBe('plain');
  });

  test('unknown custom commands fail clearly', () => {
    expect(() =>
      buildInvocation(agent({ provider: 'custom', command: './missing-agent.sh' }), { cwd: '/tmp', prompt: 'x' }),
    ).toThrow(/Custom command not found/);
    expect(() => buildInvocation(agent({ provider: 'custom', command: '' }), { cwd: '/tmp', prompt: 'x' })).toThrow(/no command configured/);
  });
});

describe('detectProviders', () => {
  test('exposes common model lists for each Agent Runtime', () => {
    const providers = detectProviders(true);
    const models = Object.fromEntries(providers.map((provider) => [provider.id, provider.models]));
    expect(models.claude).toEqual(['sonnet', 'opus', 'fable', 'haiku']);
    expect(models.codex).toContain('gpt-5.3-codex');
    expect(models.codex).toContain('gpt-5');
    expect(models.codebuddy).toContain('deepseek-v4.1-flash');
    expect(models.codebuddy).toContain('glm-5.4');
    expect(models.opencode).toContain('anthropic/claude-sonnet-4-5');
    expect(models.opencode).toContain('google/gemini-2.5-pro');
    expect(models.opencode).toContain('deepseek/deepseek-chat');
    expect(models.custom).toEqual([]);
  });

  test('compares runtime versions and exposes Gemini and ACP runtimes', () => {
    expect(compareVersions('2.1.358', '2.1.356')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
    const providers = detectProviders(true);
    const ids = providers.map((provider) => provider.id);
    expect(ids).toContain('gemini');
    expect(ids).toContain('copilot');
    expect(ids).toContain('qwen');
    expect(providers.find((provider) => provider.id === 'gemini')?.models).toContain('gemini-2.5-pro');
    expect(providers.find((provider) => provider.id === 'hermes')?.kind).toBe('acp');
    for (const provider of providers.filter((item) => item.kind !== 'manual')) {
      expect(provider.login_command).toBeTruthy();
      expect(provider.login_hint).toBeTruthy();
      if (provider.installed && provider.login_required !== false) expect(typeof provider.logged_in).toBe('boolean');
    }
    expect(providers.find((provider) => provider.id === 'claude')?.login_command).toBe('claude auth login');
    expect(providers.find((provider) => provider.id === 'codex')?.login_command).toBe('codex login');
    expect(providers.find((provider) => provider.id === 'opencode')?.login_command).toBe('opencode auth login');
    expect(providers.find((provider) => provider.id === 'qoder')?.login_command).toBe('qodercli login');
    const opencode = providers.find((provider) => provider.id === 'opencode')!;
    expect(opencode.login_required).toBe(false);
    if (opencode.installed) expect(opencode.logged_in).toBeUndefined();
    expect(providers.find((provider) => provider.id === 'goose')?.login_required).toBe(false);
    expect(providers.find((provider) => provider.id === 'cline')?.login_required).toBe(false);
    expect(providers.find((provider) => provider.id === 'qoder')?.login_required).toBe(true);
  });

  test('always reports custom as available and caches results', () => {
    const first = detectProviders();
    const second = detectProviders();
    expect(first.find((p) => p.id === 'custom')?.installed).toBe(true);
    expect(first.some((p) => (p.id as string) === 'demo')).toBe(false);
    expect(second).toBe(first);
    expect(detectProviders(true)).not.toBe(first);
  });
});

describe('buildIssuePrompt', () => {
  test('includes project, issue, cwd, recent comments and instructions', () => {
    const project: Project = {
      id: 'p1',
      name: 'Alpha',
      key: 'ALP',
      description: '',
      repo_path: '',
      git_enabled: false,
      created_at: 0,
      updated_at: 0,
      issue_count: 0,
      open_count: 0,
    };
    const issue: Issue = {
      id: 'i1',
      project_id: 'p1',
      number: 7,
      identifier: 'ALP-7',
      title: 'Add login',
      description: 'Use OAuth',
      status: 'todo',
      priority: 'high',
      assignee_agent_id: 'a1',
      auto_run: false,
      automation_id: null,
      canceled_at: null,
      created_at: 0,
      updated_at: 0,
    };
    const comments: Comment[] = Array.from({ length: 10 }, (_, index) => ({
      id: `c${index}`,
      issue_id: 'i1',
      author_type: 'user',
      author_id: null,
      author_name: 'You',
      body: `comment ${index}`,
      created_at: index,
      run_id: null,
      attachments: [],
    }));
    const prompt = buildIssuePrompt({ issue, project, comments, agent: agent(), cwd: '/repo/alpha' });
    expect(prompt).toContain('Alpha');
    expect(prompt).toContain('ALP-7: Add login');
    expect(prompt).toContain('Use OAuth');
    expect(prompt).toContain('/repo/alpha');
    expect(prompt).toContain('comment 9');
    expect(prompt).toContain('comment 1');
    expect(prompt).toContain('non-interactively');
  });

  test('includes user feedback and screenshot attachment paths from comments', () => {
    const project: Project = {
      id: 'p1',
      name: 'Alpha',
      key: 'ALP',
      description: '',
      repo_path: '',
      git_enabled: false,
      created_at: 0,
      updated_at: 0,
      issue_count: 0,
      open_count: 0,
    };
    const issue: Issue = {
      id: 'i1',
      project_id: 'p1',
      number: 7,
      identifier: 'ALP-7',
      title: 'Match screenshot',
      description: '',
      status: 'todo',
      priority: 'medium',
      assignee_agent_id: 'a1',
      auto_run: false,
      automation_id: null,
      canceled_at: null,
      created_at: 0,
      updated_at: 0,
    };
    const comments: Comment[] = [
      {
        id: 'c1',
        issue_id: 'i1',
        author_type: 'user',
        author_id: null,
        author_name: 'You',
        body: 'Adjust the button position as shown in the screenshot',
        created_at: 1,
        run_id: null,
        attachments: [
          { id: 'att1', name: 'screen.png', mime: 'image/png', size: 123, created_at: 1 },
        ],
      },
    ];
    const prompt = buildIssuePrompt({
      issue,
      project,
      comments,
      agent: agent(),
      cwd: '/repo/alpha',
      attachmentPath: (id) => (id === 'att1' ? '/data/attachments/att1' : null),
    });
    expect(prompt).toContain('Adjust the button position as shown in the screenshot');
    expect(prompt).toContain('screen.png');
    expect(prompt).toContain('/data/attachments/att1');
  });
});
