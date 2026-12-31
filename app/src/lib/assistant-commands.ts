export type AssistantCommandName = 'help' | 'agent' | 'stop' | 'undo' | 'clear';

export interface AssistantCommand {
  name: AssistantCommandName;
  usage: string;
  descKey: string;
  acceptsArg: boolean;
}

export const ASSISTANT_COMMANDS: AssistantCommand[] = [
  { name: 'help', usage: '/help', descKey: 'List slash commands and shortcuts', acceptsArg: false },
  { name: 'agent', usage: '/agent', descKey: 'Choose the Assistant Agent', acceptsArg: false },
  { name: 'stop', usage: '/stop', descKey: 'Stop the currently running task', acceptsArg: false },
  { name: 'undo', usage: '/undo', descKey: 'Rewind to before the last message', acceptsArg: false },
  { name: 'clear', usage: '/clear', descKey: 'Clear the conversation context', acceptsArg: false },
];

const COMMAND_NAMES = new Set(ASSISTANT_COMMANDS.map((command) => command.name));

export function parseAssistantCommand(text: string): { name: AssistantCommandName; arg: string } | null {
  const match = /^\/([a-z][a-z-]*)(?:\s+([\s\S]*))?$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const name = match[1] as AssistantCommandName;
  if (!COMMAND_NAMES.has(name)) return null;
  return { name, arg: (match[2] ?? '').trim() };
}

/** Commands matching the current composer draft while the user is still typing a command name. */
export function matchAssistantCommands(input: string): AssistantCommand[] {
  const raw = String(input ?? '');
  if (!raw.startsWith('/')) return [];
  const query = raw.slice(1);
  if (/\s/.test(query)) return [];
  return ASSISTANT_COMMANDS.filter((command) => command.name.startsWith(query.toLowerCase()));
}
