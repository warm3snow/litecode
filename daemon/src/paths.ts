import { homedir } from 'node:os';
import { join } from 'node:path';

export function dataDir(): string {
  return process.env.LITECODE_HOME?.trim() || join(homedir(), '.litecode');
}

export function dbFile(): string {
  return join(dataDir(), 'litecode.db');
}

export function workspaceRoot(): string {
  return join(dataDir(), 'workspaces');
}
