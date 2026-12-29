import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { resolveWorkspaceRoot } from './git';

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

export type WorkspaceFileKind = 'text' | 'markdown' | 'image' | 'video' | 'audio' | 'pdf' | 'binary';

export interface WorkspaceFilePreview {
  available: boolean;
  path: string;
  root?: string;
  kind: WorkspaceFileKind;
  mime?: string;
  size?: number;
  content?: string;
  truncated?: boolean;
  message?: string;
}

const MAX_DIRECTORY_ENTRIES = 2_000;
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_SEARCH_ENTRIES = 20_000;
const MAX_SEARCH_RESULTS = 100;
const MAX_SEARCH_DEPTH = 12;

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

const VIDEO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
};

const AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdx']);

const BINARY_EXTENSIONS = new Set([
  '.pdf', '.zip', '.gz', '.tar', '.tgz', '.7z', '.rar',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.class', '.jar', '.wasm',
]);

const SKIPPED_SEARCH_DIRS = new Set(['.git', 'node_modules', '.DS_Store']);

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function looksBinary(data: Buffer): boolean {
  return data.subarray(0, 8192).includes(0);
}

function safeResolve(root: string, relPath: string): { abs: string; rel: string } | null {
  const cleaned = relPath.replace(/\\/g, '/').trim().replace(/^\.\/+/, '');
  if (cleaned.includes('\0') || cleaned.startsWith('/') || isAbsolute(cleaned)) return null;
  if (cleaned.split('/').includes('..')) return null;
  const abs = resolve(root, cleaned);
  const rel = relative(root, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  try {
    const realRoot = realpathSync(root);
    const realAbs = realpathSync(abs);
    const realRel = relative(realRoot, realAbs);
    if (realRel.startsWith('..') || isAbsolute(realRel)) return null;
  } catch {
    /* path may not exist yet; caller reports a readable error */
  }
  return { abs, rel: toPosix(rel) };
}

async function resolveRoot(workspaceDir: string): Promise<{ root: string } | { message: string }> {
  if (!workspaceDir.trim()) return { message: 'Project has no local workspace directory.' };
  if (!existsSync(workspaceDir) || !statSync(workspaceDir).isDirectory()) {
    return { message: 'The project workspace directory does not exist.' };
  }
  return { root: await resolveWorkspaceRoot(workspaceDir) };
}

export function mimeForPath(path: string): string {
  const ext = extname(path).toLowerCase();
  return IMAGE_MIME[ext] ?? VIDEO_MIME[ext] ?? AUDIO_MIME[ext] ?? (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream');
}

export async function listWorkspaceDirectory(workspaceDir: string, relPath = ''): Promise<WorkspaceListing> {
  const requested = relPath.replace(/\\/g, '/').trim().replace(/^\.\/+/, '').replace(/\/+$/, '');
  const resolvedRoot = await resolveRoot(workspaceDir);
  if ('message' in resolvedRoot) {
    return { available: false, path: requested, entries: [], message: resolvedRoot.message };
  }
  const { root } = resolvedRoot;
  const target = safeResolve(root, requested);
  if (!target) return { available: false, root, path: requested, entries: [], message: 'Invalid path.' };
  if (!existsSync(target.abs) || !statSync(target.abs).isDirectory()) {
    return { available: false, root, path: requested, entries: [], message: 'Directory does not exist.' };
  }
  try {
    const dirents = readdirSync(target.abs, { withFileTypes: true }).filter(
      (entry) => entry.name !== '.git' && entry.name !== '.DS_Store',
    );
    const entries: WorkspaceEntry[] = [];
    for (const dirent of dirents.slice(0, MAX_DIRECTORY_ENTRIES)) {
      const entryPath = target.rel ? `${target.rel}/${dirent.name}` : dirent.name;
      const isDir = dirent.isDirectory();
      let size: number | undefined;
      if (!isDir) {
        try {
          size = statSync(join(target.abs, dirent.name)).size;
        } catch {
          /* skip size for unreadable entries */
        }
      }
      entries.push({ name: dirent.name, path: entryPath, type: isDir ? 'dir' : 'file', ...(size !== undefined ? { size } : {}) });
    }
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    return { available: true, root, path: target.rel, entries };
  } catch (err) {
    return {
      available: false,
      root,
      path: requested,
      entries: [],
      message: err instanceof Error ? err.message : 'Unable to read directory.',
    };
  }
}

export async function readWorkspaceFile(workspaceDir: string, relPath: string): Promise<WorkspaceFilePreview> {
  const requested = relPath.replace(/\\/g, '/').trim().replace(/^\.\/+/, '');
  const base: WorkspaceFilePreview = { available: false, path: requested, kind: 'binary' };
  if (!requested) return { ...base, message: 'Missing file path.' };
  const resolvedRoot = await resolveRoot(workspaceDir);
  if ('message' in resolvedRoot) return { ...base, message: resolvedRoot.message };
  const { root } = resolvedRoot;
  const target = safeResolve(root, requested);
  if (!target) return { ...base, root, message: 'File path is outside the project workspace.' };
  try {
    if (!existsSync(target.abs)) return { ...base, root, message: 'File does not exist.' };
    const stat = statSync(target.abs);
    if (!stat.isFile()) return { ...base, root, message: 'This is a directory, not a file.' };
    const ext = extname(target.abs).toLowerCase();
    if (IMAGE_MIME[ext]) {
      return { available: true, root, path: target.rel, kind: 'image', mime: IMAGE_MIME[ext], size: stat.size };
    }
    if (VIDEO_MIME[ext]) {
      return { available: true, root, path: target.rel, kind: 'video', mime: VIDEO_MIME[ext], size: stat.size };
    }
    if (AUDIO_MIME[ext]) {
      return { available: true, root, path: target.rel, kind: 'audio', mime: AUDIO_MIME[ext], size: stat.size };
    }
    if (ext === '.pdf') {
      return { available: true, root, path: target.rel, kind: 'pdf', mime: 'application/pdf', size: stat.size };
    }
    if (BINARY_EXTENSIONS.has(ext)) {
      return { available: true, root, path: target.rel, kind: 'binary', size: stat.size, message: 'Binary file; preview is not available.' };
    }
    const truncated = stat.size > MAX_TEXT_BYTES;
    let data: Buffer;
    if (truncated) {
      const fd = openSync(target.abs, 'r');
      try {
        const buffer = Buffer.alloc(MAX_TEXT_BYTES);
        const read = readSync(fd, buffer, 0, MAX_TEXT_BYTES, 0);
        data = buffer.subarray(0, read);
      } finally {
        closeSync(fd);
      }
    } else {
      data = readFileSync(target.abs);
    }
    if (looksBinary(data)) {
      return { available: true, root, path: target.rel, kind: 'binary', size: stat.size, message: 'Binary file; preview is not available.' };
    }
    const kind: WorkspaceFileKind = MARKDOWN_EXTENSIONS.has(ext) ? 'markdown' : 'text';
    return {
      available: true,
      root,
      path: target.rel,
      kind,
      mime: MARKDOWN_EXTENSIONS.has(ext) ? 'text/markdown' : 'text/plain',
      size: stat.size,
      content: data.toString('utf8'),
      truncated,
    };
  } catch (err) {
    return { ...base, root, message: err instanceof Error ? err.message : 'Unable to read file.' };
  }
}

export async function resolveWorkspaceFile(
  workspaceDir: string,
  relPath: string,
): Promise<{ ok: true; root: string; abs: string; mime: string; size: number } | { ok: false; status: number; message: string }> {
  const resolvedRoot = await resolveRoot(workspaceDir);
  if ('message' in resolvedRoot) return { ok: false, status: 404, message: resolvedRoot.message };
  const { root } = resolvedRoot;
  const target = safeResolve(root, relPath);
  if (!target) return { ok: false, status: 400, message: 'File path is outside the project workspace.' };
  try {
    if (!existsSync(target.abs)) return { ok: false, status: 404, message: 'File does not exist.' };
    const stat = statSync(target.abs);
    if (!stat.isFile()) return { ok: false, status: 400, message: 'This is not a file.' };
    return { ok: true, root, abs: target.abs, mime: mimeForPath(target.abs), size: stat.size };
  } catch (err) {
    return { ok: false, status: 500, message: err instanceof Error ? err.message : 'Unable to read file.' };
  }
}

export async function searchWorkspaceFiles(workspaceDir: string, query: string): Promise<WorkspaceSearchResult> {
  const q = query.trim();
  const base: WorkspaceSearchResult = { available: false, query: q, results: [], truncated: false };
  if (!q) return { ...base, available: true };
  const resolvedRoot = await resolveRoot(workspaceDir);
  if ('message' in resolvedRoot) return { ...base, message: resolvedRoot.message };
  const { root } = resolvedRoot;
  const needle = q.toLowerCase();
  const results: WorkspaceEntry[] = [];
  let scanned = 0;
  let truncated = false;
  const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: root, rel: '', depth: 0 }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > MAX_SEARCH_DEPTH) continue;
    let dirents;
    try {
      dirents = readdirSync(current.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      if (SKIPPED_SEARCH_DIRS.has(dirent.name)) continue;
      scanned++;
      if (scanned > MAX_SEARCH_ENTRIES) {
        truncated = true;
        break;
      }
      const entryPath = current.rel ? `${current.rel}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        stack.push({ abs: join(current.abs, dirent.name), rel: entryPath, depth: current.depth + 1 });
        continue;
      }
      if (!dirent.isFile()) continue;
      if (!entryPath.toLowerCase().includes(needle)) continue;
      let size: number | undefined;
      try {
        size = statSync(join(current.abs, dirent.name)).size;
      } catch {
        /* ignore */
      }
      results.push({ name: dirent.name, path: entryPath, type: 'file', ...(size !== undefined ? { size } : {}) });
      if (results.length >= MAX_SEARCH_RESULTS) {
        truncated = true;
        break;
      }
    }
    if (truncated) break;
  }

  results.sort((a, b) => a.path.localeCompare(b.path));
  return { available: true, root, query: q, results, truncated };
}
