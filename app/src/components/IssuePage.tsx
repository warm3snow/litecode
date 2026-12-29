import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  FileDiff,
  Folder,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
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
  onStartRun: (id: string) => Promise<void>;
  onCancelRun: (id: string) => Promise<void>;
  onCancelTask: (id: string) => Promise<void>;
  onUncancelTask: (id: string) => Promise<void>;
  onAccept: (id: string) => Promise<void>;
  onReject: (id: string, comment?: string, attachmentIds?: string[]) => Promise<void>;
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
  onStartRun,
  onCancelRun,
  onCancelTask,
  onUncancelTask,
  onAccept,
  onReject,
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
  const [error, setError] = useState('');
  const [outputOpen, setOutputOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const diffRequestRef = useRef(0);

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
    setOutputOpen(false);
    setLogOpen(false);
  }, [issue.id]);

  useEffect(() => {
    setOutputOpen(false);
    setLogOpen(false);
  }, [selectedRunId]);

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
    if (el && logOpen) el.scrollTop = el.scrollHeight;
  }, [runEvents, selectedRunId, logOpen]);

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
  const selectedRun = issue.runs.find((run) => run.id === selectedRunId) ?? null;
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
      setError('Title cannot be empty');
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

  const feedbackDisabled = busy === 'reject' || busy === 'accept' || busy === 'reopen' || busy === 'run' || uploading;

  const started = selectedRun?.started_at ? formatDateTime(selectedRun.started_at) : null;
  const ended = selectedRun?.finished_at ? formatDateTime(selectedRun.finished_at) : null;

  return (
    <div className="issue-page" role="region" aria-label={`${issue.identifier} ${issue.title}`}>
        <header className="drawer-topbar">
          <div className="drawer-breadcrumb">
            <button className="text-btn issue-back-btn" onClick={onClose} type="button">
              <ChevronLeft size={15} /> Back
            </button>
            <span className="crumb-sep">/</span>
            <span className="crumb-project">{issue.project.key}</span>
            <span className="crumb-sep">/</span>
            <span className="issue-id">{issue.identifier}</span>
            <span className="drawer-created">Created {timeAgo(issue.created_at)}</span>
          </div>
          <div className="drawer-topbar-actions">
            {!editing && (
              <button
                className="icon-btn small"
                onClick={() => setEditing(true)}
                title="Edit title and description"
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
                title="Clear cancel mark"
                type="button"
              >
                <RotateCcw size={15} />
              </button>
            ) : (
              <button
                className="icon-btn small"
                onClick={() => void act('cancel-mark', () => onCancelTask(issue.id))}
                disabled={busy === 'cancel-mark'}
                title="Cancel task (keeps its status)"
                type="button"
              >
                <Ban size={15} />
              </button>
            )}
            <button className="icon-btn small danger-hover" onClick={() => onDelete(issue)} title="Delete task" type="button">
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
                    placeholder="Add details (Markdown supported)"
                  />
                  <div className="drawer-edit-actions">
                    <button className="btn ghost" onClick={() => setEditing(false)} type="button" disabled={busy === 'edit'}>
                      Cancel
                    </button>
                    <button className="btn primary" onClick={() => void saveEdit()} type="button" disabled={busy === 'edit'}>
                      <Check size={15} /> {busy === 'edit' ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <h1 className="drawer-title">{issue.title}</h1>
              )}

              {issue.canceled_at && (
                <div className="canceled-banner">
                  <Ban size={14} />
                  <span>Marked as canceled. Its status is unchanged — you can still edit, run, or clear this mark.</span>
                  <button
                    className="text-btn"
                    onClick={() => void act('cancel-mark', () => onUncancelTask(issue.id))}
                    disabled={busy === 'cancel-mark'}
                    type="button"
                  >
                    Clear mark
                  </button>
                </div>
              )}

              <section
                className={`run-action-bar ${!activeRun && issue.status === 'in_review' ? 'acceptance-bar' : ''}`}
              >
                {activeRun ? (
                  <>
                    <div className="active-run-info">
                      <Loader2 size={16} className="spin" />
                      <div>
                        <div className="active-run-title">{issue.assignee?.name ?? 'Agent'} is running</div>
                        <div className="active-run-sub">
                          Started {formatClock(activeRun.started_at ?? activeRun.created_at)} · Elapsed{' '}
                          {formatDuration(activeRun.started_at, null)}
                        </div>
                      </div>
                    </div>
                    <button
                      className="btn danger"
                      onClick={() => void act('cancel', () => onCancelRun(issue.id))}
                      disabled={busy === 'cancel'}
                      type="button"
                    >
                      <Square size={13} /> {busy === 'cancel' ? 'Canceling…' : 'Stop Run'}
                    </button>
                  </>
                ) : issue.status === 'in_review' ? (
                  <>
                    <div className="run-action-hint acceptance-copy">
                      <div>
                        <strong>Waiting for review</strong>
                        <span className="dot-sep">·</span>
                        The Agent has delivered. Review the comments, run output, and deliverables in the project directory, then accept or send it back.
                      </div>
                      <div className="acceptance-sub">
                        Review the delivered result, not just code. Leave feedback below, then click Request Changes to send it to the Agent.
                      </div>
                    </div>
                    <div className="acceptance-actions">
                      <button className="btn ghost" onClick={() => openChangesPanel('explorer')} type="button">
                        <FolderOpen size={14} /> Explore Files
                      </button>
                      {issue.project.repo_path && (
                        <button className="btn ghost" onClick={() => openChangesPanel('changes')} type="button">
                          <FileDiff size={14} /> View Changes
                        </button>
                      )}
                      <button
                        className="btn ghost"
                        onClick={() =>
                          void act('reject', async () => {
                            await onReject(
                              issue.id,
                              comment.trim() || undefined,
                              pendingAttachments.map((item) => item.id),
                            );
                            setComment('');
                            setPendingAttachments([]);
                            setUploadError('');
                          })
                        }
                        disabled={feedbackDisabled}
                        title="Send this task back to To Do; any text and screenshots in the comment box are submitted as feedback"
                        type="button"
                      >
                        <RotateCcw size={14} /> {busy === 'reject' ? 'Working…' : 'Request Changes'}
                      </button>
                      <button
                        className="btn primary"
                        onClick={() => void act('accept', () => onAccept(issue.id))}
                        disabled={busy === 'accept' || busy === 'reject'}
                        type="button"
                      >
                        <Check size={15} /> {busy === 'accept' ? 'Working…' : 'Accept'}
                      </button>
                    </div>
                  </>
                ) : issue.status === 'done' ? (
                  <>
                    <div className="run-action-hint">
                      <strong>Done</strong>
                      <span className="dot-sep">·</span>
                      Accepted and completed. Reopening saves any text and screenshots in the comment box and passes them to the Agent on the next run.
                    </div>
                    <button
                      className="btn ghost"
                      onClick={() =>
                        void act('reopen', async () => {
                          await flushFeedback();
                          await onUpdate(issue.id, { status: 'todo' });
                        })
                      }
                      disabled={feedbackDisabled}
                      type="button"
                    >
                      <RotateCcw size={14} /> {busy === 'reopen' ? 'Working…' : 'Reopen'}
                    </button>
                  </>
                ) : issue.status === 'in_progress' ? (
                  <div className="run-action-hint">
                    <strong>In Progress</strong>
                    <span className="dot-sep">·</span>
                    Waiting for the Agent run status to sync.
                  </div>
                ) : (
                  <>
                    <div className="run-action-hint">
                      {hasAgent ? (
                        <>
                          Assigned to <strong>{issue.assignee?.name}</strong>
                          <span className="dot-sep">·</span>
                          {issue.auto_run
                            ? 'Auto-run is on; if the previous run failed, click Start Agent to retry'
                            : 'Click the button on the right to start the Agent; any unsent comments and screenshots are submitted with the run'}
                        </>
                      ) : (
                        'Select an Agent under Assignee on the right before starting a run.'
                      )}
                    </div>
                    <button
                      className="btn primary"
                      onClick={() =>
                        void act('run', async () => {
                          await flushFeedback();
                          await onStartRun(issue.id);
                        })
                      }
                      disabled={!hasAgent || busy === 'run' || uploading}
                      type="button"
                    >
                      <Play size={14} /> {busy === 'run' ? 'Starting…' : 'Start Agent'}
                    </button>
                  </>
                )}
              </section>

              {!editing && (
                <section className="drawer-section drawer-desc-section">
                  <div className="section-label">Description</div>
                  {issue.description.trim() ? (
                    <Markdown text={issue.description} className="drawer-desc" />
                  ) : (
                    <div className="muted-note">No description yet. Click the pencil icon in the top right to add context and acceptance criteria.</div>
                  )}
                </section>
              )}

              <section className="drawer-section changes-section" id="issue-changes">
                <div className="section-label-row">
                  <span className="section-label">Changes</span>
                  <div className="changes-head-actions">
                    <button className="text-btn" onClick={() => openChangesPanel('explorer')} type="button">
                      <FolderOpen size={13} /> Explore Files
                    </button>                  </div>
                </div>

                {changesLoading && !changes ? (
                  <div className="muted-note">Reading repository changes…</div>
                ) : changesError ? (
                  <div className="form-error">
                    <AlertTriangle size={14} /> {changesError}
                  </div>
                ) : !changes || !changes.available ? (
                  <div className="muted-note changes-empty">{changes?.message ?? 'Unable to read Git changes for this project.'}</div>
                ) : changes.files.length === 0 ? (
                  <div className="muted-note">No files were changed by this task.</div>
                ) : (
                  <div className="changes-summary">
                    <div className="changes-summary-main">
                      <span className="changes-count">{changes.files.length} changed file{changes.files.length === 1 ? '' : 's'} vs HEAD</span>
                      {changes.branch && <span className="mono-chip">{changes.branch}</span>}
                    </div>
                    <button className="btn ghost" onClick={() => openChangesPanel('changes')} type="button">
                      <FileDiff size={14} /> View Changes
                    </button>
                  </div>
                )}
              </section>

              <section className="drawer-section">
                <div className="section-label-row">
                  <span className="section-label">Discussion</span>
                  <span className="count-badge">{issue.comments.length}</span>
                </div>
                <div className="comment-list">
                  {issue.comments.map((item) => (
                    <article key={item.id} className={`comment comment-${item.author_type}`}>
                      <div className={`comment-avatar comment-avatar-${item.author_type}`}>
                        {item.author_type === 'system' ? (
                          <Terminal size={13} />
                        ) : item.author_type === 'agent' ? (
                          initials(item.author_name)
                        ) : (
                          'Me'
                        )}
                      </div>
                      <div className="comment-main">
                        <header className="comment-head">
                          <span className="comment-author">{item.author_name}</span>
                          <span className="comment-role">
                            {item.author_type === 'agent' ? 'AGENT' : item.author_type === 'system' ? 'SYSTEM' : 'ME'}
                          </span>
                          <span className="comment-time" title={formatDateTime(item.created_at)}>
                            {timeAgo(item.created_at)}
                          </span>
                        </header>
                        {item.body.trim() && <Markdown text={item.body} className="comment-body" />}
                        {item.attachments.length > 0 && (
                          <div className="comment-attachments">
                            {item.attachments.map((attachment) => {
                              const url = attachmentUrl(attachment.id);
                              return (
                                <button
                                  key={attachment.id}
                                  className="comment-image-btn"
                                  onClick={() => setPreviewImage({ url, name: attachment.name })}
                                  title={`View ${attachment.name}`}
                                  type="button"
                                >
                                  <img src={url} alt={attachment.name} loading="lazy" />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                  {issue.comments.length === 0 && (
                    <div className="muted-note comment-empty">No comments yet. Add some context, or wait for the Agent to deliver a result.</div>
                  )}
                </div>

                {uploadError && (
                  <div className="form-error composer-error">
                    <AlertTriangle size={14} /> {uploadError}
                  </div>
                )}
                <div className="composer-wrap">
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
                              aria-label={`Remove ${attachment.name}`}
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
                      rows={3}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onPaste={handlePaste}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          void sendComment();
                        }
                      }}
                      placeholder="Write a comment… Enter to send, Shift + Enter for a new line. Paste images directly."
                    />
                    <div className="composer-bar">
                      <span className="composer-hint">
                        Paste screenshots directly; Request Changes, Reopen, and Start Agent include unsent comments
                        {busy === 'comment' ? ' (Sending…)' : ''}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              <section className="drawer-section runs-section">
                <div className="section-label-row">
                  <span className="section-label">Run History</span>
                  <span className="count-badge">{issue.runs.length}</span>
                </div>

                {issue.runs.length === 0 ? (
                  <div className="runs-empty">
                    <Bot size={20} strokeWidth={1.5} />
                    <div>
                      <strong>No runs yet</strong>
                      <span>Assign an Agent and click Start Agent — logs will stream here in real time.</span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="run-tabs">
                      {issue.runs.map((run, index) => (
                        <button
                          key={run.id}
                          className={`run-tab ${selectedRunId === run.id ? 'active' : ''} ${runTone(run)}`}
                          onClick={() => onSelectRun(run.id)}
                          type="button"
                        >
                          <span className="run-dot" />
                          <span className="run-tab-main">
                            <span className="run-tab-title">
                              #{issue.runs.length - index} · {RUN_STATUS_META[run.status].label}
                            </span>
                            <span className="run-tab-meta">
                              {formatDateTime(run.created_at)} · {formatDuration(run.started_at, run.finished_at)}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>

                    {selectedRun && (
                      <div className="run-panel">
                        <div className="run-panel-head">
                          <div className="run-panel-title">
                            <span className={`run-status-badge ${runTone(selectedRun)}`}>
                              {isActiveRunStatus(selectedRun.status) && <Loader2 size={12} className="spin" />}
                              {RUN_STATUS_META[selectedRun.status].label}
                            </span>
                            <span className="run-panel-meta">
                              <Clock size={12} /> {formatDuration(selectedRun.started_at, selectedRun.finished_at)}
                              {selectedRun.exit_code !== null && <> · exit {selectedRun.exit_code}</>}
                              {started && <> · Started {started}</>}
                              {ended && <> · Ended {ended}</>}
                            </span>
                          </div>
                          <div className="run-panel-actions">
                            {selectedRun.output && (
                              <button className="text-btn" onClick={() => setOutputOpen((value) => !value)} type="button">
                                <ChevronDown
                                  size={14}
                                  style={{
                                    transform: outputOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                                    transition: 'transform .15s',
                                  }}
                                />
                                Final Output
                              </button>
                            )}
                            <button className="text-btn" onClick={() => setLogOpen((value) => !value)} type="button">
                              <ChevronDown
                                size={14}
                                style={{
                                  transform: logOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                                  transition: 'transform .15s',
                                }}
                              />
                              Live Log <span className="log-count">{runEvents.length}</span>
                            </button>
                          </div>
                        </div>

                        {selectedRun.error && (
                          <div className="run-error">
                            <AlertTriangle size={14} /> {selectedRun.error}
                          </div>
                        )}

                        {selectedRun.output && outputOpen && (
                          <div className="run-output">
                            <Markdown text={selectedRun.output} />
                          </div>
                        )}

                        {logOpen && (
                          <div className="log-viewer" ref={logRef}>
                            {loadingEvents && runEvents.length === 0 && (
                              <div className="log-placeholder">
                                <Loader2 size={14} className="spin" /> Loading log…
                              </div>
                            )}
                            {!loadingEvents && runEvents.length === 0 && (
                              <div className="log-placeholder">No log events yet</div>
                            )}
                            {runEvents.map((event) => (
                              <div key={event.id ?? `${event.run_id}-${event.seq}`} className={`log-line log-${event.type}`}>
                                <span className="log-seq">{String(event.seq).padStart(2, '0')}</span>
                                <span className="log-time">{formatClock(event.created_at)}</span>
                                <span className="log-type">{EVENT_LABEL[event.type] ?? event.type.toUpperCase()}</span>
                                <span className="log-content">{event.content}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          </div>

          <aside className="drawer-props">
            <div className="props-title">Properties</div>
            <section className="drawer-meta">
              <label className="meta-field">
                <span>Status</span>
                <select
                  className={`select select-status status-${issue.status}`}
                  value={issue.status}
                  onChange={(event) =>
                    void act('status', () => onUpdate(issue.id, { status: event.target.value as IssueStatus }))
                  }
                  disabled={!canEditStatus}
                  title={
                    activeRun
                      ? 'The Agent is running; status updates automatically when it finishes'
                      : canEditStatus
                        ? 'Only transitions allowed from the current status are listed'
                        : 'Status is maintained automatically by Agent runs'
                  }
                >
                  {statusChoices.map((status) => (
                    <option key={status} value={status}>
                      {ISSUE_STATUS_META[status].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>Priority</span>
                <select
                  className={`select priority-${issue.priority}`}
                  value={issue.priority}
                  onChange={(event) => void act('priority', () => onUpdate(issue.id, { priority: event.target.value }))}
                >
                  {ISSUE_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {PRIORITY_META[priority].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>Project</span>
                <select
                  className="select"
                  value={issue.project_id}
                  onChange={(event) => void act('project', () => onUpdate(issue.id, { project_id: event.target.value }))}
                  disabled={Boolean(activeRun)}
                  title={activeRun ? 'Cannot switch projects while the Agent is running' : undefined}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.key} · {project.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>Assignee</span>
                <select
                  className="select"
                  value={issue.assignee_agent_id ?? ''}
                  onChange={(event) =>
                    void act('assignee', () => onUpdate(issue.id, { assignee_agent_id: event.target.value || null }))
                  }
                  disabled={Boolean(activeRun)}
                  title={activeRun ? 'Cannot change the assignee while the Agent is running' : undefined}
                >
                  <option value="">Unassigned</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} · {PROVIDER_LABEL[agent.provider] ?? agent.provider}
                    </option>
                  ))}
                </select>
              </label>
              <label className="meta-field">
                <span>Auto-run</span>
                <select
                  className="select"
                  value={issue.auto_run ? 'on' : 'off'}
                  onChange={(event) =>
                    void act('auto-run', () => onUpdate(issue.id, { auto_run: event.target.value === 'on' }))
                  }
                  disabled={Boolean(activeRun)}
                  title="Automatically start the assigned Agent on creation, after Request Changes, after Reopen, or when moved to To Do"
                >
                  <option value="off">Off</option>
                  <option value="on">On</option>
                </select>
              </label>
            </section>

            <div className="props-divider" />

            <div className="props-title">Details</div>
            <div className="props-list">
              <div className="props-kv">
                <span>Runs</span>
                <span>{issue.runs.length}</span>
              </div>
              <div className="props-kv">
                <span>Created</span>
                <span>{formatDateTime(issue.created_at)}</span>
              </div>
              <div className="props-kv">
                <span>Updated</span>
                <span>{timeAgo(issue.updated_at)}</span>
              </div>
            </div>
          </aside>
        </div>
        {changesOpen && (
          <section
            className={`changes-panel ${panelMaximized ? 'maximized' : ''}`}
            aria-label="Task files and changes"
          >
            <header className="changes-panel-head">
              <div className="changes-panel-tabs" role="tablist" aria-label="Task file views">
                <button
                  className={`changes-tab ${panelTab === 'changes' ? 'active' : ''}`}
                  onClick={() => setPanelTab('changes')}
                  role="tab"
                  aria-selected={panelTab === 'changes'}
                  title="All files changed by this task, including committed changes"
                  type="button"
                >
                  <FileDiff size={14} />
                  <span>Changes</span>
                  {changes?.available && <span className="changes-count">{changes.files.length}</span>}
                </button>
                <button
                  className={`changes-tab ${panelTab === 'explorer' ? 'active' : ''}`}
                  onClick={() => setPanelTab('explorer')}
                  role="tab"
                  aria-selected={panelTab === 'explorer'}
                  title="Browse and preview files in the project workspace"
                  type="button"
                >
                  <FolderOpen size={14} />
                  <span>Explorer</span>
                </button>
                {panelTab === 'changes' && changes?.branch && <span className="mono-chip">{changes.branch}</span>}
              </div>
              <div className="changes-panel-actions">
                <button
                  className="icon-btn small"
                  onClick={() => setPanelMaximized((value) => !value)}
                  aria-label={panelMaximized ? 'Restore panel size' : 'Maximize panel'}
                  title={panelMaximized ? 'Restore panel size' : 'Maximize panel'}
                  type="button"
                >
                  {panelMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button
                  className="icon-btn small"
                  onClick={() => setChangesOpen(false)}
                  aria-label="Close changes panel"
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
                  <div className="muted-note">Reading repository changes…</div>
                ) : changesError ? (
                  <div className="form-error">
                    <AlertTriangle size={14} /> {changesError}
                  </div>
                ) : !changes || !changes.available ? (
                  <div className="muted-note changes-empty">{changes?.message ?? 'Unable to read Git changes for this project.'}</div>
                ) : changes.files.length === 0 ? (
                  <div className="muted-note">No files were changed by this task.</div>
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
                  <div className="changes-diff-empty muted-note">Select a file on the left to view its changes</div>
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
                        <Loader2 size={14} className="spin" /> Loading file changes…
                      </div>
                    ) : fileDiffError ? (
                      <div className="form-error changes-diff-empty">
                        <AlertTriangle size={14} /> {fileDiffError}
                      </div>
                    ) : !fileDiff || !fileDiff.available ? (
                      <div className="changes-diff-empty muted-note">{fileDiff?.message ?? 'Unable to read file changes.'}</div>
                    ) : fileDiff.binary || !fileDiff.diff ? (
                      <div className="changes-diff-empty muted-note">{fileDiff.message ?? 'No text diff to display.'}</div>
                    ) : (
                      <div className="diff-view changes-diff-view" role="region" aria-label={`${selectedFile} diff`}>
                        {fileDiff.diff.split('\n').map((line, index) => (
                          <div key={index} className={`diff-line ${diffLineClass(line)}`}>
                            {line || ' '}
                          </div>
                        ))}
                        {fileDiff.truncated && (
                          <div className="diff-truncated-note">This file diff is long and has been truncated.</div>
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
                aria-label="Close preview"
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
