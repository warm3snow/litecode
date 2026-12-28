import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Loader2, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import { AgentModal } from './components/AgentModal';
import { AgentsView } from './components/AgentsView';
import { Board } from './components/Board';
import { BrandMark } from './components/BrandMark';
import { IssueDrawer } from './components/IssueDrawer';
import { IssueModal } from './components/IssueModal';
import { ConfirmModal } from './components/Modal';
import { ProjectModal } from './components/ProjectModal';
import { ProjectsView } from './components/ProjectsView';
import { Sidebar, type View } from './components/Sidebar';
import { DaemonClient, openLocalPath, waitForDaemon } from './lib/daemon';
import type {
  Agent,
  Bootstrap,
  DaemonInfo,
  IssueDetail,
  IssueStatus,
  Project,
  RunEvent,
  WSMessage,
} from './lib/types';

type ModalState =
  | { kind: 'new-issue'; status: IssueStatus }
  | { kind: 'new-project' }
  | { kind: 'edit-project'; project: Project }
  | { kind: 'new-agent' }
  | { kind: 'edit-agent'; agent: Agent }
  | { kind: 'confirm-delete-project'; project: Project }
  | { kind: 'confirm-delete-agent'; agent: Agent }
  | { kind: 'confirm-delete-issue'; issue: IssueDetail }
  | null;

interface Toast {
  id: number;
  kind: 'error' | 'success' | 'info';
  text: string;
}

function mergeEvents(existing: RunEvent[], incoming: RunEvent[]): RunEvent[] {
  const map = new Map<number, RunEvent>();
  for (const event of existing) map.set(event.seq, event);
  for (const event of incoming) map.set(event.seq, event);
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function App() {
  const [daemonInfo, setDaemonInfo] = useState<DaemonInfo | null>(null);
  const [daemonError, setDaemonError] = useState('');
  const [bootSlow, setBootSlow] = useState(false);
  const [connected, setConnected] = useState(false);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [bootError, setBootError] = useState('');
  const [view, setView] = useState<View>('board');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [openIssueId, setOpenIssueId] = useState<string | null>(null);
  const [issueDetail, setIssueDetail] = useState<IssueDetail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runEvents, setRunEvents] = useState<RunEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const clientRef = useRef<DaemonClient | null>(null);
  const openIssueIdRef = useRef<string | null>(null);
  const selectedRunIdRef = useRef<string | null>(null);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const issueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastId = useRef(0);
  const wsHandlerRef = useRef<(message: WSMessage) => void>(() => {});

  const pushToast = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 4500);
  }, []);

  /* ---------------- bootstrap ---------------- */

  const refreshBootstrap = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const data = await client.bootstrap();
      setBootstrap(data);
      setBootError('');
    } catch (err) {
      setBootError(errorText(err));
    }
  }, []);

  const scheduleBootstrap = useCallback(() => {
    if (bootstrapTimer.current) return;
    bootstrapTimer.current = setTimeout(() => {
      bootstrapTimer.current = null;
      void refreshBootstrap();
    }, 90);
  }, [refreshBootstrap]);

  /* ---------------- daemon discovery ---------------- */

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    const slowTimer = setTimeout(() => setBootSlow(true), 9000);
    void waitForDaemon(
      (info) => {
        if (disposed) return;
        setDaemonError('');
        setDaemonInfo((prev) => {
          if (prev && prev.url === info.url && prev.token === info.token) return prev;
          return info;
        });
      },
      (message) => {
        if (!disposed) setDaemonError(message);
      },
    ).then((fn) => {
      if (disposed) fn();
      else cleanup = fn;
    });
    return () => {
      disposed = true;
      clearTimeout(slowTimer);
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!daemonInfo) return;
    const client = new DaemonClient(daemonInfo);
    clientRef.current = client;
    setBootError('');
    void refreshBootstrap();
    const disconnect = client.connect(
      (message) => wsHandlerRef.current(message),
      (status) => {
        setConnected(status);
        if (status) {
          void refreshBootstrap();
        }
      },
    );
    return () => {
      disconnect();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [daemonInfo, refreshBootstrap]);

  /* ---------------- issue detail & runs ---------------- */

  const loadRunEvents = useCallback(async (runId: string) => {
    const client = clientRef.current;
    if (!client) return;
    setLoadingEvents(true);
    try {
      const detail = await client.getRun(runId);
      if (selectedRunIdRef.current !== runId) return;
      setRunEvents((prev) => mergeEvents(prev.filter((event) => event.run_id === runId), detail.events));
      setIssueDetail((prev) => {
        if (!prev) return prev;
        return { ...prev, runs: prev.runs.map((run) => (run.id === detail.run.id ? detail.run : run)) };
      });
    } catch {
      /* run may have been deleted */
    } finally {
      if (selectedRunIdRef.current === runId) setLoadingEvents(false);
    }
  }, []);

  const applyDetail = useCallback(
    async (detail: IssueDetail, preferActive = false) => {
      setIssueDetail(detail);
      let nextRun = selectedRunIdRef.current;
      if (preferActive && detail.active_run) {
        nextRun = detail.active_run.id;
      } else if (nextRun && detail.runs.some((run) => run.id === nextRun)) {
        // keep the run the user is currently inspecting
      } else {
        nextRun = detail.active_run?.id ?? detail.runs[0]?.id ?? null;
      }
      if (nextRun !== selectedRunIdRef.current) {
        selectedRunIdRef.current = nextRun;
        setSelectedRunId(nextRun);
        setRunEvents([]);
        if (nextRun) void loadRunEvents(nextRun);
        else setLoadingEvents(false);
      } else if (nextRun) {
        void loadRunEvents(nextRun);
      }
    },
    [loadRunEvents],
  );

  const refreshIssue = useCallback(
    async (id?: string | null, preferActive = false) => {
      const targetId = id ?? openIssueIdRef.current;
      const client = clientRef.current;
      if (!targetId || !client) return;
      try {
        const detail = await client.getIssue(targetId);
        if (openIssueIdRef.current !== targetId) return;
        await applyDetail(detail, preferActive);
      } catch (err) {
        if (openIssueIdRef.current === targetId) {
          openIssueIdRef.current = null;
          setOpenIssueId(null);
          setIssueDetail(null);
          setSelectedRunId(null);
          selectedRunIdRef.current = null;
          setRunEvents([]);
          pushToast('error', errorText(err));
        }
      }
    },
    [applyDetail, pushToast],
  );

  const scheduleIssueRefresh = useCallback(() => {
    if (issueTimer.current) return;
    issueTimer.current = setTimeout(() => {
      issueTimer.current = null;
      void refreshIssue();
    }, 70);
  }, [refreshIssue]);

  const openIssue = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      if (!client) return;
      openIssueIdRef.current = id;
      setOpenIssueId(id);
      setIssueDetail(null);
      selectedRunIdRef.current = null;
      setSelectedRunId(null);
      setRunEvents([]);
      setLoadingEvents(false);
      try {
        const detail = await client.getIssue(id);
        if (openIssueIdRef.current !== id) return;
        await applyDetail(detail, true);
      } catch (err) {
        if (openIssueIdRef.current === id) {
          openIssueIdRef.current = null;
          setOpenIssueId(null);
          pushToast('error', errorText(err));
        }
      }
    },
    [applyDetail, pushToast],
  );

  const closeIssue = useCallback(() => {
    openIssueIdRef.current = null;
    setOpenIssueId(null);
    setIssueDetail(null);
    selectedRunIdRef.current = null;
    setSelectedRunId(null);
    setRunEvents([]);
    setLoadingEvents(false);
  }, []);

  const selectRun = useCallback(
    (runId: string) => {
      if (selectedRunIdRef.current === runId) return;
      selectedRunIdRef.current = runId;
      setSelectedRunId(runId);
      setRunEvents([]);
      void loadRunEvents(runId);
    },
    [loadRunEvents],
  );

  /* ---------------- websocket ---------------- */

  useEffect(() => {
    wsHandlerRef.current = (message: WSMessage) => {
      switch (message.type) {
        case 'issue.updated': {
          scheduleBootstrap();
          if (openIssueIdRef.current === message.issueId) scheduleIssueRefresh();
          break;
        }
        case 'run.updated': {
          scheduleBootstrap();
          if (openIssueIdRef.current === message.issueId) {
            scheduleIssueRefresh();
          }
          if (selectedRunIdRef.current === message.runId) {
            void loadRunEvents(message.runId);
          }
          break;
        }
        case 'run.event': {
          if (selectedRunIdRef.current === message.runId) {
            setRunEvents((prev) => mergeEvents(prev, [message.event]));
          }
          break;
        }
        case 'agent.updated':
        case 'project.updated': {
          scheduleBootstrap();
          break;
        }
        default:
          break;
      }
    };
  }, [loadRunEvents, scheduleBootstrap, scheduleIssueRefresh]);

  useEffect(
    () => () => {
      if (bootstrapTimer.current) clearTimeout(bootstrapTimer.current);
      if (issueTimer.current) clearTimeout(issueTimer.current);
    },
    [],
  );

  /* ---------------- actions ---------------- */

  const requireClient = (): DaemonClient => {
    const client = clientRef.current;
    if (!client) throw new Error('本地 daemon 尚未就绪，请稍等片刻');
    return client;
  };

  const toastError = (err: unknown) => pushToast('error', errorText(err));

  const handleCreateProject = async (input: { name: string; key: string; description: string; repo_path: string }) => {
    const project = await requireClient().createProject({
      name: input.name,
      key: input.key || undefined,
      description: input.description,
      repo_path: input.repo_path,
    });
    await refreshBootstrap();
    setSelectedProjectId(project.id);
    setView('board');
    pushToast('success', `项目「${project.name}」已创建`);
  };

  const handleUpdateProject = async (
    project: Project,
    input: { name: string; key: string; description: string; repo_path: string },
  ) => {
    await requireClient().updateProject(project.id, input);
    await refreshBootstrap();
    pushToast('success', '项目已更新');
  };

  const handleCreateAgent = async (input: {
    name: string;
    provider: string;
    model: string;
    command: string;
    args: string[];
    description: string;
    auto_approve: boolean;
  }) => {
    await requireClient().createAgent(input);
    await refreshBootstrap();
    pushToast('success', `Agent「${input.name}」已创建`);
  };

  const handleUpdateAgent = async (
    agent: Agent,
    input: {
      name: string;
      provider: string;
      model: string;
      command: string;
      args: string[];
      description: string;
      auto_approve: boolean;
    },
  ) => {
    await requireClient().updateAgent(agent.id, input);
    await refreshBootstrap();
    pushToast('success', 'Agent 已更新');
  };

  const handleCreateIssue = async (input: {
    project_id: string;
    title: string;
    description: string;
    status: IssueStatus;
    priority: string;
    assignee_agent_id: string | null;
    auto_start: boolean;
  }) => {
    const created = await requireClient().createIssue(input);
    await refreshBootstrap();
    setSelectedProjectId(created.project_id);
    setView('board');
    pushToast('success', `${created.identifier} 已创建`);
    await openIssue(created.id);
  };

  const handleUpdateIssue = async (
    id: string,
    patch: Partial<{ title: string; description: string; status: IssueStatus; priority: string; project_id: string; assignee_agent_id: string | null }>,
  ) => {
    const updated = await requireClient().updateIssue(id, patch);
    const preferActive = Boolean(updated.active_run) && (patch.assignee_agent_id !== undefined || patch.status !== undefined);
    await applyDetail(updated, preferActive);
    await refreshBootstrap();
  };

  const handleMoveIssue = async (id: string, status: IssueStatus) => {
    try {
      const updated = await requireClient().updateIssue(id, { status });
      if (openIssueIdRef.current === id) await applyDetail(updated, false);
      await refreshBootstrap();
    } catch (err) {
      toastError(err);
    }
  };

  const handleAddComment = async (id: string, body: string) => {
    await requireClient().addComment(id, body);
    await refreshIssue(id);
    await refreshBootstrap();
  };

  const handleStartRun = async (id: string) => {
    const run = await requireClient().startRun(id);
    selectedRunIdRef.current = run.id;
    setSelectedRunId(run.id);
    setRunEvents([]);
    await refreshIssue(id, true);
    await refreshBootstrap();
  };

  const handleCancelRun = async (id: string) => {
    await requireClient().cancelRun(id);
    await refreshIssue(id);
    await refreshBootstrap();
  };

  const confirmDelete = async () => {
    if (!modal || !modal.kind.startsWith('confirm-delete-')) return;
    setConfirmBusy(true);
    try {
      const client = requireClient();
      if (modal.kind === 'confirm-delete-project') {
        await client.deleteProject(modal.project.id);
        if (selectedProjectId === modal.project.id) setSelectedProjectId(null);
        if (issueDetail?.project_id === modal.project.id) closeIssue();
        pushToast('success', `项目「${modal.project.name}」已删除`);
      } else if (modal.kind === 'confirm-delete-agent') {
        await client.deleteAgent(modal.agent.id);
        pushToast('success', `Agent「${modal.agent.name}」已删除`);
        if (openIssueIdRef.current) await refreshIssue();
      } else if (modal.kind === 'confirm-delete-issue') {
        const identifier = modal.issue.identifier;
        await client.deleteIssue(modal.issue.id);
        if (openIssueIdRef.current === modal.issue.id) closeIssue();
        pushToast('success', `${identifier} 已删除`);
      }
      await refreshBootstrap();
      setModal(null);
    } catch (err) {
      toastError(err);
    } finally {
      setConfirmBusy(false);
    }
  };

  const seedDemo = async () => {
    setSeeding(true);
    try {
      const client = requireClient();
      const project = await client.createProject({
        name: 'Litecode Demo',
        description: '用来体验 Issue → Agent → 验收流程的示例项目',
      });
      const agent = await client.createAgent({
        name: 'Demo Builder',
        provider: 'demo',
        description: '本地模拟 Agent，不调用真实模型，演示完整工作流。',
      });
      await client.createIssue({
        project_id: project.id,
        title: '搭建项目基础结构',
        description: '初始化仓库、目录结构和基础配置。',
        status: 'done',
        priority: 'high',
        assignee_agent_id: agent.id,
        auto_start: false,
      });
      await client.createIssue({
        project_id: project.id,
        title: '给 README 补充快速开始章节',
        description: '写清楚安装、启动和第一个 Agent 的使用步骤。\n\n验收标准：\n- 包含环境要求\n- 有可执行的命令示例',
        status: 'todo',
        priority: 'medium',
        assignee_agent_id: agent.id,
        auto_start: true,
      });
      await client.createIssue({
        project_id: project.id,
        title: '整理下周的迭代计划',
        description: '列出候选需求，排一下优先级。',
        status: 'backlog',
        priority: 'low',
      });
      await refreshBootstrap();
      setSelectedProjectId(project.id);
      setView('board');
      pushToast('success', '演示工作区已就绪，Demo Agent 正在处理第一个任务');
    } catch (err) {
      toastError(err);
    } finally {
      setSeeding(false);
    }
  };

  const projects = bootstrap?.projects ?? [];
  const agents = bootstrap?.agents ?? [];
  const issues = bootstrap?.issues ?? [];
  const providers = bootstrap?.providers ?? [];

  const selectedProject = selectedProjectId ? projects.find((project) => project.id === selectedProjectId) ?? null : null;
  const ready = Boolean(daemonInfo && bootstrap);

  return (
    <div className="app-shell">
      <div className="bg-grain" aria-hidden="true" />
      <Sidebar
        view={view}
        onView={setView}
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={setSelectedProjectId}
        connected={connected}
        version={daemonInfo?.version ?? bootstrap?.version ?? ''}
        dataDir={daemonInfo?.dataDir ?? ''}
        onOpenDataDir={() => {
          if (daemonInfo?.dataDir) void openLocalPath(daemonInfo.dataDir).catch((err) => toastError(err));
        }}
        onNewProject={() => setModal({ kind: 'new-project' })}
      />

      <main className="main">
        {!ready ? (
          <div className="boot-screen">
            <BrandMark size={64} />
            {daemonError ? (
              <>
                <div className="eyebrow">DAEMON ERROR</div>
                <h1>本地 daemon 没有启动</h1>
                <p className="boot-error">{daemonError}</p>
                <button className="btn primary" onClick={() => window.location.reload()} type="button">
                  <RefreshCw size={15} /> 重新加载
                </button>
              </>
            ) : (
              <>
                <div className="eyebrow">STARTING LOCAL DAEMON</div>
                <h1>正在唤醒你的工作台</h1>
                <p className="boot-sub">
                  <Loader2 size={15} className="spin" /> 连接本地 daemon 与 SQLite 数据库…
                </p>
                {bootSlow && (
                  <p className="boot-hint">
                    首次启动或系统较慢时可能需要几秒。如果一直停在这里，请查看终端输出，或重新打开应用。
                  </p>
                )}
              </>
            )}
          </div>
        ) : view === 'board' && projects.length === 0 ? (
          <div className="onboarding">
            <div className="eyebrow">WELCOME TO LITECODE</div>
            <h1>
              把想法放上桌面，
              <br />
              剩下的交给 Agent。
            </h1>
            <p className="onboarding-sub">
              一个只属于你的本地 code 办公台：项目、Issue、Agent，没有登录、没有云端、没有多余功能。
              先建一个项目，或者用演示工作区快速体验完整流程。
            </p>
            <div className="onboarding-actions">
              <button className="btn primary big" onClick={() => setModal({ kind: 'new-project' })} type="button">
                <Plus size={17} /> 新建第一个项目
              </button>
              <button className="btn ghost big" onClick={() => void seedDemo()} disabled={seeding} type="button">
                {seeding ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                {seeding ? '正在创建演示工作区…' : '一键载入演示工作区'}
              </button>
            </div>
            <div className="onboarding-steps">
              <div className="onboarding-step">
                <span className="step-num">01</span>
                <div>
                  <strong>建项目</strong>
                  <span>绑定本地代码目录，或让 Litecode 使用内部工作区。</span>
                </div>
              </div>
              <div className="onboarding-step">
                <span className="step-num">02</span>
                <div>
                  <strong>写 Issue</strong>
                  <span>描述背景与验收标准，像给同事派活一样。</span>
                </div>
              </div>
              <div className="onboarding-step">
                <span className="step-num">03</span>
                <div>
                  <strong>交给 Agent</strong>
                  <span>实时看日志，完成后结果自动回到评论与待验收。</span>
                </div>
              </div>
            </div>
            {bootError && (
              <div className="form-error onboarding-error">
                <AlertTriangle size={14} /> {bootError}
              </div>
            )}
          </div>
        ) : view === 'board' ? (
          <Board
            projects={projects}
            issues={issues}
            selectedProjectId={selectedProjectId}
            onOpenIssue={(id) => void openIssue(id)}
            onNewIssue={(status) => setModal({ kind: 'new-issue', status: status ?? 'todo' })}
            onMoveIssue={(id, status) => void handleMoveIssue(id, status)}
            onOpenPath={(path) => void openLocalPath(path).catch((err) => toastError(err))}
          />
        ) : view === 'projects' ? (
          <ProjectsView
            projects={projects}
            onNew={() => setModal({ kind: 'new-project' })}
            onEdit={(project) => setModal({ kind: 'edit-project', project })}
            onDelete={(project) => setModal({ kind: 'confirm-delete-project', project })}
            onOpenBoard={(project) => {
              setSelectedProjectId(project.id);
              setView('board');
            }}
            onOpenPath={(path) => void openLocalPath(path).catch((err) => toastError(err))}
          />
        ) : (
          <AgentsView
            agents={agents}
            providers={providers}
            issues={issues}
            onNew={() => setModal({ kind: 'new-agent' })}
            onEdit={(agent) => setModal({ kind: 'edit-agent', agent })}
            onDelete={(agent) => setModal({ kind: 'confirm-delete-agent', agent })}
            onOpenIssue={(id) => void openIssue(id)}
          />
        )}
      </main>

      {issueDetail && (
        <IssueDrawer
          issue={issueDetail}
          projects={projects}
          agents={agents}
          selectedRunId={selectedRunId}
          runEvents={runEvents}
          loadingEvents={loadingEvents}
          onClose={closeIssue}
          onUpdate={handleUpdateIssue}
          onDelete={(issue) => setModal({ kind: 'confirm-delete-issue', issue })}
          onAddComment={handleAddComment}
          onStartRun={handleStartRun}
          onCancelRun={handleCancelRun}
          onSelectRun={selectRun}
        />
      )}

      {modal?.kind === 'new-issue' && (
        <IssueModal
          projects={projects}
          agents={agents}
          defaultProjectId={selectedProjectId}
          defaultStatus={modal.status}
          onClose={() => setModal(null)}
          onSubmit={handleCreateIssue}
        />
      )}
      {modal?.kind === 'new-project' && (
        <ProjectModal onClose={() => setModal(null)} onSubmit={handleCreateProject} />
      )}
      {modal?.kind === 'edit-project' && (
        <ProjectModal
          project={modal.project}
          onClose={() => setModal(null)}
          onSubmit={(input) => handleUpdateProject(modal.project, input)}
        />
      )}
      {modal?.kind === 'new-agent' && (
        <AgentModal providers={providers} onClose={() => setModal(null)} onSubmit={handleCreateAgent} />
      )}
      {modal?.kind === 'edit-agent' && (
        <AgentModal
          agent={modal.agent}
          providers={providers}
          onClose={() => setModal(null)}
          onSubmit={(input) => handleUpdateAgent(modal.agent, input)}
        />
      )}
      {modal?.kind === 'confirm-delete-project' && (
        <ConfirmModal
          title="删除项目"
          message={`确定删除项目「${modal.project.name}」吗？它下面的所有 Issue、评论和运行记录都会一起删除，且无法恢复。`}
          confirmLabel="删除项目"
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {modal?.kind === 'confirm-delete-agent' && (
        <ConfirmModal
          title="删除 Agent"
          message={`确定删除 Agent「${modal.agent.name}」吗？已经指派给它的 Issue 会变成未指派，历史运行记录会保留。`}
          confirmLabel="删除 Agent"
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {modal?.kind === 'confirm-delete-issue' && (
        <ConfirmModal
          title="删除 Issue"
          message={`确定删除 ${modal.issue.identifier}「${modal.issue.title}」吗？评论和运行记录会一并删除。`}
          confirmLabel="删除 Issue"
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            {toast.kind === 'error' ? <AlertTriangle size={15} /> : toast.kind === 'success' ? <Sparkles size={15} /> : <ArrowRight size={15} />}
            <span>{toast.text}</span>
            <button
              className="toast-close"
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== toast.id))}
              aria-label="关闭提示"
              type="button"
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
