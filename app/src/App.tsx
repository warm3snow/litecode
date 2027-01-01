import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Loader2, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import { AgentModal } from './components/AgentModal';
import { AgentsView } from './components/AgentsView';
import { AssistantPage, type AssistantPane } from './components/AssistantPage';
import { AutomationModal } from './components/AutomationModal';
import { Board } from './components/Board';
import { BrandMark } from './components/BrandMark';
import { IssuePage } from './components/IssuePage';
import { IssueModal } from './components/IssueModal';
import { ConfirmModal } from './components/Modal';
import { OnboardingTour } from './components/OnboardingTour';
import { ProjectModal } from './components/ProjectModal';
import { ProjectsView } from './components/ProjectsView';
import { RuntimePage } from './components/RuntimePage';
import { Sidebar, type AgentFilter, type View } from './components/Sidebar';
import { SkillsPage } from './components/SkillsPage';
import { useI18n } from './lib/i18n';
import { DaemonClient, checkAppUpdate, downloadAndInstallUpdate, listenAppUpdateProgress, openExternalUrl, openLocalPath, runLoginInTerminal, waitForDaemon } from './lib/daemon';
import { projectDisplayName, type IssueCreateStatus } from './lib/format';
import type {
  Agent,
  AppUpdateState,
  AssistantConversationDetail,
  AssistantMessage,
  AssistantQueueMode,
  Attachment,
  Automation,
  AutomationScheduleType,
  Bootstrap,
  DaemonInfo,
  GitFileDiff,
  Issue,
  IssueDetail,
  IssueStatus,
  LocalSkill,
  Project,
  ProjectChanges,
  ProviderDetection,
  RunEvent,
  WSMessage,
  WorkspaceFilePreview,
  WorkspaceListing,
  WorkspaceSearchResult,
} from './lib/types';

type ModalState =
  | { kind: 'new-issue' }
  | { kind: 'new-project' }
  | { kind: 'edit-project'; project: Project }
  | { kind: 'new-agent' }
  | { kind: 'edit-agent'; agent: Agent }
  | { kind: 'new-automation' }
  | { kind: 'edit-automation'; automation: Automation }
  | { kind: 'confirm-delete-project'; project: Project }
  | { kind: 'confirm-delete-agent'; agent: Agent }
  | { kind: 'confirm-delete-issue'; issue: Issue }
  | { kind: 'confirm-delete-automation'; automation: Automation }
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

function mergeAssistantMessages(existing: AssistantMessage[], incoming: AssistantMessage[]): AssistantMessage[] {
  const map = new Map<string, AssistantMessage>();
  for (const message of existing) map.set(message.id, message);
  for (const message of incoming) map.set(message.id, message);
  return [...map.values()];
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function App() {
  const { t } = useI18n();
  const [daemonInfo, setDaemonInfo] = useState<DaemonInfo | null>(null);
  const [daemonError, setDaemonError] = useState('');
  const [bootSlow, setBootSlow] = useState(false);
  const [connected, setConnected] = useState(false);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [bootError, setBootError] = useState('');
  const [view, setView] = useState<View>('projects');
  const [agentFilter, setAgentFilter] = useState<AgentFilter>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [issueDetail, setIssueDetail] = useState<IssueDetail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runEvents, setRunEvents] = useState<RunEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [skillsPageOpen, setSkillsPageOpen] = useState(false);
  const [runtimePageOpen, setRuntimePageOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [updateState, setUpdateState] = useState<AppUpdateState>({ kind: 'idle' });
  const [assistantPane, setAssistantPane] = useState<AssistantPane>('chat');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedAutomationId, setSelectedAutomationId] = useState<string | null>(null);
  const [assistantConversation, setAssistantConversation] = useState<AssistantConversationDetail | null>(null);
  const [assistantLoading, setAssistantLoading] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  const clientRef = useRef<DaemonClient | null>(null);
  const openIssueIdRef = useRef<string | null>(null);
  const selectedRunIdRef = useRef<string | null>(null);
  const selectedConversationIdRef = useRef<string | null>(null);
  const lastActiveRunIdRef = useRef<string | null>(null);
  const tourCheckedRef = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const issueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastId = useRef(0);
  const wsHandlerRef = useRef<(message: WSMessage) => void>(() => {});
  const updateRunningRef = useRef(false);

  const pushToast = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenAppUpdateProgress((progress) => {
      if (disposed) return;
      if (progress.stage === 'downloading') {
        setUpdateState({
          kind: 'downloading',
          version: progress.version,
          percent: progress.percent,
          downloaded: progress.downloaded,
          total: progress.total,
        });
      } else if (progress.stage === 'installing') {
        setUpdateState({ kind: 'installing', version: progress.version });
      } else if (progress.stage === 'restarting') {
        setUpdateState({ kind: 'restarting', version: progress.version });
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  /* ---------------- bootstrap ---------------- */

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);

  const refreshBootstrap = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return null;
    try {
      const data = await client.bootstrap();
      setBootstrap(data);
      setBootError('');
      return data;
    } catch (err) {
      setBootError(errorText(err));
      return null;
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

  const loadRun = useCallback(async (runId: string) => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const detail = await client.getRun(runId);
      if (selectedRunIdRef.current !== runId) return;
      setIssueDetail((prev) => {
        if (!prev) return prev;
        return { ...prev, runs: prev.runs.map((run) => (run.id === detail.run.id ? detail.run : run)) };
      });
    } catch {
      /* run may have been deleted */
    }
  }, []);

  // Stream the selected run's events over SSE; existing events are replayed immediately and new deltas arrive unbuffered.
  useEffect(() => {
    const client = clientRef.current;
    if (!selectedRunId || !client) {
      setLoadingEvents(false);
      return;
    }
    const runId = selectedRunId;
    setLoadingEvents(true);
    const close = client.subscribeRunEvents(
      runId,
      (event) => {
        if (selectedRunIdRef.current !== runId) return;
        setLoadingEvents(false);
        setRunEvents((prev) => mergeEvents(prev.filter((item) => item.run_id === runId), [event]));
      },
      () => {
        if (selectedRunIdRef.current === runId) setLoadingEvents(false);
      },
    );
    return () => {
      close();
      setLoadingEvents(false);
    };
  }, [selectedRunId, daemonInfo]);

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
      const activeRunId = detail.active_run?.id ?? null;
      if (!activeRunId) {
        lastActiveRunIdRef.current = null;
      } else if (lastActiveRunIdRef.current !== activeRunId) {
        // A new run started; follow it so its output streams live.
        lastActiveRunIdRef.current = activeRunId;
        nextRun = activeRunId;
      }
      if (nextRun !== selectedRunIdRef.current) {
        selectedRunIdRef.current = nextRun;
        setSelectedRunId(nextRun);
        setRunEvents([]);
        if (nextRun) void loadRun(nextRun);
        else setLoadingEvents(false);
      } else if (nextRun) {
        void loadRun(nextRun);
      }
    },
    [loadRun],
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
          pushToast('error', errorText(err));
        }
      }
    },
    [applyDetail, pushToast],
  );

  const closeIssue = useCallback(() => {
    openIssueIdRef.current = null;
    setIssueDetail(null);
    selectedRunIdRef.current = null;
    lastActiveRunIdRef.current = null;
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
      void loadRun(runId);
    },
    [loadRun],
  );

  const loadAssistantConversation = useCallback(async (id: string) => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const detail = await client.getAssistantConversation(id);
      if (selectedConversationIdRef.current === id) setAssistantConversation(detail);
    } catch {
      /* conversation may have been deleted */
    }
  }, []);

  useEffect(() => {
    if (view !== 'assistant' || assistantPane !== 'chat' || !selectedConversationId) {
      setAssistantLoading(false);
      return;
    }
    const id = selectedConversationId;
    const client = clientRef.current;
    if (!client) return;
    let disposed = false;
    setAssistantLoading(true);
    setAssistantConversation((prev) => (prev?.id === id ? prev : null));
    void client
      .getAssistantConversation(id)
      .then((detail) => {
        if (disposed || selectedConversationIdRef.current !== id) return;
        setAssistantConversation(detail);
      })
      .catch((err) => {
        if (!disposed && selectedConversationIdRef.current === id) pushToast('error', errorText(err));
      })
      .finally(() => {
        if (!disposed && selectedConversationIdRef.current === id) setAssistantLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [view, assistantPane, selectedConversationId, daemonInfo, pushToast]);

  useEffect(() => {
    if (!selectedConversationId || !bootstrap) return;
    const match = bootstrap.assistant_conversations.find((item) => item.id === selectedConversationId);
    if (!match) return;
    setAssistantConversation((prev) =>
      prev && prev.id === match.id && prev.title !== match.title ? { ...prev, title: match.title } : prev,
    );
  }, [bootstrap, selectedConversationId]);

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
            void loadRun(message.runId);
          }
          break;
        }
        case 'assistant.message': {
          if (selectedConversationIdRef.current === message.conversationId) {
            setAssistantConversation((prev) => {
              if (!prev || prev.id !== message.conversationId) return prev;
              return { ...prev, messages: mergeAssistantMessages(prev.messages, [message.message]) };
            });
          }
          break;
        }
        case 'assistant.queue': {
          if (selectedConversationIdRef.current === message.conversationId) {
            setAssistantConversation((prev) => {
              if (!prev || prev.id !== message.conversationId) return prev;
              return { ...prev, queue: message.items };
            });
          }
          break;
        }
        case 'assistant.updated': {
          scheduleBootstrap();
          if (selectedConversationIdRef.current === message.conversationId) {
            void loadAssistantConversation(message.conversationId);
          }
          break;
        }
        case 'agent.updated':
        case 'project.updated':
        case 'providers.updated':
        case 'automation.updated':
        case 'assistant.settings.updated': {
          scheduleBootstrap();
          break;
        }
        default:
          break;
      }
    };
  }, [loadAssistantConversation, loadRun, scheduleBootstrap, scheduleIssueRefresh]);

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
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client;
  };

  const toastError = (err: unknown) => pushToast('error', errorText(err));

  const closeAssistantOverlays = () => {
    if (issueDetail) closeIssue();
    setSkillsPageOpen(false);
    setRuntimePageOpen(false);
  };

  const handleNewConversation = async () => {
    try {
      const conversation = await requireClient().createAssistantConversation();
      await refreshBootstrap();
      closeAssistantOverlays();
      setAssistantPane('chat');
      setSelectedConversationId(conversation.id);
      setSelectedAutomationId(null);
      setView('assistant');
    } catch (err) {
      toastError(err);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await requireClient().deleteAssistantConversation(id);
      const data = await refreshBootstrap();
      if (selectedConversationId === id) {
        setAssistantConversation(null);
        const remaining = data?.assistant_conversations ?? [];
        setSelectedConversationId(remaining[0]?.id ?? null);
      }
      pushToast('success', t('Conversation deleted'));
    } catch (err) {
      toastError(err);
    }
  };

  const handleSendAssistantMessage = async (content: string, mode?: AssistantQueueMode) => {
    const id = selectedConversationId;
    if (!id) return;
    const result = await requireClient().sendAssistantMessage(id, content, mode);
    if ('queued' in result) {
      if (!result.queued) return;
      setAssistantConversation((prev) => {
        if (!prev || prev.id !== id) return prev;
        return { ...prev, queue: result.queue };
      });
      return;
    }
    setAssistantConversation((prev) => {
      if (!prev || prev.id !== id) return prev;
      return {
        ...prev,
        messages: mergeAssistantMessages(prev.messages, [result.userMessage, result.assistantMessage]),
      };
    });
    await refreshBootstrap();
  };

  const handleCancelAssistant = async () => {
    const id = selectedConversationId;
    if (!id) return;
    try {
      await requireClient().cancelAssistant(id);
      await loadAssistantConversation(id);
    } catch (err) {
      toastError(err);
    }
  };

  const handleRewindAssistant = async (messageId: string) => {
    const id = selectedConversationId;
    if (!id) return;
    const detail = await requireClient().rewindAssistantConversation(id, messageId);
    if (selectedConversationIdRef.current === id) setAssistantConversation(detail);
    await refreshBootstrap();
  };

  const handleClearAssistant = async () => {
    const id = selectedConversationId;
    if (!id) return;
    const detail = await requireClient().clearAssistantConversation(id);
    if (selectedConversationIdRef.current === id) setAssistantConversation(detail);
    await refreshBootstrap();
  };

  const handleRemoveQueuedAssistant = async (itemId: string) => {
    const id = selectedConversationId;
    if (!id) return;
    try {
      const result = await requireClient().removeQueuedAssistantMessage(id, itemId);
      setAssistantConversation((prev) => {
        if (!prev || prev.id !== id) return prev;
        return { ...prev, queue: result.queue };
      });
    } catch (err) {
      toastError(err);
    }
  };

  const handleCreateAutomation = async (input: {
    name: string;
    prompt: string;
    schedule_type: AutomationScheduleType;
    schedule_value: string;
    project_id?: string;
    agent_id: string | null;
    enabled: boolean;
  }) => {
    const created = await requireClient().createAutomation(input);
    await refreshBootstrap();
    closeAssistantOverlays();
    setAssistantPane('automation');
    setSelectedAutomationId(created.id);
    setView('assistant');
    pushToast('success', t('Automation "{name}" created', { name: created.name }));
  };

  const handleUpdateAutomation = async (
    automation: Automation,
    input: {
      name: string;
      prompt: string;
      schedule_type: AutomationScheduleType;
      schedule_value: string;
      project_id?: string;
      agent_id: string | null;
      enabled: boolean;
    },
  ) => {
    await requireClient().updateAutomation(automation.id, input);
    await refreshBootstrap();
    pushToast('success', t('Automation updated'));
  };

  const handleToggleAutomation = async (automation: Automation) => {
    try {
      await requireClient().updateAutomation(automation.id, { enabled: !automation.enabled });
      await refreshBootstrap();
    } catch (err) {
      toastError(err);
    }
  };

  const handleRunAutomation = async (id: string) => {
    try {
      const issue = await requireClient().runAutomation(id);
      await refreshBootstrap();
      pushToast('success', t('Automation ran · {identifier} created', { identifier: issue.identifier }));
    } catch (err) {
      toastError(err);
    }
  };

  const handleSaveAssistantSettings = async (
    patch: Partial<{ soul: string; memory: string; agent_id: string | null; model: string }>,
  ) => {
    await requireClient().updateAssistantSettings(patch);
    await refreshBootstrap();
  };

  const handleFinishTour = useCallback(() => {
    try {
      localStorage.setItem('litecode.onboarding.v2', 'done');
    } catch {
      /* storage may be unavailable */
    }
    setTourOpen(false);
  }, []);

  const handleSetDefaultAgent = async (agent: Agent) => {
    try {
      await requireClient().updateAgent(agent.id, { is_default: true });
      await refreshBootstrap();
      pushToast('success', t('{name} is now the default Agent', { name: agent.name }));
    } catch (err) {
      toastError(err);
    }
  };

  const handleCheckUpdate = async () => {
    if (updateRunningRef.current) return;
    updateRunningRef.current = true;
    setUpdateState({ kind: 'checking' });
    try {
      const info = await checkAppUpdate();
      if (!info.hasUpdate) {
        setUpdateState({ kind: 'idle' });
        updateRunningRef.current = false;
        pushToast('success', t('Litecode is up to date (v{version})', { version: info.currentVersion }));
        return;
      }
      if (!info.downloadUrl) {
        throw new Error(t('No update package is available for this platform (v{version}).', { version: info.latestVersion }));
      }
      const version = info.latestVersion;
      const size = info.downloadSize ?? 0;
      setUpdateState({ kind: 'downloading', version, percent: 0, downloaded: 0, total: size });
      pushToast('info', t('Update v{version} found — downloading and installing automatically.', { version }));
      await downloadAndInstallUpdate({
        url: info.downloadUrl,
        size,
        version,
        sha256: info.downloadSha256,
      });
      setUpdateState({ kind: 'restarting', version });
    } catch (err) {
      setUpdateState({ kind: 'idle' });
      updateRunningRef.current = false;
      const rawError = errorText(err);
      const rateLimit = rawError.match(/RATE_LIMIT:(\d+)/);
      const message = rateLimit
        ? t('GitHub API rate limit exceeded; retry after {time}', {
            time: new Date(Number(rateLimit[1]) * 1000).toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            }),
          })
        : rawError;
      pushToast('error', t('Update failed: {error}', { error: message }));
    }
  };

  const handleCreateProject = async (input: {
    name: string;
    key: string;
    description: string;
    repo_path: string;
    git_enabled: boolean;
  }) => {
    const project = await requireClient().createProject({
      name: input.name,
      key: input.key || undefined,
      description: input.description,
      repo_path: input.repo_path,
      git_enabled: input.git_enabled,
    });
    await refreshBootstrap();
    setSelectedProjectId(project.id);
    setView('board');
    pushToast('success', t('Project "{name}" created', { name: projectDisplayName(project, t) }));
  };

  const handleUpdateProject = async (
    project: Project,
    input: { name: string; key: string; description: string; repo_path: string; git_enabled: boolean },
  ) => {
    await requireClient().updateProject(project.id, input);
    await refreshBootstrap();
    pushToast('success', t('Project updated'));
  };

  const handleCreateAgent = async (input: {
    name: string;
    provider: string;
    model: string;
    command: string;
    args: string[];
    description: string;
    auto_approve: boolean;
    is_default: boolean;
    skill_ids: string[];
  }) => {
    await requireClient().createAgent(input);
    await refreshBootstrap();
    pushToast('success', t('Agent "{name}" created', { name: input.name }));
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
      is_default: boolean;
      skill_ids: string[];
    },
  ) => {
    await requireClient().updateAgent(agent.id, input);
    await refreshBootstrap();
    pushToast('success', t('Agent updated'));
  };

  const handleInstallProvider = async (providerId: string) => {
    const provider = await requireClient().installProvider(providerId);
    await refreshBootstrap();
    pushToast(
      'success',
      t('{name} {action}', { name: provider.displayName, action: provider.installed ? t('updated') : t('installed') }) + (provider.version ? ` · v${provider.version}` : ''),
    );
  };

  const handleLoginProvider = async (provider: ProviderDetection) => {
    if (!provider.login_command) throw new Error(t('No official login command is configured for {name}', { name: provider.displayName }));
    await runLoginInTerminal(provider.login_command);
    pushToast('info', t('Opened Terminal for the official {name} sign-in', { name: provider.displayName }));
  };

  const handleRefreshProviderLogin = async (providerId: string) => {
    const provider = await requireClient().refreshProviderLogin(providerId);
    await refreshBootstrap();
    if (provider.logged_in) pushToast('success', t('{name} signed in', { name: provider.displayName }));
    else pushToast('info', t('{name} is not signed in yet', { name: provider.displayName }));
  };

  const handleRefreshProviders = async () => {
    const list = await requireClient().refreshProviders();
    await refreshBootstrap();
    const ready = list.filter((item) => item.installed && !item.manual && item.id !== 'custom').length;
    pushToast(
      'success',
      ready === 1 ? t('{count} Agent Runtime detected', { count: ready }) : t('{count} Agent Runtimes detected', { count: ready }),
    );
  };

  const handleCreateCustomRuntime = async (input: {
    name: string;
    command: string;
    args: string[];
    description: string;
  }) => {
    const runtime = await requireClient().createCustomRuntime(input);
    await refreshBootstrap();
    pushToast('success', t('Custom runtime "{name}" added', { name: runtime.name }));
  };

  const handleUpdateCustomRuntime = async (
    id: string,
    input: { name: string; command: string; args: string[]; description: string },
  ) => {
    const runtime = await requireClient().updateCustomRuntime(id, input);
    await refreshBootstrap();
    pushToast('success', t('Custom runtime "{name}" updated', { name: runtime.name }));
  };

  const handleDeleteCustomRuntime = async (id: string) => {
    await requireClient().deleteCustomRuntime(id);
    await refreshBootstrap();
    pushToast('success', t('Custom runtime deleted'));
  };

  const handleLoadLocalSkills = useCallback(async (): Promise<LocalSkill[]> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.listLocalSkills();
  }, []);

  const handleCreateSkill = async (input: { name: string; description: string; content: string }) => {
    const created = await requireClient().createSkill(input);
    await refreshBootstrap();
    pushToast('success', t('Skill "{name}" created', { name: created.name }));
  };

  const handleUpdateSkill = async (id: string, input: { name: string; description: string; content: string }) => {
    await requireClient().updateSkill(id, input);
    await refreshBootstrap();
    pushToast('success', t('Skill updated'));
  };

  const handleDeleteSkill = async (id: string) => {
    await requireClient().deleteSkill(id);
    await refreshBootstrap();
    pushToast('success', t('Skill deleted'));
  };

  const handleImportSkill = async (sourcePath: string) => {
    const imported = await requireClient().importSkill(sourcePath);
    await refreshBootstrap();
    pushToast('success', t('Imported Skill "{name}"', { name: imported.name }));
  };

  const handleCreateIssue = async (input: {
    project_id: string;
    title: string;
    description: string;
    status: IssueCreateStatus;
    priority: string;
    assignee_agent_id: string | null;
    auto_start: boolean;
    auto_run: boolean;
  }) => {
    const created = await requireClient().createIssue(input);
    await refreshBootstrap();
    setSelectedProjectId(created.project_id);
    setView('board');
    pushToast('success', t('{identifier} created', { identifier: created.identifier }));
    await openIssue(created.id);
  };

  const handleUpdateIssue = async (
    id: string,
    patch: Partial<{ title: string; description: string; status: IssueStatus; priority: string; project_id: string; assignee_agent_id: string | null; auto_run: boolean }>,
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

  const handleAddComment = async (id: string, body: string, attachmentIds: string[] = []) => {
    await requireClient().addComment(id, body, attachmentIds);
    await refreshIssue(id);
    await refreshBootstrap();
  };

  const handleEditComment = async (id: string, commentId: string, body: string) => {
    await requireClient().updateComment(id, commentId, body);
    await refreshIssue(id);
  };

  const handleDeleteComment = async (id: string, commentId: string) => {
    await requireClient().deleteComment(id, commentId);
    await refreshIssue(id);
  };

  const handleUploadAttachment = useCallback(async (file: File): Promise<Attachment> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.uploadAttachment(file);
  }, []);

  const attachmentUrl = useCallback((id: string): string => {
    return clientRef.current?.attachmentUrl(id) ?? '';
  }, []);

  const handleLoadChanges = useCallback(async (issueId: string): Promise<ProjectChanges> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.getIssueChanges(issueId);
  }, []);

  const handleLoadFileDiff = useCallback(async (issueId: string, path: string): Promise<GitFileDiff> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.getIssueFileDiff(issueId, path);
  }, []);

  const handleLoadIssueFiles = useCallback(async (issueId: string, path = ''): Promise<WorkspaceListing> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.getIssueFiles(issueId, path);
  }, []);

  const handleSearchIssueFiles = useCallback(async (issueId: string, query: string): Promise<WorkspaceSearchResult> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.searchIssueFiles(issueId, query);
  }, []);

  const handleLoadIssueFile = useCallback(async (issueId: string, path: string): Promise<WorkspaceFilePreview> => {
    const client = clientRef.current;
    if (!client) throw new Error(t('The local daemon is not ready yet. Please wait a moment.'));
    return client.getIssueFileContent(issueId, path);
  }, []);

  const issueFileRawUrl = useCallback((issueId: string, path: string): string => {
    return clientRef.current?.issueFileRawUrl(issueId, path) ?? '';
  }, []);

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

  const handleCancelTask = async (id: string) => {
    const updated = await requireClient().cancelTask(id);
    if (openIssueIdRef.current === id) await applyDetail(updated, false);
    await refreshBootstrap();
    pushToast('info', t('Task marked as canceled'));
  };

  const handleUncancelTask = async (id: string) => {
    const updated = await requireClient().uncancelTask(id);
    if (openIssueIdRef.current === id) await applyDetail(updated, false);
    await refreshBootstrap();
    pushToast('info', t('Cancel mark cleared'));
  };

  const handleAcceptIssue = async (id: string) => {
    const updated = await requireClient().acceptIssue(id);
    await applyDetail(updated, false);
    await refreshBootstrap();
    pushToast('success', t('Task accepted'));
  };

  const confirmDelete = async () => {
    if (!modal || !modal.kind.startsWith('confirm-delete-')) return;
    setConfirmBusy(true);
    try {
      const client = requireClient();
      if (modal.kind === 'confirm-delete-project') {
        await client.deleteProject(modal.project.id);
        if (selectedProjectId === modal.project.id) {
          setSelectedProjectId(null);
          if (view === 'board') setView('projects');
        }
        if (issueDetail?.project_id === modal.project.id) closeIssue();
        pushToast('success', t('Project "{name}" deleted', { name: projectDisplayName(modal.project, t) }));
      } else if (modal.kind === 'confirm-delete-agent') {
        await client.deleteAgent(modal.agent.id);
        pushToast('success', t('Agent "{name}" deleted', { name: modal.agent.name }));
        if (openIssueIdRef.current) await refreshIssue();
      } else if (modal.kind === 'confirm-delete-issue') {
        const identifier = modal.issue.identifier;
        await client.deleteIssue(modal.issue.id);
        if (openIssueIdRef.current === modal.issue.id) closeIssue();
        pushToast('success', t('{identifier} deleted', { identifier }));
      } else if (modal.kind === 'confirm-delete-automation') {
        await client.deleteAutomation(modal.automation.id);
        if (selectedAutomationId === modal.automation.id) setSelectedAutomationId(null);
        pushToast('success', t('Automation deleted'));
      }
      await refreshBootstrap();
      setModal(null);
    } catch (err) {
      toastError(err);
    } finally {
      setConfirmBusy(false);
    }
  };

  const openSkillsPage = () => {
    setModal(null);
    if (issueDetail) closeIssue();
    setView('agents');
    setRuntimePageOpen(false);
    setSkillsPageOpen(true);
  };

  const openRuntimePage = () => {
    if (issueDetail) closeIssue();
    setView('agents');
    setSkillsPageOpen(false);
    setRuntimePageOpen(true);
  };

  const projects = bootstrap?.projects ?? [];
  const agents = bootstrap?.agents ?? [];
  const issues = bootstrap?.issues ?? [];
  const providers = bootstrap?.providers ?? [];
  const skills = bootstrap?.skills ?? [];
  const customRuntimes = bootstrap?.custom_runtimes ?? [];
  const automations = bootstrap?.automations ?? [];
  const assistantConversations = bootstrap?.assistant_conversations ?? [];
  const assistantSettings = bootstrap?.assistant_settings ?? {
    soul: '',
    memory: '',
    agent_id: null,
    model: '',
    updated_at: 0,
  };
  const defaultAgent = agents.find((agent) => agent.is_default) ?? agents[0] ?? null;
  const effectiveAssistantAgent = assistantSettings.agent_id
    ? agents.find((agent) => agent.id === assistantSettings.agent_id) ?? defaultAgent
    : defaultAgent;
  const selectedAutomation = automations.find((automation) => automation.id === selectedAutomationId) ?? null;

  const ready = Boolean(daemonInfo && bootstrap);

  useEffect(() => {
    if (!ready || tourCheckedRef.current) return;
    tourCheckedRef.current = true;
    let done = false;
    try {
      done = localStorage.getItem('litecode.onboarding.v2') === 'done';
    } catch {
      done = false;
    }
    if (done) return;
    const timer = setTimeout(() => setTourOpen(true), 600);
    return () => clearTimeout(timer);
  }, [ready]);

  return (
    <div className="app-shell">
      <Sidebar
        view={view}
        onView={(next) => {
          if (issueDetail) closeIssue();
          setSkillsPageOpen(false);
          setRuntimePageOpen(false);
          if (
            next === 'assistant' &&
            assistantPane === 'chat' &&
            !selectedConversationId &&
            assistantConversations.length > 0
          ) {
            setSelectedConversationId(assistantConversations[0].id);
          }
          setView(next);
        }}
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={(id) => {
          if (issueDetail) closeIssue();
          setSkillsPageOpen(false);
          setRuntimePageOpen(false);
          setSelectedProjectId(id);
          if (view !== 'board') setView('board');
        }}
        agents={agents}
        providers={providers}
        skills={skills}
        agentFilter={agentFilter}
        onAgentFilter={(filter) => {
          setSkillsPageOpen(false);
          setRuntimePageOpen(false);
          setAgentFilter(filter);
        }}
        onNewAgent={() => setModal({ kind: 'new-agent' })}
        onNewProject={() => setModal({ kind: 'new-project' })}
        onManageSkills={openSkillsPage}
        onManageRuntimes={openRuntimePage}
        skillsPageOpen={skillsPageOpen}
        runtimePageOpen={runtimePageOpen}
        connected={connected}
        version={daemonInfo?.version ?? bootstrap?.version ?? ''}
        dataDir={daemonInfo?.dataDir ?? ''}
        updateState={updateState}
        onCheckUpdate={() => void handleCheckUpdate()}
        onOpenDataDir={() => {
          if (daemonInfo?.dataDir) void openLocalPath(daemonInfo.dataDir).catch((err) => toastError(err));
        }}
        onOpenUrl={(url) => void openExternalUrl(url).catch((err) => toastError(err))}
        assistantConversations={assistantConversations}
        selectedConversationId={selectedConversationId}
        assistantPane={assistantPane}
        onSelectConversation={(id) => {
          closeAssistantOverlays();
          setAssistantPane('chat');
          setSelectedConversationId(id);
          setSelectedAutomationId(null);
          setView('assistant');
        }}
        onNewConversation={() => void handleNewConversation()}
        automations={automations}
        selectedAutomationId={selectedAutomationId}
        onSelectAutomation={(id) => {
          closeAssistantOverlays();
          setAssistantPane('automation');
          setSelectedAutomationId(id);
          setView('assistant');
        }}
        onNewAutomation={() => setModal({ kind: 'new-automation' })}
        onOpenAssistantSettings={() => {
          closeAssistantOverlays();
          setAssistantPane('settings');
          setView('assistant');
        }}
        defaultAgent={defaultAgent}
      />

      <main className={`main ${issueDetail ? 'main-detail' : ''}`}>
        {issueDetail ? (
          <IssuePage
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
            onEditComment={handleEditComment}
            onDeleteComment={handleDeleteComment}
            onStartRun={handleStartRun}
            onCancelRun={handleCancelRun}
            onCancelTask={(id) => handleCancelTask(id)}
            onUncancelTask={(id) => handleUncancelTask(id)}
            onAccept={handleAcceptIssue}
            onUploadAttachment={handleUploadAttachment}
            attachmentUrl={attachmentUrl}
            onLoadChanges={handleLoadChanges}
            onLoadFileDiff={handleLoadFileDiff}
            onLoadIssueFiles={handleLoadIssueFiles}
            onSearchIssueFiles={handleSearchIssueFiles}
            onLoadIssueFile={handleLoadIssueFile}
            issueFileRawUrl={issueFileRawUrl}
            onOpenPath={(path) => void openLocalPath(path).catch((err) => toastError(err))}
            onOpenTerminal={(dir) => {
              const escaped = dir.replace(/'/g, `'\\''`);
              void runLoginInTerminal(`cd '${escaped}'`).catch((err) => toastError(err));
            }}
            onSelectRun={selectRun}
          />
        ) : runtimePageOpen ? (
          <RuntimePage
            providers={providers}
            customRuntimes={customRuntimes}
            onBack={() => setRuntimePageOpen(false)}
            onRefresh={handleRefreshProviders}
            onInstall={handleInstallProvider}
            onLogin={handleLoginProvider}
            onRefreshLogin={handleRefreshProviderLogin}
            onCreateCustomRuntime={handleCreateCustomRuntime}
            onUpdateCustomRuntime={handleUpdateCustomRuntime}
            onDeleteCustomRuntime={handleDeleteCustomRuntime}
          />
        ) : skillsPageOpen ? (
          <SkillsPage
            skills={skills}
            onBack={() => setSkillsPageOpen(false)}
            onCreate={handleCreateSkill}
            onUpdate={handleUpdateSkill}
            onDelete={handleDeleteSkill}
            onLoadLocal={handleLoadLocalSkills}
            onImport={handleImportSkill}
          />
        ) : !ready ? (
          <div className="boot-screen">
            <BrandMark size={64} />
            {daemonError ? (
              <>
                <div className="eyebrow">{t('DAEMON ERROR')}</div>
                <h1>{t('The local daemon failed to start')}</h1>
                <p className="boot-error">{daemonError}</p>
                <button className="btn primary" onClick={() => window.location.reload()} type="button">
                  <RefreshCw size={15} /> {t('Reload')}
                </button>
              </>
            ) : bootError ? (
              <>
                <div className="eyebrow">{t('CONNECTION ERROR')}</div>
                <h1>{t('Could not load your workspace')}</h1>
                <p className="boot-error">{bootError}</p>
                <button className="btn primary" onClick={() => void refreshBootstrap()} type="button">
                  <RefreshCw size={15} /> {t('Retry')}
                </button>
              </>
            ) : (
              <>
                <div className="eyebrow">{t('STARTING LOCAL DAEMON')}</div>
                <h1>{t('Waking up your workspace')}</h1>
                <p className="boot-sub">
                  <Loader2 size={15} className="spin" /> {t('Connecting to the local daemon and SQLite database…')}
                </p>
                {bootSlow && (
                  <p className="boot-hint">
                    {t('First launch or a slow machine may take a few seconds. If it stays here, check the terminal output or reopen the app.')}
                  </p>
                )}
              </>
            )}
          </div>
        ) : view === 'assistant' ? (
          <AssistantPage
            pane={assistantPane}
            conversation={assistantConversation}
            loadingConversation={assistantLoading}
            onNewConversation={() => void handleNewConversation()}
            onDeleteConversation={(id) => void handleDeleteConversation(id)}
            onSendMessage={handleSendAssistantMessage}
            onCancel={() => void handleCancelAssistant()}
            onRewind={handleRewindAssistant}
            onClearConversation={handleClearAssistant}
            onRemoveQueued={(itemId) => void handleRemoveQueuedAssistant(itemId)}
            automation={selectedAutomation}
            issues={issues}
            projects={projects}
            agents={agents}
            defaultAgent={defaultAgent}
            effectiveAgent={effectiveAssistantAgent}
            onEditAutomation={(automation) => setModal({ kind: 'edit-automation', automation })}
            onDeleteAutomation={(id) => {
              const automation = automations.find((item) => item.id === id);
              if (automation) setModal({ kind: 'confirm-delete-automation', automation });
            }}
            onRunAutomation={(id) => void handleRunAutomation(id)}
            onToggleAutomation={(automation) => void handleToggleAutomation(automation)}
            onOpenIssue={(id) => void openIssue(id)}
            onNewAutomation={() => setModal({ kind: 'new-automation' })}
            onBackToChat={() => setAssistantPane('chat')}
            settings={assistantSettings}
            onSaveSettings={handleSaveAssistantSettings}
          />
        ) : view === 'board' && projects.length === 0 ? (
          <div className="onboarding">
            <div className="eyebrow">{t('WELCOME TO LITECODE')}</div>
            <h1>
              {t('Put the idea on the table.')}
              <br />
              {t('Let the Agent handle the rest.')}
            </h1>
            <p className="onboarding-sub">
              {t('A personal, local Agent workbench for projects, tasks, and Agents — no login, no cloud, no clutter. Create a project first, then create an Agent using your signed-in Agent Runtime.')}
            </p>
            <div className="onboarding-actions">
              <button className="btn primary big" onClick={() => setModal({ kind: 'new-project' })} type="button">
                <Plus size={17} /> {t('Create your first project')}
              </button>
            </div>
            <div className="onboarding-steps">
              <div className="onboarding-step">
                <span className="step-num">01</span>
                <div>
                  <strong>{t('Create a project')}</strong>
                  <span>{t('Choose a workspace folder, or let Litecode create one automatically.')}</span>
                </div>
              </div>
              <div className="onboarding-step">
                <span className="step-num">02</span>
                <div>
                  <strong>{t('Write a task')}</strong>
                  <span>{t('Describe the context and acceptance criteria like you would to a teammate.')}</span>
                </div>
              </div>
              <div className="onboarding-step">
                <span className="step-num">03</span>
                <div>
                  <strong>{t('Hand it to an Agent')}</strong>
                  <span>{t('Watch live logs, then accept the delivered result or send it back for changes.')}</span>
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
            onBackToProjects={() => setView('projects')}
            onOpenIssue={(id) => void openIssue(id)}
            onNewIssue={() => setModal({ kind: 'new-issue' })}
            onMoveIssue={(id, status) => void handleMoveIssue(id, status)}
            onStartRun={(id) => void handleStartRun(id).catch((err) => toastError(err))}
            onCancelRun={(id) => void handleCancelRun(id).catch((err) => toastError(err))}
            onCancelTask={(id) => void handleCancelTask(id).catch((err) => toastError(err))}
            onUncancelTask={(id) => void handleUncancelTask(id).catch((err) => toastError(err))}
            onDelete={(issue) => setModal({ kind: 'confirm-delete-issue', issue })}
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
            filter={agentFilter}
            onFilterChange={setAgentFilter}
            onNew={() => setModal({ kind: 'new-agent' })}
            onEdit={(agent) => setModal({ kind: 'edit-agent', agent })}
            onDelete={(agent) => setModal({ kind: 'confirm-delete-agent', agent })}
            onSetDefault={(agent) => void handleSetDefaultAgent(agent)}
            onOpenIssue={(id) => void openIssue(id)}
          />
        )}
      </main>

      {modal?.kind === 'new-issue' && (
        <IssueModal
          projects={projects}
          agents={agents}
          defaultProjectId={selectedProjectId}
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
        <AgentModal
          providers={providers}
          skills={skills}
          onClose={() => setModal(null)}
          onSubmit={handleCreateAgent}
          onManageSkills={openSkillsPage}
        />
      )}
      {modal?.kind === 'edit-agent' && (
        <AgentModal
          agent={modal.agent}
          providers={providers}
          skills={skills}
          onClose={() => setModal(null)}
          onSubmit={(input) => handleUpdateAgent(modal.agent, input)}
          onManageSkills={openSkillsPage}
        />
      )}
      {modal?.kind === 'confirm-delete-project' && (
        <ConfirmModal
          title={t('Delete Project')}
          message={t('Delete project "{name}"? All of its tasks, comments, and run history will be permanently removed.', { name: projectDisplayName(modal.project, t) })}
          confirmLabel={t('Delete Project')}
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {modal?.kind === 'confirm-delete-agent' && (
        <ConfirmModal
          title={t('Delete Agent')}
          message={t('Delete Agent "{name}"? Tasks assigned to it will become unassigned; run history will be kept.', { name: modal.agent.name })}
          confirmLabel={t('Delete Agent')}
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {modal?.kind === 'confirm-delete-issue' && (
        <ConfirmModal
          title={t('Delete Task')}
          message={t('Delete {identifier} "{title}"? Comments and run history will also be removed.', { identifier: modal.issue.identifier, title: modal.issue.title })}
          confirmLabel={t('Delete Task')}
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
      {modal?.kind === 'new-automation' && (
        <AutomationModal
          projects={projects}
          agents={agents}
          defaultAgent={defaultAgent}
          onClose={() => setModal(null)}
          onSubmit={handleCreateAutomation}
        />
      )}
      {modal?.kind === 'edit-automation' && (
        <AutomationModal
          automation={modal.automation}
          projects={projects}
          agents={agents}
          defaultAgent={defaultAgent}
          onClose={() => setModal(null)}
          onSubmit={(input) => handleUpdateAutomation(modal.automation, input)}
        />
      )}
      {modal?.kind === 'confirm-delete-automation' && (
        <ConfirmModal
          title={t('Delete automation')}
          message={t('Delete automation "{name}"? Tasks it already created will be kept.', { name: modal.automation.name })}
          confirmLabel={t('Delete automation')}
          busy={confirmBusy}
          onCancel={() => setModal(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}

      {tourOpen && <OnboardingTour onFinish={handleFinishTour} />}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            {toast.kind === 'error' ? <AlertTriangle size={15} /> : toast.kind === 'success' ? <Sparkles size={15} /> : <ArrowRight size={15} />}
            <span>{toast.text}</span>
            <button
              className="toast-close"
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== toast.id))}
              aria-label={t('Dismiss notification')}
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
