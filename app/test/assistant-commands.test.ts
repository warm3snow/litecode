import { describe, expect, test } from 'bun:test';
import { matchAssistantCommands, parseAssistantCommand } from '../src/lib/assistant-commands';

describe('assistant slash commands', () => {
  test('parses known commands and arguments', () => {
    expect(parseAssistantCommand('/clear')).toEqual({ name: 'clear', arg: '' });
    expect(parseAssistantCommand('/agent')).toEqual({ name: 'agent', arg: '' });
    expect(parseAssistantCommand('/agent Writer')).toEqual({ name: 'agent', arg: 'Writer' });
    expect(parseAssistantCommand('/help')).toEqual({ name: 'help', arg: '' });
    expect(parseAssistantCommand('/model gpt-5')).toBeNull();
    expect(parseAssistantCommand('/unknown')).toBeNull();
    expect(parseAssistantCommand('hello')).toBeNull();
  });

  test('suggests matching commands while typing', () => {
    expect(matchAssistantCommands('/').map((command) => command.name)).toEqual(['help', 'agent', 'stop', 'undo', 'clear']);
    expect(matchAssistantCommands('/cl').map((command) => command.name)).toEqual(['clear']);
    expect(matchAssistantCommands('/agent Writer')).toEqual([]);
    expect(matchAssistantCommands('hello')).toEqual([]);
  });
});
