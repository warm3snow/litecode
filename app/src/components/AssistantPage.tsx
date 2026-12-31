import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  Brain,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Loader2,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ASSISTANT_COMMANDS,
  matchAssistantCommands,
  parseAssistantCommand,
  type AssistantCommandName,
} from '../lib/assistant-commands';
import { useI18n } from '../lib/i18n';
import { formatDateTime, formatSchedule, ISSUE_STATUS_META } from '../lib/format';
import type {
  Agent,
  AssistantConversationDetail,
  AssistantMessage,
  AssistantQueueMode,
  AssistantSettings,
  Automation,
  Issue,
  Project,
} from '../lib/types';
import { Markdown } from './Markdown';

export type AssistantPane = 'chat' | 'automation' | 'settings';

interface AssistantPageProps {
  pane: AssistantPane;
  conversation: AssistantConversationDetail | null;
  loadingConversation: boolean;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onSendMessage: (content: string, mode?: AssistantQueueMode) => Promise<void>;
  onCancel: () => void;
  onRewind: (messageId: string) => Promise<void>;
  onClearConversation: () => Promise<void>;
  onRemoveQueued: (itemId: string) => void | Promise<void>;
  automation: Automation | null;
  issues: Issue[];
  projects: Project[];
  agents: Agent[];
  defaultAgent: Agent | null;
  effectiveAgent: Agent | null;
  onEditAutomation: (automation: Automation) => void;
  onDeleteAutomation: (id: string) => void;
  onRunAutomation: (id: string) => void;
  onToggleAutomation: (automation: Automation) => void;
  onOpenIssue: (id: string) => void;
  onNewAutomation: () => void;
  onBackToChat: () => void;
  settings: AssistantSettings;
  onSaveSettings: (patch: Partial<{ soul: string; memory: string; agent_id: string | null; model: string }>) => Promise<void>;
}

interface CommandNotice {
  id: number;
  kind: 'text' | 'error' | 'help';
  text?: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function ChatPane({
  conversation,
  loadingConversation,
  onNewConversation,
  onDeleteConversation,
  onSendMessage,
  onCancel,
  onRewind,
  onClearConversation,
  onRemoveQueued,
  agents,
  defaultAgent,
  effectiveAgent,
  settings,
  onSaveSettings,
}: Pick<
  AssistantPageProps,
  | 'conversation'
  | 'loadingConversation'
  | 'onNewConversation'
  | 'onDeleteConversation'
  | 'onSendMessage'
  | 'onCancel'
  | 'onRewind'
  | 'onClearConversation'
  | 'onRemoveQueued'
  | 'agents'
  | 'defaultAgent'
  | 'effectiveAgent'
  | 'settings'
  | 'onSaveSettings'
>) {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notices, setNotices] = useState<CommandNotice[]>([]);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [rewindArmedId, setRewindArmedId] = useState<string | null>(null);
  const [queueExpanded, setQueueExpanded] = useState(true);
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const rewindTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeId = useRef(0);
  const streaming = Boolean(conversation?.messages.some((message) => message.status === 'streaming'));
  const queue = conversation?.queue ?? [];
  const menuItems = useMemo(() => matchAssistantCommands(draft), [draft]);
  const menuOpen = menuItems.length > 0 && !menuDismissed;
  const activeMenuIndex = Math.min(menuIndex, Math.max(0, menuItems.length - 1));

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [conversation?.id, conversation?.messages, notices, queue.length]);

  useEffect(() => {
    setDraft('');
    setError('');
    setNotices([]);
    setMenuIndex(0);
    setMenuDismissed(false);
    setRewindArmedId(null);
    setQueueExpanded(true);
    setAgentPickerOpen(false);
  }, [conversation?.id]);

  useEffect(
    () => () => {
      if (rewindTimer.current) clearTimeout(rewindTimer.current);
    },
    [],
  );

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 120)}px`;
  }, [draft]);

  const pushNotice = (kind: CommandNotice['kind'], text?: string) => {
    const id = ++noticeId.current;
    setNotices((prev) => [...prev, { id, kind, text }]);
  };

  const rewindMessage = async (message: AssistantMessage): Promise<boolean> => {
    if (streaming) {
      pushNotice('error', t('Stop the running task before rewinding.'));
      return false;
    }
    try {
      await onRewind(message.id);
      setDraft(message.content);
      pushNotice('text', t('Rewound to before this message.'));
      return true;
    } catch (err) {
      pushNotice('error', errorMessage(err));
      return false;
    }
  };

  const handleRewindClick = (message: AssistantMessage) => {
    if (streaming) {
      pushNotice('error', t('Stop the running task before rewinding.'));
      return;
    }
    if (rewindArmedId !== message.id) {
      if (rewindTimer.current) clearTimeout(rewindTimer.current);
      setRewindArmedId(message.id);
      rewindTimer.current = setTimeout(() => setRewindArmedId(null), 3000);
      return;
    }
    if (rewindTimer.current) clearTimeout(rewindTimer.current);
    rewindTimer.current = null;
    setRewindArmedId(null);
    void rewindMessage(message);
  };

  const executeCommand = async (name: AssistantCommandName): Promise<void> => {
    switch (name) {
      case 'help': {
        pushNotice('help');
        return;
      }
      case 'agent': {
        setAgentPickerOpen(true);
        return;
      }
      case 'stop': {
        if (!streaming) {
          pushNotice('text', t('No task is running.'));
          return;
        }
        onCancel();
        pushNotice('text', t('Stopping current task…'));
        return;
      }
      case 'undo': {
        if (streaming) {
          pushNotice('error', t('Stop the running task before rewinding.'));
          return;
        }
        const lastUser = [...(conversation?.messages ?? [])].reverse().find((message) => message.role === 'user');
        if (!lastUser) {
          pushNotice('error', t('Nothing to undo.'));
          return;
        }
        await rewindMessage(lastUser);
        return;
      }
      case 'clear': {
        if (streaming) {
          pushNotice('error', t('Stop the running task before clearing.'));
          return;
        }
        try {
          await onClearConversation();
          setNotices([]);
          setDraft('');
          pushNotice('text', t('Conversation context cleared.'));
        } catch (err) {
          pushNotice('error', errorMessage(err));
        }
        return;
      }
    }
  };

  const selectAgent = async (agent: Agent | null) => {
    try {
      await onSaveSettings({ agent_id: agent ? agent.id : null });
      setAgentPickerOpen(false);
      if (agent) {
        pushNotice('text', t('Agent switched to {name}.', { name: agent.name }));
      } else if (defaultAgent) {
        pushNotice('text', t('Agent switched to {name}.', { name: defaultAgent.name }));
      } else {
        pushNotice('text', t('Agent reset to the default Agent.'));
      }
    } catch (err) {
      pushNotice('error', errorMessage(err));
    }
  };

  const applyCompletion = (name: string) => {
    const command = ASSISTANT_COMMANDS.find((item) => item.name === name);
    if (!command) return;
    setDraft(`/${command.name}${command.acceptsArg ? ' ' : ''}`);
    setMenuDismissed(true);
    setMenuIndex(0);
    inputRef.current?.focus();
  };

  const submit = async (queueMode?: AssistantQueueMode) => {
    const text = draft.trim();
    if (!text || sending) return;
    setError('');
    const command = parseAssistantCommand(text);
    if (command) {
      setDraft('');
      setMenuDismissed(true);
      setSending(true);
      try {
        await executeCommand(command.name);
      } catch (err) {
        pushNotice('error', errorMessage(err));
      } finally {
        setSending(false);
      }
      return;
    }
    setDraft('');
    setMenuDismissed(true);
    setSending(true);
    try {
      await onSendMessage(text, streaming ? queueMode ?? 'steer' : undefined);
    } catch (err) {
      setError(errorMessage(err));
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMenuIndex((activeMenuIndex + 1) % menuItems.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMenuIndex((activeMenuIndex - 1 + menuItems.length) % menuItems.length);
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        applyCompletion(menuItems[activeMenuIndex].name);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuDismissed(true);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        const item = menuItems[activeMenuIndex];
        if (item && draft.trim().toLowerCase() === `/${item.name}`) {
          event.preventDefault();
          setMenuDismissed(true);
          void submit();
        } else if (item) {
          event.preventDefault();
          applyCompletion(item.name);
        }
        return;
      }
    }
    if (event.key === 'Enter' && event.altKey && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit('queue');
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  if (!conversation) {
    return (
      <div className="view assistant-view">
        <div className="empty-panel assistant-empty">
          <div className="empty-glyph">
            <Sparkles size={34} strokeWidth={1.4} />
          </div>
          <h3>{t('Assistant')}</h3>
          <p>
            {t('Chat with your default Agent, save memories, and create scheduled automations in natural language.')}
          </p>
          <button className="btn primary" onClick={onNewConversation} type="button">
            <Plus size={16} /> {t('New conversation')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="assistant-chat">
      <header className="assistant-head">
        <div className="assistant-head-main">
          <div className="eyebrow">{t('ASSISTANT')}</div>
          <h1>{conversation.title}</h1>
          <div className="assistant-head-meta">
            <Bot size={13} />
            <span>
              {effectiveAgent
                ? t('Using {name}', { name: effectiveAgent.name })
                : t('No Agent configured')}
            </span>
          </div>
        </div>
        <div className="assistant-head-actions">
          <button className="btn ghost" onClick={onNewConversation} type="button">
            <Plus size={15} /> {t('New conversation')}
          </button>
          <button
            className="btn ghost danger-hover"
            onClick={() => onDeleteConversation(conversation.id)}
            title={t('Delete conversation')}
            type="button"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </header>

      <div className="assistant-messages" ref={scrollRef}>
        {loadingConversation && conversation.messages.length === 0 ? (
          <div className="assistant-loading">
            <Loader2 size={16} className="spin" /> {t('Loading conversation…')}
          </div>
        ) : conversation.messages.length === 0 ? (
          <div className="assistant-hint">
            <Sparkles size={18} />
            <div>
              <strong>{t('Say what you need')}</strong>
              <span>
                {t('Ask a question, tell it to remember something, or ask it to check your To Review tasks.')}
              </span>
            </div>
          </div>
        ) : (
          conversation.messages.map((message) => {
            if (message.role === 'system') {
              return (
                <div key={message.id} className="assistant-system">
                  <CheckCircle2 size={13} />
                  <div>{message.content}</div>
                </div>
              );
            }
            if (message.role === 'user') {
              return (
                <div key={message.id} className="assistant-msg user">
                  <div className="assistant-user-col">
                    <div className="assistant-bubble">{message.content}</div>
                    <button
                      className={`assistant-rewind-btn${rewindArmedId === message.id ? ' confirm' : ''}`}
                      onClick={() => handleRewindClick(message)}
                      title={t('Rewind to before this message')}
                      type="button"
                    >
                      <RotateCcw size={12} />
                      {rewindArmedId === message.id ? t('Confirm rewind?') : t('Rewind')}
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <div key={message.id} className={`assistant-msg assistant ${message.status === 'error' ? 'error' : ''}`}>
                <div className="assistant-avatar">
                  <Sparkles size={14} />
                </div>
                <div className="assistant-bubble">
                  {message.content ? (
                    <Markdown text={message.content} />
                  ) : message.status === 'streaming' ? (
                    <span className="assistant-thinking">
                      <Loader2 size={13} className="spin" /> {t('Thinking…')}
                    </span>
                  ) : null}
                  {message.status === 'streaming' && message.content && (
                    <span className="assistant-cursor" aria-hidden="true" />
                  )}
                </div>
              </div>
            );
          })
        )}
        {notices.map((notice) => {
          if (notice.kind === 'help') {
            return (
              <div key={notice.id} className="assistant-command-card">
                <div className="assistant-command-card-label">{t('Slash commands')}</div>
                <div className="assistant-command-rows">
                  {ASSISTANT_COMMANDS.map((command) => (
                    <div key={command.name} className="assistant-command-row">
                      <code>{command.usage}</code>
                      <span>{t(command.descKey)}</span>
                    </div>
                  ))}
                </div>
                <div className="assistant-command-card-label">{t('Keyboard shortcuts')}</div>
                <div className="assistant-command-rows">
                  <div className="assistant-command-row">
                    <code>⏎</code>
                    <span>{t('Send / steer')}</span>
                  </div>
                  <div className="assistant-command-row">
                    <code>⌥⏎</code>
                    <span>{t('Queue a follow-up while running')}</span>
                  </div>
                  <div className="assistant-command-row">
                    <code>⇧⏎</code>
                    <span>{t('New line')}</span>
                  </div>
                  <div className="assistant-command-row">
                    <code>/</code>
                    <span>{t('Show slash commands')}</span>
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div key={notice.id} className={`assistant-system${notice.kind === 'error' ? ' error' : ''}`}>
              {notice.kind === 'error' ? <AlertTriangle size={13} /> : <MessageSquare size={13} />}
              <div>{notice.text}</div>
            </div>
          );
        })}
        {agentPickerOpen && (
          <div className="assistant-command-card assistant-agent-picker">
            <div className="assistant-command-card-label">
              {t('Choose an Agent')} · {t('Current Agent: {name}', { name: effectiveAgent?.name ?? t('No Agent configured') })}
            </div>
            <div className="assistant-picker-list">
              <button
                className={`assistant-picker-item${settings.agent_id === null ? ' on' : ''}`}
                onClick={() => void selectAgent(null)}
                type="button"
              >
                <span className="assistant-picker-main">
                  <span className="assistant-picker-name">{t('Default Agent (auto)')}</span>
                  {defaultAgent && <span className="assistant-picker-meta">{defaultAgent.name}</span>}
                </span>
                {settings.agent_id === null && <Check size={14} />}
              </button>
              {agents.map((agent) => (
                <button
                  key={agent.id}
                  className={`assistant-picker-item${settings.agent_id === agent.id ? ' on' : ''}`}
                  onClick={() => void selectAgent(agent)}
                  type="button"
                >
                  <span className="assistant-picker-main">
                    <span className="assistant-picker-name">{agent.name}</span>
                    <span className="assistant-picker-meta">
                      {agent.provider}
                      {agent.model ? ` · ${agent.model}` : ''}
                      {agent.is_default ? ` · ${t('Default')}` : ''}
                    </span>
                  </span>
                  {settings.agent_id === agent.id && <Check size={14} />}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="assistant-composer-wrap">
        <div className="assistant-composer-inner">
          {queue.length > 0 && (
            <div className="assistant-queue">
              <button
                className="assistant-queue-head"
                onClick={() => setQueueExpanded((value) => !value)}
                title={t(queueExpanded ? 'Hide queued messages' : 'Show queued messages')}
                type="button"
              >
                <span>{queueExpanded ? t('Queued messages') : t('{count} queued', { count: queue.length })}</span>
                <ChevronDown size={14} className={queueExpanded ? 'up' : ''} />
              </button>
              {queueExpanded && (
                <ul className="assistant-queue-list">
                  {queue.map((item) => (
                    <li key={item.id} className={`assistant-queue-item ${item.mode}`} title={item.text}>
                      <span className="assistant-queue-icon">
                        {item.mode === 'steer' ? <Zap size={13} /> : <Send size={13} />}
                      </span>
                      <span className="assistant-queue-text">{item.text}</span>
                      <span className="assistant-queue-mode">{item.mode === 'steer' ? t('Steer') : t('Queue')}</span>
                      <button
                        className="assistant-queue-remove"
                        onClick={() => void onRemoveQueued(item.id)}
                        title={t('Remove queued message')}
                        type="button"
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {error && (
            <div className="form-error assistant-composer-error">
              <AlertTriangle size={13} /> {error}
            </div>
          )}
          <div className="assistant-composer">
            {menuOpen && (
              <div className="assistant-command-menu" role="listbox">
                {menuItems.map((command, index) => (
                  <button
                    key={command.name}
                    className={`assistant-command-menu-item${index === activeMenuIndex ? ' on' : ''}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyCompletion(command.name)}
                    role="option"
                    aria-selected={index === activeMenuIndex}
                    type="button"
                  >
                    <code>{command.usage}</code>
                    <span>{t(command.descKey)}</span>
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={inputRef}
              className="assistant-input"
              rows={1}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setMenuIndex(0);
                setMenuDismissed(false);
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                streaming
                  ? t('Steer the task (⏎) or queue a follow-up (⌥⏎)…')
                  : t('Message the Assistant… (Enter to send, Shift+Enter for a new line)')
              }
            />
            {streaming ? (
              <button
                className="assistant-send stop"
                onClick={onCancel}
                type="button"
                title={t('Stop')}
                aria-label={t('Stop')}
              >
                <Square size={13} />
              </button>
            ) : (
              <button
                className="assistant-send"
                onClick={() => void submit()}
                disabled={!draft.trim() || sending}
                type="button"
                title={t('Send')}
                aria-label={t('Send')}
              >
                <Send size={15} />
              </button>
            )}
          </div>
          <div className="assistant-composer-note">
            <span>
              <kbd>⏎</kbd> {t('Send / steer')} · <kbd>⌥⏎</kbd> {t('Queue')} · <kbd>⇧⏎</kbd> {t('New line')} · /help
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function AutomationPane({
  automation,
  issues,
  defaultAgent,
  onEditAutomation,
  onDeleteAutomation,
  onRunAutomation,
  onToggleAutomation,
  onOpenIssue,
  onNewAutomation,
}: Pick<
  AssistantPageProps,
  | 'automation'
  | 'issues'
  | 'defaultAgent'
  | 'onEditAutomation'
  | 'onDeleteAutomation'
  | 'onRunAutomation'
  | 'onToggleAutomation'
  | 'onOpenIssue'
  | 'onNewAutomation'
>) {
  const { t } = useI18n();
  if (!automation) {
    return (
      <div className="view assistant-view">
        <div className="empty-panel assistant-empty">
          <div className="empty-glyph">
            <CalendarClock size={34} strokeWidth={1.4} />
          </div>
          <h3>{t('No automation selected')}</h3>
          <p>{t('Create a scheduled task or pick one from the Automations list in the sidebar.')}</p>
          <button className="btn primary" onClick={onNewAutomation} type="button">
            <Plus size={16} /> {t('New automation')}
          </button>
        </div>
      </div>
    );
  }
  const relatedIssues = issues.filter((issue) => issue.automation_id === automation.id);
  return (
    <div className="view assistant-view automation-detail">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">{t('AUTOMATION')}</div>
          <h1>{automation.name}</h1>
          <p className="page-sub">
            {automation.enabled ? t('Enabled') : t('Paused')} · {formatSchedule(automation.schedule_type, automation.schedule_value, t)}
          </p>
        </div>
        <div className="page-head-side automation-actions">
          <button className="btn ghost" onClick={() => onToggleAutomation(automation)} type="button">
            {automation.enabled ? <Pause size={15} /> : <Play size={15} />}
            {automation.enabled ? t('Pause') : t('Resume')}
          </button>
          <button className="btn ghost" onClick={() => onRunAutomation(automation.id)} type="button">
            <Play size={15} /> {t('Run now')}
          </button>
          <button className="btn ghost" onClick={() => onEditAutomation(automation)} type="button">
            <Pencil size={15} /> {t('Edit')}
          </button>
          <button className="btn ghost danger-hover" onClick={() => onDeleteAutomation(automation.id)} type="button">
            <Trash2 size={15} /> {t('Delete')}
          </button>
        </div>
      </header>

      <div className="automation-meta-grid">
        <div className="automation-meta-card">
          <span className="field-label">{t('Schedule')}</span>
          <strong>{formatSchedule(automation.schedule_type, automation.schedule_value, t)}</strong>
          <small>
            {automation.next_run_at
              ? t('Next run: {time}', { time: formatDateTime(automation.next_run_at) })
              : t('No upcoming run')}
          </small>
        </div>
        <div className="automation-meta-card">
          <span className="field-label">{t('Last run')}</span>
          <strong>{automation.last_run_at ? formatDateTime(automation.last_run_at) : t('Never')}</strong>
          <small>{t('Each run creates a task and starts the Agent')}</small>
        </div>
        <div className="automation-meta-card">
          <span className="field-label">{t('Project')}</span>
          <strong>{automation.project?.name ?? t('Inbox')}</strong>
          <small>{t('Tasks are created here')}</small>
        </div>
        <div className="automation-meta-card">
          <span className="field-label">{t('Agent')}</span>
          <strong>{automation.agent?.name ?? defaultAgent?.name ?? t('Default Agent (auto)')}</strong>
          <small>{automation.agent ? t('Pinned to this Agent') : t('Uses the default Agent')}</small>
        </div>
      </div>

      <section className="automation-section">
        <div className="section-label">{t('Task prompt')}</div>
        <div className="automation-prompt">
          <Markdown text={automation.prompt} />
        </div>
      </section>

      <section className="automation-section">
        <div className="section-label">{t('Generated tasks')}</div>
        {relatedIssues.length === 0 ? (
          <div className="side-empty">{t('No tasks generated yet. Run it now or wait for the next schedule.')}</div>
        ) : (
          <div className="automation-issues">
            {relatedIssues.map((issue) => (
              <button key={issue.id} className="automation-issue" onClick={() => onOpenIssue(issue.id)} type="button">
                <span className="automation-issue-id mono">{issue.identifier}</span>
                <span className="automation-issue-title">{issue.title}</span>
                <span className={`automation-issue-status status-${issue.status}`}>
                  {t(ISSUE_STATUS_META[issue.status].label)}
                </span>
                <span className="automation-issue-time">{formatDateTime(issue.created_at)}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function SettingsPane({
  settings,
  agents,
  defaultAgent,
  effectiveAgent,
  onSaveSettings,
  onBack,
}: Pick<AssistantPageProps, 'settings' | 'agents' | 'defaultAgent' | 'effectiveAgent' | 'onSaveSettings'> & {
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [soul, setSoul] = useState(settings.soul);
  const [memory, setMemory] = useState(settings.memory);
  const [agentId, setAgentId] = useState(settings.agent_id ?? '');
  const [model, setModel] = useState(settings.model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setSoul(settings.soul);
    setMemory(settings.memory);
    setAgentId(settings.agent_id ?? '');
    setModel(settings.model);
    setSaved(false);
  }, [settings]);

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await onSaveSettings({
        soul,
        memory,
        agent_id: agentId || null,
        model,
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="view assistant-view assistant-settings">
      <header className="page-head">
        <div className="page-head-copy">
          <button className="back-link" onClick={onBack} type="button">
            <ChevronLeft size={15} /> {t('Back to chat')}
          </button>
          <div className="eyebrow">{t('ASSISTANT SETTINGS')}</div>
          <h1>{t('Assistant settings')}</h1>
          <p className="page-sub">
            {t('Configure the Assistant persona, persistent memory, and which Agent and model it uses.')}
          </p>
        </div>
        <div className="page-head-side">
          <button className="btn primary" onClick={() => void save()} disabled={saving} type="button">
            {saving ? <Loader2 size={15} className="spin" /> : <Settings2 size={15} />}
            {saving ? t('Saving…') : t('Save Changes')}
          </button>
        </div>
      </header>

      {error && (
        <div className="form-error assistant-settings-error">
          <AlertTriangle size={14} /> {error}
        </div>
      )}
      {saved && !error && (
        <div className="form-hint assistant-settings-saved">
          <CheckCircle2 size={14} /> {t('Assistant settings saved')}
        </div>
      )}

      <div className="assistant-settings-grid">
        <label className="field">
          <span className="field-label">
            <Brain size={13} /> {t('Soul')}
          </span>
          <textarea
            className="textarea"
            rows={7}
            value={soul}
            onChange={(event) => setSoul(event.target.value)}
            placeholder={t('Persona, tone, and behavior instructions for the Assistant')}
          />
          <span className="field-note">
            {t('Injected into every Assistant conversation as the core persona and behavior.')}
          </span>
        </label>
        <label className="field">
          <span className="field-label">
            <MessageSquare size={13} /> {t('Memory')}
          </span>
          <textarea
            className="textarea"
            rows={10}
            value={memory}
            onChange={(event) => setMemory(event.target.value)}
            placeholder={t('Durable facts and preferences the Assistant should remember')}
          />
          <span className="field-note">
            {t('Stored locally and injected into every conversation. The Assistant can also append memories when you ask it to remember something.')}
          </span>
        </label>
        <div className="form-row">
          <label className="field grow">
            <span className="field-label">{t('Agent')}</span>
            <select className="select input-lg" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">
                {t('Default Agent (auto)')}
                {defaultAgent ? ` · ${defaultAgent.name}` : ''}
              </option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                  {agent.is_default ? ` · ${t('Default')}` : ''}
                </option>
              ))}
            </select>
            <span className="field-note">
              {t('Default Agent is the Agent marked as default; if none is marked, the first Agent is used.')}
            </span>
          </label>
          <label className="field grow">
            <span className="field-label">{t('Model override')}</span>
            <input
              className="input input-lg mono-input"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={effectiveAgent?.model || t('Default (Agent Runtime default)')}
            />
            <span className="field-note">
              {t('Leave empty to use the selected Agent model. The override applies only to the Assistant.')}
            </span>
          </label>
        </div>
        <div className="form-hint">
          <Bot size={14} />
          <span>
            {effectiveAgent
              ? t('Currently using {name} · {provider}{model}', {
                  name: effectiveAgent.name,
                  provider: effectiveAgent.provider,
                  model: model.trim() ? ` · ${model.trim()}` : effectiveAgent.model ? ` · ${effectiveAgent.model}` : '',
                })
              : t('No Agent is available. Create an Agent first, then the Assistant can start.')}
          </span>
        </div>
      </div>
    </div>
  );
}

export function AssistantPage(props: AssistantPageProps) {
  const content = useMemo(() => {
    if (props.pane === 'settings') {
      return (
        <SettingsPane
          settings={props.settings}
          agents={props.agents}
          defaultAgent={props.defaultAgent}
          effectiveAgent={props.effectiveAgent}
          onSaveSettings={props.onSaveSettings}
          onBack={props.onBackToChat}
        />
      );
    }
    if (props.pane === 'automation') {
      return (
        <AutomationPane
          automation={props.automation}
          issues={props.issues}
          defaultAgent={props.defaultAgent}
          onEditAutomation={props.onEditAutomation}
          onDeleteAutomation={props.onDeleteAutomation}
          onRunAutomation={props.onRunAutomation}
          onToggleAutomation={props.onToggleAutomation}
          onOpenIssue={props.onOpenIssue}
          onNewAutomation={props.onNewAutomation}
        />
      );
    }
    return (
      <ChatPane
        conversation={props.conversation}
        loadingConversation={props.loadingConversation}
        onNewConversation={props.onNewConversation}
        onDeleteConversation={props.onDeleteConversation}
        onSendMessage={props.onSendMessage}
        onCancel={props.onCancel}
        onRewind={props.onRewind}
        onClearConversation={props.onClearConversation}
        onRemoveQueued={props.onRemoveQueued}
        agents={props.agents}
        defaultAgent={props.defaultAgent}
        effectiveAgent={props.effectiveAgent}
        settings={props.settings}
        onSaveSettings={props.onSaveSettings}
      />
    );
  }, [props]);
  return <>{content}</>;
}
