import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  File,
  Folder,
  FolderOpen,
  Loader2,
  Search,
  Terminal,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type {
  ProjectChanges,
  WorkspaceEntry,
  WorkspaceFilePreview,
  WorkspaceListing,
  WorkspaceSearchResult,
} from '../lib/types';
import { Markdown } from './Markdown';

interface FileExplorerProps {
  issueId: string;
  changedFiles: ProjectChanges['files'];
  onLoadDirectory: (issueId: string, path: string) => Promise<WorkspaceListing>;
  onSearchFiles: (issueId: string, query: string) => Promise<WorkspaceSearchResult>;
  onLoadFile: (issueId: string, path: string) => Promise<WorkspaceFilePreview>;
  fileRawUrl: (issueId: string, path: string) => string;
  onOpenPath: (path: string) => void;
  onOpenTerminal: (dir: string) => void;
}

interface ExplorerMenuState {
  x: number;
  y: number;
  entry: WorkspaceEntry | null;
}

function formatSize(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function changeStatusKey(file: ProjectChanges['files'][number]): string {
  if (file.untracked) return 'U';
  if (file.status.includes('A')) return 'A';
  if (file.status.includes('D')) return 'D';
  if (file.status.includes('R')) return 'R';
  return 'M';
}

export function FileExplorer({
  issueId,
  changedFiles,
  onLoadDirectory,
  onSearchFiles,
  onLoadFile,
  fileRawUrl,
  onOpenPath,
  onOpenTerminal,
}: FileExplorerProps) {
  const [dirs, setDirs] = useState<Record<string, WorkspaceEntry[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [dirErrors, setDirErrors] = useState<Record<string, string>>({});
  const [rootInfo, setRootInfo] = useState<{ root?: string; available: boolean; message?: string } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<WorkspaceEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<WorkspaceFilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const { t } = useI18n();
  const [menu, setMenu] = useState<ExplorerMenuState | null>(null);
  const [notice, setNotice] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const previewRequestRef = useRef(0);
  const searchRequestRef = useRef(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const changedMap = new Map(changedFiles.map((file) => [file.path, file]));

  const loadDir = useCallback(
    async (path: string) => {
      setLoadingDirs((prev) => new Set(prev).add(path));
      setDirErrors((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      try {
        const listing = await onLoadDirectory(issueId, path);
        if (path === '') {
          setRootInfo({ root: listing.root, available: listing.available, message: listing.message });
        }
        if (!listing.available) {
          setDirErrors((prev) => ({ ...prev, [path]: listing.message ?? t('Unable to open folder.') }));
          return;
        }
        setDirs((prev) => ({ ...prev, [path]: listing.entries }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (path === '') setRootInfo((prev) => ({ ...(prev ?? { available: false }), available: false, message }));
        setDirErrors((prev) => ({ ...prev, [path]: message }));
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    },
    [issueId, onLoadDirectory],
  );

  useEffect(() => {
    setDirs({});
    setLoadingDirs(new Set());
    setDirErrors({});
    setRootInfo(null);
    setExpanded(new Set());
    setSelectedPath(null);
    setPreview(null);
    setPreviewError('');
    setPreviewLoading(false);
    void loadDir('');
  }, [loadDir]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onMouseDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const left = Math.min(menu.x, Math.max(8, window.innerWidth - rect.width - 8));
    const top = Math.min(menu.y, Math.max(8, window.innerHeight - rect.height - 8));
    if (left !== menu.x || top !== menu.y) {
      setMenu((prev) => (prev ? { ...prev, x: left, y: top } : prev));
    }
  }, [menu]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      searchRequestRef.current += 1;
      setSearchResults(null);
      setSearchError('');
      setSearching(false);
      return;
    }
    const request = searchRequestRef.current + 1;
    searchRequestRef.current = request;
    setSearching(true);
    setSearchError('');
    const timer = setTimeout(() => {
      onSearchFiles(issueId, q)
        .then((result) => {
          if (searchRequestRef.current !== request) return;
          if (!result.available) {
            setSearchError(result.message ?? t('Search is not available for this workspace.'));
            setSearchResults(null);
            return;
          }
          setSearchResults(result.results);
        })
        .catch((err) => {
          if (searchRequestRef.current !== request) return;
          setSearchError(err instanceof Error ? err.message : String(err));
          setSearchResults(null);
        })
        .finally(() => {
          if (searchRequestRef.current === request) setSearching(false);
        });
    }, 220);
    return () => clearTimeout(timer);
  }, [query, issueId, onSearchFiles]);

  const selectFile = async (path: string) => {
    const request = previewRequestRef.current + 1;
    previewRequestRef.current = request;
    setSelectedPath(path);
    setPreviewLoading(true);
    setPreviewError('');
    setPreview(null);
    try {
      const result = await onLoadFile(issueId, path);
      if (previewRequestRef.current === request) setPreview(result);
    } catch (err) {
      if (previewRequestRef.current === request) {
        setPreviewError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (previewRequestRef.current === request) setPreviewLoading(false);
    }
  };

  const showNotice = (text: string) => {
    setNotice(text);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(''), 1600);
  };

  const copyValue = async (text: string, label: string) => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      /* fall back to execCommand below */
    }
    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        textarea.remove();
      } catch {
        copied = false;
      }
    }
    showNotice(copied ? t('{label} copied', { label }) : t('Unable to copy'));
  };

  const joinAbs = (rel: string) => (rootInfo?.root ? `${rootInfo.root}/${rel}` : rel);
  const parentAbs = (path: string) => {
    const index = path.lastIndexOf('/');
    const parent = index === -1 ? '' : path.slice(0, index);
    return parent ? joinAbs(parent) : rootInfo?.root ?? '';
  };

  const openMenu = (event: ReactMouseEvent, entry: WorkspaceEntry | null) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: event.clientX + 2,
      y: event.clientY,
      entry,
    });
  };

  const toggleDir = (path: string) => {
    const willExpand = !expanded.has(path);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    if (willExpand && !dirs[path] && !loadingDirs.has(path)) void loadDir(path);
  };

  const renderEntries = (dirPath: string, depth: number) => {
    const entries = dirs[dirPath];
    const error = dirErrors[dirPath];
    if (error) {
      return (
        <div className="form-error explorer-tree-note" style={{ paddingLeft: 10 + depth * 14 }}>
          <AlertTriangle size={13} /> {error}
        </div>
      );
    }
    if (!entries) {
      return (
        <div className="muted-note explorer-tree-note" style={{ paddingLeft: 10 + depth * 14 }}>
          <Loader2 size={12} className="spin" /> {t('Loading…')}
        </div>
      );
    }
    if (entries.length === 0) {
      return (
        <div className="muted-note explorer-tree-note" style={{ paddingLeft: 10 + depth * 14 }}>
          {t('Empty folder')}
        </div>
      );
    }
    return entries.map((entry) => {
      if (entry.type === 'dir') {
        const open = expanded.has(entry.path);
        const hasChanges = changedFiles.some((file) => file.path.startsWith(`${entry.path}/`));
        return (
          <div key={entry.path}>
            <button
              className="file-tree-dir"
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => toggleDir(entry.path)}
              onContextMenu={(event) => openMenu(event, entry)}
              title={entry.path}
              type="button"
            >
              <ChevronDown size={12} className={`tree-chevron ${open ? '' : 'closed'}`} />
              {open ? (
                <FolderOpen size={13} className="file-tree-folder" />
              ) : (
                <Folder size={13} className="file-tree-folder" />
              )}
              <span className="file-tree-name">{entry.name}</span>
              {hasChanges && <span className="explorer-dir-dot" title={t('Contains changed files')} />}
            </button>
            {open && renderEntries(entry.path, depth + 1)}
          </div>
        );
      }
      const changed = changedMap.get(entry.path);
      return (
        <button
          key={entry.path}
          className={`file-tree-file ${selectedPath === entry.path ? 'active' : ''}`}
          style={{ paddingLeft: 10 + depth * 14 + 16 }}
          onClick={() => void selectFile(entry.path)}
          onContextMenu={(event) => openMenu(event, entry)}
          title={entry.path}
          type="button"
        >
          {changed ? (
            <span className={`change-status status-${changeStatusKey(changed)}`}>
              {changed.untracked ? '?' : changed.status}
            </span>
          ) : (
            <File size={12} className="file-tree-folder" />
          )}
          <span className="file-tree-name">{entry.name}</span>
        </button>
      );
    });
  };

  const rawUrl = selectedPath ? fileRawUrl(issueId, selectedPath) : '';
  const absPath = selectedPath && rootInfo?.root ? `${rootInfo.root}/${selectedPath}` : '';
  const selectedChange = selectedPath ? changedMap.get(selectedPath) : undefined;
  const showSearch = query.trim().length > 0;

  return (
    <>
    <div className="changes-panel-body">
      <aside className="changes-tree" onContextMenu={(event) => openMenu(event, null)}>
        <div className="explorer-search">
          <Search size={12} className="explorer-search-icon" />
          <input
            className="explorer-search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Search files…')}
            aria-label={t('Search workspace files')}
          />
        </div>
        {showSearch ? (
          searching && !searchResults ? (
            <div className="muted-note explorer-tree-note">
              <Loader2 size={12} className="spin" /> {t('Searching…')}
            </div>
          ) : searchError ? (
            <div className="form-error explorer-tree-note">
              <AlertTriangle size={13} /> {searchError}
            </div>
          ) : searchResults && searchResults.length > 0 ? (
            searchResults.map((entry) => (
              <button
                key={entry.path}
                className={`file-tree-file ${selectedPath === entry.path ? 'active' : ''}`}
                onClick={() => void selectFile(entry.path)}
                onContextMenu={(event) => openMenu(event, entry)}
                title={entry.path}
                type="button"
              >
                <File size={12} className="file-tree-folder" />
                <span className="file-tree-name">{entry.path}</span>
              </button>
            ))
          ) : (
            <div className="muted-note explorer-tree-note">{t('No matching files')}</div>
          )
        ) : !rootInfo && !dirs[''] ? (
          <div className="muted-note explorer-tree-note">
            <Loader2 size={12} className="spin" /> {t('Loading workspace…')}
          </div>
        ) : rootInfo && !rootInfo.available ? (
          <div className="muted-note explorer-tree-note">{rootInfo.message ?? t('Unable to open workspace.')}</div>
        ) : (
          renderEntries('', 0)
        )}
      </aside>
      <div
        className="changes-diff"
        onContextMenu={(event) => {
          if (!selectedPath) return;
          openMenu(event, {
            name: selectedPath.split('/').pop() ?? selectedPath,
            path: selectedPath,
            type: 'file',
          });
        }}
      >
        {!selectedPath ? (
          <div className="changes-diff-empty muted-note">{t('Select a file on the left to preview it')}</div>
        ) : (
          <>
            <div className="changes-diff-head">
              {selectedChange && (
                <span className={`change-status status-${changeStatusKey(selectedChange)}`}>
                  {selectedChange.untracked ? '?' : selectedChange.status}
                </span>
              )}
              <span className="changes-diff-path">{selectedPath}</span>
              <div className="changes-diff-head-actions">
                {preview?.size !== undefined && <span className="explorer-file-size">{formatSize(preview.size)}</span>}
                {absPath && (
                  <button className="text-btn" onClick={() => onOpenPath(absPath)} type="button">
                    <ExternalLink size={12} /> {t('Open')}
                  </button>
                )}
              </div>
            </div>
            {previewLoading ? (
              <div className="changes-diff-empty muted-note">
                <Loader2 size={14} className="spin" /> {t('Loading file…')}
              </div>
            ) : previewError ? (
              <div className="form-error changes-diff-empty">
                <AlertTriangle size={14} /> {previewError}
              </div>
            ) : !preview || !preview.available ? (
              <div className="changes-diff-empty muted-note">{preview?.message ?? t('Unable to read file.')}</div>
            ) : preview.kind === 'image' ? (
              <div className="explorer-preview explorer-media">
                <img src={rawUrl} alt={selectedPath} />
              </div>
            ) : preview.kind === 'video' ? (
              <div className="explorer-preview explorer-media">
                <video src={rawUrl} controls className="explorer-video" />
              </div>
            ) : preview.kind === 'audio' ? (
              <div className="explorer-preview explorer-audio-wrap">
                <audio src={rawUrl} controls className="explorer-audio" />
              </div>
            ) : preview.kind === 'pdf' ? (
              <div className="explorer-preview">
                <iframe src={rawUrl} title={selectedPath} className="explorer-pdf" />
              </div>
            ) : preview.kind === 'binary' ? (
              <div className="changes-diff-empty muted-note">{preview.message ?? t('Binary file; preview is not available.')}</div>
            ) : preview.kind === 'markdown' ? (
              <div className="explorer-preview">
                <div className="explorer-markdown">
                  <Markdown text={preview.content ?? ''} />
                </div>
                {preview.truncated && <div className="diff-truncated-note">{t('This file is long and has been truncated.')}</div>}
              </div>
            ) : (
              <div className="explorer-preview">
                <pre className="explorer-text">{preview.content || t('(empty file)')}</pre>
                {preview.truncated && <div className="diff-truncated-note">{t('This file is long and has been truncated.')}</div>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
    {menu &&
      createPortal(
      <div
        ref={menuRef}
        className="explorer-menu"
        style={{ left: menu.x, top: menu.y }}
        role="menu"
        onContextMenu={(event) => event.preventDefault()}
      >
        {menu.entry ? (
          <>
            {menu.entry.type === 'file' ? (
              <>
                <button
                  className="explorer-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const entry = menu.entry!;
                    setMenu(null);
                    void selectFile(entry.path);
                  }}
                  type="button"
                >
                  <Eye size={14} /> {t('Preview')}
                </button>
                <button
                  className="explorer-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const entry = menu.entry!;
                    setMenu(null);
                    onOpenPath(joinAbs(entry.path));
                  }}
                  type="button"
                >
                  <ExternalLink size={14} /> {t('Open in Default App')}
                </button>
              </>
            ) : (
              <>
                <button
                  className="explorer-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const entry = menu.entry!;
                    setMenu(null);
                    toggleDir(entry.path);
                  }}
                  type="button"
                >
                  <FolderOpen size={14} /> {expanded.has(menu.entry.path) ? t('Collapse Folder') : t('Expand Folder')}
                </button>
                <button
                  className="explorer-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const entry = menu.entry!;
                    setMenu(null);
                    onOpenPath(joinAbs(entry.path));
                  }}
                  type="button"
                >
                  <FolderOpen size={14} /> {t('Open in Finder')}
                </button>
              </>
            )}
            <div className="explorer-menu-sep" />
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                const entry = menu.entry!;
                setMenu(null);
                onOpenTerminal(entry.type === 'dir' ? joinAbs(entry.path) : parentAbs(entry.path));
              }}
              type="button"
            >
              <Terminal size={14} /> {t('Open in Terminal')}
            </button>
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                const entry = menu.entry!;
                setMenu(null);
                void copyValue(joinAbs(entry.path), t('Path'));
              }}
              type="button"
            >
              <Copy size={14} /> {t('Copy Path')}
            </button>
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                const entry = menu.entry!;
                setMenu(null);
                void copyValue(entry.path, t('Relative path'));
              }}
              type="button"
            >
              <Copy size={14} /> {t('Copy Relative Path')}
            </button>
          </>
        ) : (
          <>
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                if (rootInfo?.root) onOpenPath(rootInfo.root);
              }}
              type="button"
            >
              <FolderOpen size={14} /> {t('Open Workspace in Finder')}
            </button>
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                if (rootInfo?.root) onOpenTerminal(rootInfo.root);
              }}
              type="button"
            >
              <Terminal size={14} /> {t('Open in Terminal')}
            </button>
            <div className="explorer-menu-sep" />
            <button
              className="explorer-menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                if (rootInfo?.root) void copyValue(rootInfo.root, t('Workspace path'));
              }}
              type="button"
            >
              <Copy size={14} /> {t('Copy Workspace Path')}
            </button>
          </>
        )}
      </div>,
      document.body,
    )}
    {notice && createPortal(<div className="explorer-notice">{notice}</div>, document.body)}
    </>
  );
}
