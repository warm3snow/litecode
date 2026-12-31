import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  FileDiff,
  Folder,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Paperclip,
  Play,
  RotateCcw,
  Send,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  formatClock,
  formatDateTime,
  formatDuration,
  initials,
  ISSUE_PRIORITIES,
  ISSUE_STATUS_META,
  isActiveRunStatus,
  manualIssueTargets,
  PRIORITY_META,
  projectDisplayName,
  PROVIDER_LABEL,
  RUN_STATUS_META,
  timeAgo,
} from '../lib/format';
import type { Agent, Attachment, GitFileDiff, IssueDetail, IssueStatus, Project, ProjectChanges, Run, RunEvent, WorkspaceFilePreview, WorkspaceListing, WorkspaceSearchResult } from '../lib/types';
import { FileExplorer } from './FileExplorer';
import { Markdown } from './Markdown';

interface IssuePageProps {
  issue: IssueDetail;
  projects: Project[];
  agents: Agent[];
  selectedRunId: string | null;
  runEvents: RunEvent[];
  loadingEvents: boolean;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<{ title: string; description: string; status: IssueStatus; priority: string; project_id: string; assignee_agent_id: string | null; auto_run: boolean }>,
  ) => Promise<void>;
  onDelete: (issue: IssueDetail) => void;
  onAddComment: (id: string, body: string, attachmentIds?: string[]) => Promise<void>;
  onEditComment: (id: string, commentId: string, body: string) => Promise<void>;
  onDeleteComment: (id: string, commentId: string) => Promise<void>;
  onStartRun: (id: string) => Promise<void>;
  onCancelRun: (id: string) => Promise<void>;
  onCancelTask: (id: string) => Promise<void>;
  onUncancelTask: (id: string) => Promise<void>;
  onAccept: (id: string) => Promise<void>;
  onUploadAttachment: (file: File) => Promise<Attachment>;
  attachmentUrl: (id: string) => string;
  onLoadChanges: (issueId: string) => Promise<ProjectChanges>;
  onLoadFileDiff: (issueId: string, path: string) => Promise<GitFileDiff>;
  onLoadIssueFiles: (issueId: string, path?: string) => Promise<WorkspaceListing>;
  onSearchIssueFiles: (issueId: string, query: string) => Promise<WorkspaceSearchResult>;
  onLoadIssueFile: (issueId: string, path: string) => Promise<WorkspaceFilePreview>;
  issueFileRawUrl: (issueId: string, path: string) => string;
  onOpenPath: (path: string) => void;
  onOpenTerminal: (dir: string) => void;
  onSelectRun: (runId: string) => void;
}

const EVENT_LABEL: Record<string, string> = {
  status: 'STATUS',
  tool: 'TOOL',
  tool_result: 'RESULT',
  text: 'OUTPUT',
  thinking: 'THINK',
  log: 'LOG',
  stderr: 'STDERR',
  error: 'ERROR',
};

function runTone(run: Run): string {
  return `run-${run.status}`;
}

function formatRunTime(ts: number): string {
  return new Date(ts)
    .toLocaleString('en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(',', '');
}

function formatRunEndTime(start: number, end: number): string {
  if (new Date(start).toDateString() === new Date(end).toDateString()) {
    return new Date(end).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' });
  }
  return formatRunTime(end);
}

function changeStatusKey(file: ProjectChanges['files'][number]): string {
  if (file.untracked) return 'U';
  return file.status.replace(/[^A-Z]/g, '')[0] ?? 'M';
}

function diffLineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'diff-meta';
  if (line.startsWith('@@')) return 'diff-hunk';
  if (
    line.startsWith('diff ') ||
    line.startsWith('index ') ||
    line.startsWith('new file') ||
    line.startsWith('deleted file') ||
    line.startsWith('similarity ') ||
    line.startsWith('rename ')
  ) {
    return 'diff-meta';
  }
  if (line.startsWith('+')) return 'diff-add';
  if (line.startsWith('-')) return 'diff-del';
  return 'diff-ctx';
}

interface FileTreeDir {
  name: string;
  path: string;
  dirs: FileTreeDir[];
  files: ProjectChanges['files'];
}

function buildFileTree(files: ProjectChanges['files']): FileTreeDir {
  const root: FileTreeDir = { name: '', path: '', dirs: [], files: [] };
  const dirMap = new Map<string, FileTreeDir>();
  const ensureDir = (segments: string[]): FileTreeDir => {
    let current = root;
    let accum = '';
    for (const segment of segments) {
      accum = accum ? `${accum}/${segment}` : segment;
      let next = dirMap.get(accum);
      if (!next) {
        next = { name: segment, path: accum, dirs: [], files: [] };
        dirMap.set(accum, next);
        current.dirs.push(next);
      }
      current = next;
    }
    return current;
  };
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const segments = file.path.split('/');
    segments.pop();
    ensureDir(segments).files.push(file);
  }
  return root;
}

interface FileTreeProps {
  dir: FileTreeDir;
  depth: number;
  selected: string | null;
  collapsed: Set<string>;
  onToggleDir: (path: string) => void;
  onSelect: (path: string) => void;
}

function FileTree({ dir, depth, selected, collapsed, onToggleDir, onSelect }: FileTreeProps) {
  return (
    <div className="file-tree-level">
      {dir.dirs.map((child) => {
        const closed = collapsed.has(child.path);
        return (
          <div key={child.path}>
            <button
              className="file-tree-dir"
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => onToggleDir(child.path)}
              title={child.path}
              type="button"
            >
              <ChevronDown size={12} className={`tree-chevron ${closed ? 'closed' : ''}`} />
              <Folder size={13} className="file-tree-folder" />
              <span className="file-tree-name">{child.name}</span>
            </button>
            {!closed && (
              <FileTree
                dir={child}
                depth={depth + 1}
                selected={selected}
                collapsed={collapsed}
                onToggleDir={onToggleDir}
                onSelect={onSelect}
              />
            )}
          </div>
        );
      })}
      {dir.files.map((file) => (
        <button
          key={file.path}
          className={`file-tree-file ${selected === file.path ? 'active' : ''}`}
          style={{ paddingLeft: 10 + depth * 14 + 15 }}
          onClick={() => onSelect(file.path)}
          title={file.path}
          type="button"
        >
          <span className={`change-status status-${changeStatusKey(file)}`}>{file.untracked ? '?' : file.status}</span>
          <span className="file-tree-name">{file.path.split('/').pop()}</span>
        </button>
      ))}
    </div>
  );
}

export function IssuePage({
  issue,
  projects,
  agents,
  selectedRunId,
  runEvents,
  loadingEvents,
  onClose,
  onUpdate,
  onDelete,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onStartRun,
  onCancelRun,
  onCancelTask,
  onUncancelTask,
  onAccept,
  onUploadAttachment,
  attachmentUrl,
  onLoadChanges,
  onLoadFileDiff,
  onLoadIssueFiles,
  onSearchIssueFiles,
  onLoadIssueFile,
  issueFileRawUrl,
  onOpenPath,
  onOpenTerminal,
  onSelectRun,
}: IssuePageProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.description);
  const [comment, setComment] = useState('');
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);
  const [changes, setChanges] = useState<ProjectChanges | null>(null);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState('');
  const [changesOpen, setChangesOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<'changes' | 'explorer'>('changes');
  const [panelMaximized, setPanelMaximized] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<GitFileDiff | null>(null);
  const [fileDiffLoading, setFileDiffLoading] = useState(false);
  const [fileDiffError, setFileDiffError] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const { locale, t } = useI18n();
  const [error, setError] = useState('');
  const [openLogRunId, setOpenLogRunId] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const diffRequestRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditing(false);
    setTitle(issue.title);
    setDescription(issue.description);
    setError('');
    setPendingAttachments([]);
    setUploadError('');
    setPreviewImage(null);
    setChangesOpen(false);
    setPanelTab('changes');
    setPanelMaximized(false);
    setSelectedFile(null);
    setFileDiff(null);
    setFileDiffError('');
    setFileDiffLoading(false);
    setCollapsedDirs(new Set());
    setOpenLogRunId(null);
    setEditingCommentId(null);
    setEditingCommentBody('');
  }, [issue.id]);

  useEffect(() => {
    if (!editing) {
      setTitle(issue.title);
      setDescription(issue.description);
    }
  }, [issue.title, issue.description, editing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (previewImage) {
        setPreviewImage(null);
        return;
      }
      if (changesOpen) {
        setChangesOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewImage, changesOpen]);

  useEffect(() => {
    const el = logRef.current;
    if (el && openLogRunId) el.scrollTop = el.scrollHeight;
  }, [runEvents, openLogRunId]);

  const selectFile = async (path: string) => {
    const request = diffRequestRef.current + 1;
    diffRequestRef.current = request;
    setSelectedFile(path);
    setFileDiffLoading(true);
    setFileDiffError('');
    setFileDiff(null);
    try {
      const result = await onLoadFileDiff(issue.id, path);
      if (diffRequestRef.current === request) setFileDiff(result);
    } catch (err) {
      if (diffRequestRef.current === request) {
        setFileDiffError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (diffRequestRef.current === request) setFileDiffLoading(false);
    }
  };

  const loadChanges = async (): Promise<void> => {
    setChangesLoading(true);
    setChangesError('');
    try {
      const result = await onLoadChanges(issue.id);
      setChanges(result);
      if (selectedFile) {
        if (result.files.some((file) => file.path === selectedFile)) {
          void selectFile(selectedFile);
        } else {
          diffRequestRef.current += 1;
          setSelectedFile(null);
          setFileDiff(null);
          setFileDiffError('');
          setFileDiffLoading(false);
        }
      }
    } catch (err) {
      setChangesError(err instanceof Error ? err.message : String(err));
    } finally {
      setChangesLoading(false);
    }
  };

  const openChangesPanel = (tab: 'changes' | 'explorer' = 'changes') => {
    setPanelTab(tab);
    setChangesOpen(true);
    void loadChanges();
  };

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const fileTree = changes && changes.available ? buildFileTree(changes.files) : null;
  const selectedChange = changes?.files.find((file) => file.path === selectedFile) ?? null;

  useEffect(() => {
    let cancelled = false;
    setChangesLoading(true);
    setChangesError('');
    onLoadChanges(issue.id)
      .then((result) => {
        if (!cancelled) setChanges(result);
      })
      .catch((err) => {
        if (!cancelled) setChangesError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setChangesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onLoadChanges, issue.id, issue.project_id, issue.project.repo_path, issue.status, issue.runs.length]);

  const activeRun = issue.active_run;
  const hasAgent = Boolean(issue.assignee_agent_id);
  const statusChoices: IssueStatus[] = [
    issue.status,
    ...manualIssueTargets(issue.status).filter((status) => status !== issue.status),
  ];
  const canEditStatus = !activeRun && statusChoices.length > 1;

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!title.trim()) {
      setError(t('Title cannot be empty'));
      return;
    }
    await act('edit', async () => {
      await onUpdate(issue.id, { title: title.trim(), description: description.trim() });
      setEditing(false);
    });
  };

  const sendComment = async () => {
    const body = comment.trim();
    if (!body && pendingAttachments.length === 0) return;
    if (busy === 'comment' || uploading) return;
    const attachmentIds = pendingAttachments.map((item) => item.id);
    await act('comment', async () => {
      await onAddComment(issue.id, body, attachmentIds);
      setComment('');
      setPendingAttachments([]);
      setUploadError('');
    });
  };

  const attachFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length === 0) return;
    setUploading(true);
    setUploadError('');
    try {
      for (const file of images) {
        const attachment = await onUploadAttachment(file);
        setPendingAttachments((prev) => [...prev, attachment]);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(event.clipboardData.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      void attachFiles(files);
    }
  };

  const flushFeedback = async (): Promise<void> => {
    const body = comment.trim();
    if (!body && pendingAttachments.length === 0) return;
    await onAddComment(issue.id, body, pendingAttachments.map((item) => item.id));
    setComment('');
    setPendingAttachments([]);
    setUploadError('');
  };

  const feedbackDisabled = busy === 'accept' || busy === 'reopen' || busy === 'run' || uploading;

  const toggleRunLog = (runId: string) => {
    if (openLogRunId === runId) {
      setOpenLogRunId(null);
      return;
    }
    setOpenLogRunId(runId);
    if (selectedRunId !== runId) onSelectRun(runId);
  };

  const renderRunLog = (runId: string) => {
    if (openLogRunId !== runId) return null;
    const events = selectedRunId === runId ? runEvents : [];
    const loading = selectedRunId !== runId || loadingEvents;
    return (
      <div className="thread-log">
        <div className="log-viewer" ref={logRef}>
          {loading && events.length === 0 && (
            <div className="log-placeholder">
              <Loader2 size={14} className="spin" /> Loading log…
            </div>
          )}
          {!loading && events.length === 0 && <div className="log-placeholder">{t('No log events yet')}</div>}
          {events.map((event) => (
            <div key={event.id ?? `${event.run_id}-${event.seq}`} className={`log-line log-${event.type}`}>
              <span className="log-seq">{String(event.seq).padStart(2, '0')}</span>
              <span className="log-time">{formatClock(event.created_at)}</span>
              <span className="log-type">{t(EVENT_LABEL[event.type] ?? event.type.toUpperCase())}</span>
              <span className="log-content">{event.content}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const commentsNewestFirst = [...issue.comments].reverse();
  const latestUserCommentId =
    commentsNewestFirst.find((item) => item.author_type === 'user')?.id ?? null;

  const saveCommentEdit = async (commentId: string) => {
    await act('comment-edit', async () => {
      await onEditComment(issue.id, commentId, editingCommentBody.trim());
      setEditingCommentId(null);
      setEditingCommentBody('');
    });
  };

  const removeComment = async (commentId: string) => {
    await act('comment-delete', async () => {
      await onDeleteComment(issue.id, commentId);
      if (editingCommentId === commentId) {
        setEditingCommentId(null);
        setEditingCommentBody('');
      }
    });
  };

  const liveText =
    activeRun && selectedRunId === activeRun.id
      ? runEvents
          .filter((event) => event.type === 'text')
          .map((event) => event.content)
          .join('\n\n')
      : '';

  return (
    <div className="issue-page" role="region" aria-label={`${issue.identifier} ${issue.title}`}>
        <header className="drawer-topbar">
          <div className="drawer-breadcrumb">
            <button className="text-btn issue-back-btn" onClick={onClose} type="button">
              <ChevronLeft size={15} /> {t('Back')}
            </button>
            <span className="crumb-sep">/</span>
            <span className="crumb-project">{issue.project.key}</span>
            <span className="crumb-sep">/</span>
            <span className="issue-id">{issue.identifier}</span>
          </div>
          <div className="drawer-topbar-actions">
            {!editing && (
              <button
                className="icon-btn small"
                onClick={() => setEditing(true)}
                title={t('Edit title and description')}
                type="button"
              >
                <Pencil size={15} />
              </button>
            )}
            {issue.canceled_at ? (
              <button
                className="icon-btn small"
                onClick={() => void act('cancel-mark', () => onUncancelTask(issue.id))}
                disabled={busy === 'cancel-mark'}
                title={t('Clear cancel mark')}
                type="button"
              >
                <RotateCcw size={15} />
              </button>
            ) : (
              <button
                className="icon-btn small"
                onClick={() => void act('cancel-mark', () => onCancelTask(issue.id))}
                disabled={busy === 'cancel-mark'}
                title={t('Cancel task (keeps its status)')}
                type="button"
              >
                <Ban size={15} />
              </button>
            )}
            <button className="icon-btn small danger-hover" onClick={() => onDelete(issue)} title={t('Delete task')} type="button">
              <Trash2 size={15} />
            </button>
          </div>
        </header>

        <div className="drawer-body">
          <div className="drawer-main">
            <div className="drawer-scroll">
              {error && (
                <div className="form-error drawer-error">
                  <AlertTriangle size={14} /> {error}
                </div>
              )}

              {editing ? (
                <div className="drawer-edit">
                  <input className="input input-lg" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
                  <textarea
                    className="textarea"
                    rows={5}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder={t('Add details (Markdown supported)')}
                  />
                  <div className="drawer-edit-actions">
                    <button className="btn ghost" onClick={() => setEditing(false)} type="button" disabled={busy === 'edit'}>
                      {t('Cancel')}
                    </button>
                    <button className="btn primary" onClick={() => void saveEdit()} type="button" disabled={busy === 'edit'}>
                      <Check size={15} /> {busy === 'edit' ? t('Saving…') : t('Save')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="issue-head">
                  <h1 className="drawer-title">{issue.title}</h1>
                  <div className="issue-meta">
                    <span className={`status-chip status-${issue.status}`}>
                      <span className="status-chip-dot" />
                      {t(ISSUE_STATUS_META[issue.status].label)}
                    </span>
                    <span className="meta-sep">·</span>
                    <span>{issue.assignee?.name ?? t('Unassigned')}</span>
                    {issue.priority !== 'none' && (
                      <>
                        <span className="meta-sep">·</span>
                        <span>{t('{priority} priority', { priority: t(PRIORITY_META[issue.priority].label) })}</span>
                      </>
                    )}
                    <span className="meta-sep">·</span>
                    <span>{t('Updated {time}', { time: timeAgo(issue.updated_at, locale) })}</span>
                  </div>
                </div>
              )}

              {issue.canceled_at && (
                <div className="canceled-banner">
                  <Ban size={14} />
                  <span>{t('Marked as canceled. Its status is unchanged — you can still edit, run, or clear this mark.')}</span>
                  <button
                    className="text-btn"
                    onClick={() => void act('cancel-mark', () => onUncancelTask(issue.id))}
                    disabled={busy === 'cancel-mark'}
                    type="button"
                  >
                    {t('Clear mark')}
                  </button>
                </div>
              )}

              {activeRun ? (
                <>
                  <section className="issue-action-row">
                    <div className="active-run-info">
                      <Loader2 size={15} className="spin" />
                      <div>
                        <div className="active-run-title">{t('{name} is running', { name: issue.assignee?.name ?? t('Agent') })}</div>
                        <div className="active-run-sub">
                          {t('Started {time} · Elapsed {duration}', { time: formatClock(activeRun.started_at ?? activeRun.created_at), duration: formatDuration(activeRun.started_at, null) })}
                        </div>
                      </div>
                    </div>
                    <div className="action-buttons">
                      <button
                        className="btn danger sm"
                        onClick={() => void act('cancel', () => onCancelRun(issue.id))}
                        disabled={busy === 'cancel'}
                        type="button"
                      >
                        <Square size={12} /> {busy === 'cancel' ? t('Canceling…') : t('Stop Run')}
                      </button>
                    </div>
                  </section>
                </>
              ) : issue.status === 'in_review' ? (
                <section className="issue-action-row">
                  <div className="action-note">
                    <strong>{t('Waiting for review')}</strong>
                  </div>
                  <div className="action-buttons">
                    <button
                      className="btn primary sm"
                      onClick={() => void act('accept', () => onAccept(issue.id))}
                      disabled={busy === 'accept'}
                      type="button"
                    >
                      <Check size={14} /> {busy === 'accept' ? t('Working…') : t('Accept')}
                    </button>
                  </div>
                </section>
              ) : issue.status === 'done' ? (
                <section className="issue-action-row end">
                  <button
                    className="btn ghost sm"
                    onClick={() =>
                      void act('reopen', async () => {
                        await flushFeedback();
                        await onUpdate(issue.id, { status: 'todo' });
                      })
                    }
                    disabled={feedbackDisabled}
                    title={t('Moves back to To Do; unsent comment text and screenshots are passed to the Agent on the next run')}
                    type="button"
                  >
                    <RotateCcw size={13} /> {busy === 'reopen' ? t('Working…') : t('Reopen')}
                  </button>
                </section>
              ) : issue.status !== 'in_progress' ? (
                <section className="issue-action-row">
                  <div className="action-note">
                    {hasAgent ? (
                      <>
                        {t('Assigned to')} <strong>{issue.assignee?.name}</strong>
                        {issue.auto_run && ` · ${t('Auto-run on')}`}
                      </>
                    ) : (
                      t('Select an assignee to start the Agent.')
                    )}
                  </div>
                  <button
                    className="btn primary sm"
                    onClick={() =>
                      void act('run', async () => {
                        await flushFeedback();
                        await onStartRun(issue.id);
                      })
                    }
                    disabled={!hasAgent || busy === 'run' || uploading}
                    title={t('Unsent comment text and screenshots are sent with the run')}
                    type="button"
                  >
                    <Play size={13} /> {busy === 'run' ? t('Starting…') : t('Start Agent')}
                  </button>
                </section>
              ) : null}

              {!editing && (
                <section className="drawer-section drawer-desc-section">
                  <div className="section-label">{t('Description')}</div>
                  {issue.description.trim() ? (
                    <Markdown text={issue.description} className="drawer-desc" />
                  ) : (
                    <div className="muted-note">{t('No description yet — click the pencil to add one.')}</div>
                  )}
                </section>
              )}

              <section className="drawer-section thread-section">
                <div className="thread-head">
                  <div className="thread-head-title">
                    <span className="section-label">{t('Comments')}</span>
                    <span className="count-badge">{issue.comments.length}</span>
                  </div>
                  <div className="thread-head-actions">
                    {changes?.available && (
                      <span className="thread-changes">
                        {changes.files.length === 0
                          ? t('No files changed')
                          : (changes.files.length === 1 ? t('{count} changed file vs HEAD', { count: changes.files.length }) : t('{count} changed files vs HEAD', { count: changes.files.length }))}
                        {changes.branch && <span className="mono-chip">{changes.branch}</span>}
                      </span>
                    )}
                    <button className="btn ghost sm" onClick={() => openChangesPanel('explorer')} type="button">
                      <FolderOpen size={13} /> {t('Explore Files')}
                    </button>
                    {issue.project.repo_path && (
                      <button className="btn ghost sm" onClick={() => openChangesPanel('changes')} type="button">
                        <FileDiff size={13} /> {t('View Changes')}
                      </button>
                    )}
                  </div>
                </div>

                {uploadError && (
                  <div className="form-error composer-error">
                    <AlertTriangle size={14} /> {uploadError}
                  </div>
                )}
                <div className="thread-composer">
                  <div className="comment-avatar comment-avatar-user">{t('Me')}</div>
                  <div className="composer">
                    {(pendingAttachments.length > 0 || uploading) && (
                      <div className="composer-attachments">
                        {pendingAttachments.map((attachment) => (
                          <div key={attachment.id} className="composer-attachment">
                            <img src={attachmentUrl(attachment.id)} alt={attachment.name} />
                            <button
                              className="attach-remove"
                              onClick={() =>
                                setPendingAttachments((prev) => prev.filter((item) => item.id !== attachment.id))
                              }
                              aria-label={t('Remove {name}', { name: attachment.name })}
                              type="button"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                        {uploading && (
                          <div className="composer-attachment uploading">
                            <Loader2 size={14} className="spin" />
                          </div>
                        )}
                      </div>
                    )}
                    <textarea
                      className="textarea composer-input"
                      rows={2}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onPaste={handlePaste}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          void sendComment();
                        }
                      }}
                      placeholder={t('Write a comment, or paste a screenshot…')}
                      title={t('Enter to send · Shift+Enter for new line')}
                    />
                    <div className="composer-bar">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        hidden
                        onChange={(event) => {
                          const files = Array.from(event.target.files ?? []);
                          event.target.value = '';
                          void attachFiles(files);
                        }}
                      />
                      <button
                        className="icon-btn small composer-attach"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading}
                        title={t('Attach image')}
                        type="button"
                      >
                        {uploading ? <Loader2 size={15} className="spin" /> : <Paperclip size={15} />}
                      </button>
                      <button
                        className="btn primary sm composer-send"
                        onClick={() => void sendComment()}
                        disabled={(!comment.trim() && pendingAttachments.length === 0) || uploading || busy === 'comment'}
                        title={t('Enter to send · Shift+Enter for new line')}
                        type="button"
                      >
                        <Send size={13} /> {busy === 'comment' ? t('Sending…') : t('Send')}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="comment-list">
                  {activeRun && (
                    <article className="comment comment-agent comment-live">
                      <div className="comment-avatar comment-avatar-agent">
                        {initials(issue.assignee?.name ?? t('Agent'))}
                      </div>
                      <div className="comment-main">
                        <header className="comment-head">
                          <span className="comment-author">{issue.assignee?.name ?? t('Agent')}</span>
                          <span
                            className="comment-time"
                            title={formatDateTime(activeRun.started_at ?? activeRun.created_at)}
                          >
                            {timeAgo(activeRun.started_at ?? activeRun.created_at, locale)}
                          </span>
                        </header>
                        {liveText.trim() && (
                          <div className="comment-streaming">
                            <Markdown text={liveText} className="comment-body" />
                            <span className="stream-caret" aria-hidden="true" />
                          </div>
                        )}
                        <div className="comment-run">
                          <span className={`run-status-badge ${runTone(activeRun)}`}>
                            <Loader2 size={12} className="spin" />
                            {t(RUN_STATUS_META[activeRun.status].label)}
                          </span>
                          <span className="comment-run-meta">
                            #{(() => {
                              const idx = issue.runs.findIndex((candidate) => candidate.id === activeRun.id);
                              return idx >= 0 ? issue.runs.length - idx : issue.runs.length + 1;
                            })()}{' '}
                            · {t('Started {time} · {duration}', { time: formatClock(activeRun.started_at ?? activeRun.created_at), duration: formatDuration(activeRun.started_at, null) })}
                          </span>
                          <button
                            className="text-btn comment-log-toggle"
                            onClick={() => toggleRunLog(activeRun.id)}
                            type="button"
                          >
                            <ChevronDown
                              size={14}
                              style={{
                                transform: openLogRunId === activeRun.id ? 'rotate(0deg)' : 'rotate(-90deg)',
                                transition: 'transform .15s',
                              }}
                            />
                            Log{' '}
                            <span className="log-count">
                              {selectedRunId === activeRun.id ? runEvents.length : ''}
                            </span>
                          </button>
                        </div>
                        {renderRunLog(activeRun.id)}
                      </div>
                    </article>
                  )}
                  {commentsNewestFirst.map((item) => {
                    const run = item.run_id ? issue.runs.find((candidate) => candidate.id === item.run_id) ?? null : null;
                    const runIndex = run ? issue.runs.findIndex((candidate) => candidate.id === run.id) : -1;
                    const runNumber = runIndex >= 0 ? issue.runs.length - runIndex : null;
                    return (
                      <article key={item.id} className={`comment comment-${item.author_type}`}>
                        <div className={`comment-avatar comment-avatar-${item.author_type}`}>
                          {item.author_type === 'system' ? (
                            <Terminal size={13} />
                          ) : item.author_type === 'agent' ? (
                            initials(item.author_name)
                          ) : (
                            t('Me')
                          )}
                        </div>
                        <div className="comment-main">
                          <header className="comment-head">
                            <span className="comment-author">{item.author_name}</span>
                            <span className="comment-time" title={formatDateTime(item.created_at)}>
                              {timeAgo(item.created_at, locale)}
                            </span>
                            {item.id === latestUserCommentId && editingCommentId !== item.id && (
                              <span className="comment-actions">
                                <button
                                  className="text-btn comment-action"
                                  onClick={() => {
                                    setEditingCommentId(item.id);
                                    setEditingCommentBody(item.body);
                                  }}
                                  disabled={busy === 'comment-delete'}
                                  type="button"
                                >
                                  {t('Edit')}
                                </button>
                                <button
                                  className="text-btn danger-hover comment-action"
                                  onClick={() => void removeComment(item.id)}
                                  disabled={busy === 'comment-delete'}
                                  type="button"
                                >
                                  {busy === 'comment-delete' ? t('Deleting…') : t('Delete')}
                                </button>
                              </span>
                            )}
                          </header>
                          {editingCommentId === item.id ? (
                            <div className="comment-edit">
                              <textarea
                                className="textarea comment-edit-input"
                                rows={3}
                                value={editingCommentBody}
                                onChange={(event) => setEditingCommentBody(event.target.value)}
                                placeholder={t('Edit your comment…')}
                                autoFocus
                              />
                              <div className="comment-edit-actions">
                                <button
                                  className="btn ghost sm"
                                  onClick={() => {
                                    setEditingCommentId(null);
                                    setEditingCommentBody('');
                                  }}
                                  disabled={busy === 'comment-edit'}
                                  type="button"
                                >
                                  {t('Cancel')}
                                </button>
                                <button
                                  className="btn primary sm"
                                  onClick={() => void saveCommentEdit(item.id)}
                                  disabled={
                                    busy === 'comment-edit' ||
                                    (!editingCommentBody.trim() && item.attachments.length === 0)
                                  }
                                  type="button"
                                >
                                  {busy === 'comment-edit' ? t('Saving…') : t('Save')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            item.body.trim() && <Markdown text={item.body} className="comment-body" />
                          )}
                          {item.attachments.length > 0 && (
                            <div className="comment-attachments">
                              {item.attachments.map((attachment) => {
                                const url = attachmentUrl(attachment.id);
                                return (
                                  <button
                                    key={attachment.id}
                                    className="comment-image-btn"
                                    onClick={() => setPreviewImage({ url, name: attachment.name })}
                                    title={t('View {name}', { name: attachment.name })}
                                    type="button"
                                  >
                                    <img src={url} alt={attachment.name} loading="lazy" />
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          {run && (
                            <div className="comment-run">
                              <span className={`run-status-badge ${runTone(run)}`}>
                                {isActiveRunStatus(run.status) && <Loader2 size={12} className="spin" />}
                                {t(RUN_STATUS_META[run.status].label)}
                              </span>
                              <span
                                className="comment-run-meta"
                                title={`${run.started_at ? t('Started {time}', { time: formatDateTime(run.started_at) }) : ''}${run.finished_at ? ` · ${t('Ended {time}', { time: formatDateTime(run.finished_at) })}` : ''}`}
                              >
                                #{runNumber} · {formatDateTime(run.created_at)} ·{' '}
                                {formatDuration(run.started_at, run.finished_at)}
                              </span>
                              <button
                                className="text-btn comment-log-toggle"
                                onClick={() => toggleRunLog(run.id)}
                                type="button"
                              >
                                <ChevronDown
                                  size={14}
                                  style={{
                                    transform: openLogRunId === run.id ? 'rotate(0deg)' : 'rotate(-90deg)',
                                    transition: 'transform .15s',
                                  }}
                                />
                                {t('Log')}{' '}
                                <span className="log-count">
                                  {selectedRunId === run.id ? runEvents.length : ''}
                                </span>
                              </button>
                            </div>
                          )}
                          {run && renderRunLog(run.id)}
                        </div>
                      </article>
                    );
                  })}
                  {issue.comments.length === 0 && (
                    <div className="muted-note comment-empty">{t('No comments yet. Start the conversation above.')}</div>
                  )}
                </div>
              </section>

            </div>
          </div>

          <aside className="drawer-props">
            <div className="props-title">{t('Properties')}</div>
            <section className="drawer-meta">
              <label className="meta-field">
                <span>{t('Status')}</span>
                <select
                  className={`select select-status status-${issue.status}`}
                  value={issue.status}
                  onChange={(event) =>
                    void act('status', () => onUpdate(issue.id, { status: event.target.value as IssueStatus }))
                  }
                  disabled={!canEditStatus}
                  title={
                    activeRun
                      ? t('The Agent is running; status updates automatically when it finishes')
                      : canEditStatus
                        ? t('Only transitions allowed from the current status are listed')
                        : t('Status is maintained automatically by Agent runs')
                  }
                >
                  {statusChoices.map((status) => (
                    <option key={status} value={status}>
                      {t(ISSUE_STATUS_META[status].label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>{t('Priority')}</span>
                <select
                  className={`select priority-${issue.priority}`}
                  value={issue.priority}
                  onChange={(event) => void act('priority', () => onUpdate(issue.id, { priority: event.target.value }))}
                >
                  {ISSUE_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {t(PRIORITY_META[priority].label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>{t('Project')}</span>
                <select
                  className="select"
                  value={issue.project_id}
                  onChange={(event) => void act('project', () => onUpdate(issue.id, { project_id: event.target.value }))}
                  disabled={Boolean(activeRun)}
                  title={activeRun ? t('Cannot switch projects while the Agent is running') : undefined}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.key} · {projectDisplayName(project, t)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>{t('Assignee')}</span>
                <select
                  className="select"
                  value={issue.assignee_agent_id ?? ''}
                  onChange={(event) =>
                    void act('assignee', () => onUpdate(issue.id, { assignee_agent_id: event.target.value || null }))
                  }
                  disabled={Boolean(activeRun)}
                  title={activeRun ? t('Cannot change the assignee while the Agent is running') : undefined}
                >
                  <option value="">{t('Unassigned')}</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} · {PROVIDER_LABEL[agent.provider] ?? agent.provider}
                    </option>
                  ))}
                </select>
              </label>
              <div className="meta-field meta-field-inline">
                <span>{t('Auto-run')}</span>
                <button
                  className={`switch ${issue.auto_run ? 'on' : ''}`}
                  role="switch"
                  aria-checked={issue.auto_run}
                  aria-label={t('Auto-run')}
                  onClick={() => void act('auto-run', () => onUpdate(issue.id, { auto_run: !issue.auto_run }))}
                  disabled={Boolean(activeRun)}
                  title={t('Automatically start the assigned Agent on creation, after feedback comments in review, after Reopen, or when moved to To Do')}
                  type="button"
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </section>

            <div className="props-divider" />

            <div className="props-runs">
              {issue.runs.length === 0 && <div className="muted-note">{t('No runs yet')}</div>}
              {issue.runs.map((run, index) => {
                const runNumber = issue.runs.length - index;
                const startedAt = run.started_at ?? run.created_at;
                const endedAt = run.finished_at;
                return (
                  <button
                    key={run.id}
                    className={`props-run ${selectedRunId === run.id ? 'active' : ''}`}
                    onClick={() => onSelectRun(run.id)}
                    title={t('Run #{number} · {status}', { number: runNumber, status: t(RUN_STATUS_META[run.status].label) })}
                    type="button"
                  >
                    <span className="props-run-id">#{runNumber}</span>
                    <span className="props-run-time">
                      {formatRunTime(startedAt)} → {endedAt ? formatRunEndTime(startedAt, endedAt) : '—'}
                    </span>
                    <span className={`props-run-status ${runTone(run)}`}>
                      {t(RUN_STATUS_META[run.status].label)}
                    </span>
                    <span className="props-run-duration">({formatDuration(run.started_at, run.finished_at)})</span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
        {changesOpen && (
          <section
            className={`changes-panel ${panelMaximized ? 'maximized' : ''}`}
            aria-label={t('Task files and changes')}
          >
            <header className="changes-panel-head">
              <div className="changes-panel-tabs" role="tablist" aria-label={t('Task file views')}>
                <button
                  className={`changes-tab ${panelTab === 'changes' ? 'active' : ''}`}
                  onClick={() => setPanelTab('changes')}
                  role="tab"
                  aria-selected={panelTab === 'changes'}
                  title={t('All files changed by this task, including committed changes')}
                  type="button"
                >
                  <FileDiff size={14} />
                  <span>{t('Changes')}</span>
                  {changes?.available && <span className="changes-count">{changes.files.length}</span>}
                </button>
                <button
                  className={`changes-tab ${panelTab === 'explorer' ? 'active' : ''}`}
                  onClick={() => setPanelTab('explorer')}
                  role="tab"
                  aria-selected={panelTab === 'explorer'}
                  title={t('Browse and preview files in the project workspace')}
                  type="button"
                >
                  <FolderOpen size={14} />
                  <span>{t('Explorer')}</span>
                </button>
                {panelTab === 'changes' && changes?.branch && <span className="mono-chip">{changes.branch}</span>}
              </div>
              <div className="changes-panel-actions">
                <button
                  className="icon-btn small"
                  onClick={() => setPanelMaximized((value) => !value)}
                  aria-label={panelMaximized ? t('Restore panel size') : t('Maximize panel')}
                  title={panelMaximized ? t('Restore panel size') : t('Maximize panel')}
                  type="button"
                >
                  {panelMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button
                  className="icon-btn small"
                  onClick={() => setChangesOpen(false)}
                  aria-label={t('Close changes panel')}
                  type="button"
                >
                  <X size={16} />
                </button>
              </div>
            </header>
            {panelTab === 'explorer' ? (
              <FileExplorer
                issueId={issue.id}
                changedFiles={changes?.available ? changes.files : []}
                onLoadDirectory={onLoadIssueFiles}
                onSearchFiles={onSearchIssueFiles}
                onLoadFile={onLoadIssueFile}
                fileRawUrl={issueFileRawUrl}
                onOpenPath={onOpenPath}
                onOpenTerminal={onOpenTerminal}
              />
            ) : (
            <div className="changes-panel-body">
              <aside className="changes-tree">
                {changesLoading && !changes ? (
                  <div className="muted-note">{t('Reading repository changes…')}</div>
                ) : changesError ? (
                  <div className="form-error">
                    <AlertTriangle size={14} /> {changesError}
                  </div>
                ) : !changes || !changes.available ? (
                  <div className="muted-note changes-empty">{changes?.message ?? t('Unable to read Git changes for this project.')}</div>
                ) : changes.files.length === 0 ? (
                  <div className="muted-note">{t('No files were changed by this task.')}</div>
                ) : (
                  fileTree && (
                    <FileTree
                      dir={fileTree}
                      depth={0}
                      selected={selectedFile}
                      collapsed={collapsedDirs}
                      onToggleDir={toggleDir}
                      onSelect={(path) => void selectFile(path)}
                    />
                  )
                )}
              </aside>
              <div className="changes-diff">
                {!selectedFile ? (
                  <div className="changes-diff-empty muted-note">{t('Select a file on the left to view its changes')}</div>
                ) : (
                  <>
                    <div className="changes-diff-head">
                      {selectedChange && (
                        <span className={`change-status status-${changeStatusKey(selectedChange)}`}>
                          {selectedChange.untracked ? '?' : selectedChange.status}
                        </span>
                      )}
                      <span className="changes-diff-path">{selectedFile}</span>
                    </div>
                    {fileDiffLoading ? (
                      <div className="changes-diff-empty muted-note">
                        <Loader2 size={14} className="spin" /> {t('Loading file changes…')}
                      </div>
                    ) : fileDiffError ? (
                      <div className="form-error changes-diff-empty">
                        <AlertTriangle size={14} /> {fileDiffError}
                      </div>
                    ) : !fileDiff || !fileDiff.available ? (
                      <div className="changes-diff-empty muted-note">{fileDiff?.message ?? t('Unable to read file changes.')}</div>
                    ) : fileDiff.binary || !fileDiff.diff ? (
                      <div className="changes-diff-empty muted-note">{fileDiff.message ?? t('No text diff to display.')}</div>
                    ) : (
                      <div className="diff-view changes-diff-view" role="region" aria-label={t('{file} diff', { file: selectedFile })}>
                        {fileDiff.diff.split('\n').map((line, index) => (
                          <div key={index} className={`diff-line ${diffLineClass(line)}`}>
                            {line || ' '}
                          </div>
                        ))}
                        {fileDiff.truncated && (
                          <div className="diff-truncated-note">{t('This file diff is long and has been truncated.')}</div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            )}
          </section>
        )}
      {previewImage && (
        <div
          className="image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={previewImage.name}
          onClick={() => setPreviewImage(null)}
        >
          <div className="image-lightbox-inner" onClick={(event) => event.stopPropagation()}>
            <div className="image-lightbox-head">
              <span>{previewImage.name}</span>
              <button
                className="icon-btn small"
                onClick={() => setPreviewImage(null)}
                aria-label={t('Close preview')}
                type="button"
              >
                <X size={16} />
              </button>
            </div>
            <img src={previewImage.url} alt={previewImage.name} />
          </div>
        </div>
      )}
    </div>
  );
}
