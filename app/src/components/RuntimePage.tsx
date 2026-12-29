import { useState } from 'react';
import {
  ArrowDown,
  Check,
  ChevronLeft,
  Cpu,
  Loader2,
  LogIn,
  Pencil,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { CustomRuntime, ProviderDetection } from '../lib/types';
import { CustomRuntimeModal } from './CustomRuntimeModal';

export interface RuntimePageProps {
  providers: ProviderDetection[];
  customRuntimes: CustomRuntime[];
  onBack: () => void;
  onInstall: (providerId: string) => Promise<void>;
  onLogin: (provider: ProviderDetection) => Promise<void>;
  onRefreshLogin: (providerId: string) => Promise<void>;
  onCreateCustomRuntime: (input: {
    name: string;
    command: string;
    args: string[];
    description: string;
  }) => Promise<void>;
  onUpdateCustomRuntime: (
    id: string,
    input: { name: string; command: string; args: string[]; description: string },
  ) => Promise<void>;
  onDeleteCustomRuntime: (id: string) => Promise<void>;
}

interface RuntimeModalState {
  mode: 'create' | 'edit';
  runtime?: CustomRuntime;
}

export function RuntimePage({
  providers,
  customRuntimes,
  onBack,
  onInstall,
  onLogin,
  onRefreshLogin,
  onCreateCustomRuntime,
  onUpdateCustomRuntime,
  onDeleteCustomRuntime,
}: RuntimePageProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<RuntimeModalState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loginOpened, setLoginOpened] = useState<Set<string>>(new Set());
  const [loginBusyId, setLoginBusyId] = useState<string | null>(null);

  const autoProviders = providers
    .filter((provider) => !provider.manual && provider.id !== 'custom')
    .sort((a, b) => Number(b.installed) - Number(a.installed));
  const manualProviders = providers.filter((provider) => provider.id.startsWith('custom:'));
  const installedCount = autoProviders.filter((provider) => provider.installed).length;

  const install = async (providerId: string) => {
    setBusyId(providerId);
    setError('');
    try {
      await onInstall(providerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const signIn = async (provider: ProviderDetection) => {
    setError('');
    try {
      await onLogin(provider);
      setLoginOpened((prev) => new Set(prev).add(provider.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const recheckLogin = async (providerId: string) => {
    setLoginBusyId(providerId);
    setError('');
    try {
      await onRefreshLogin(providerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoginBusyId(null);
    }
  };

  const removeCustom = async (runtime: CustomRuntime) => {
    if (confirmDeleteId !== runtime.id) {
      setConfirmDeleteId(runtime.id);
      return;
    }
    setBusyId(`custom:${runtime.id}`);
    setError('');
    try {
      await onDeleteCustomRuntime(runtime.id);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const renderMeta = (provider: ProviderDetection) => (
    <>
      <div className="runtime-row-meta" title={provider.path ?? provider.installHint}>
        {provider.installed ? provider.path ?? provider.installHint : provider.installHint}
      </div>
      {provider.installed && provider.login_required !== false && provider.logged_in === false && provider.login_command && (
        <div className="runtime-login-hint" title={provider.login_hint}>
          <LogIn size={11} />
          Official sign-in: <code>{provider.login_command}</code>
        </div>
      )}
      {provider.models.length > 0 && (
        <div className="runtime-row-models">
          <span className="runtime-row-models-label">Models</span>
          {provider.models.map((model) => (
            <span key={model} className="tag mono">
              {model}
            </span>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div className="view runtime-page">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">AGENT RUNTIME / LOCAL EXECUTION ENVIRONMENTS</div>
          <h1>Agent Runtime</h1>
          <p className="page-sub">
            {installedCount} of {autoProviders.length} auto-detected Agent Runtime
            {autoProviders.length === 1 ? '' : 's'} installed on this machine. Detection, version checks, and login
            status run once when Litecode starts. Sign-in uses each runtime's official CLI in your terminal — Litecode
            does not handle credentials or provide a unified login.
          </p>
        </div>
        <div className="page-head-side">
          <button className="btn ghost" onClick={onBack} type="button">
            <ChevronLeft size={15} /> Back to Agents
          </button>
        </div>
      </header>

      {error && <div className="form-error runtime-error">{error}</div>}

      <div className="runtime-section-head">
        <span className="section-label">Auto-detected</span>
        <span className="runtime-section-note">Checked at startup</span>
      </div>
      <ul className="skills-list runtime-list-page">
        {autoProviders.map((provider) => {
          const busy = busyId === provider.id;
          const showUpdate = Boolean(provider.can_update && provider.update_available);
          const showDownload = Boolean(provider.can_download && !provider.installed);
          return (
            <li key={provider.id} className="skills-row runtime-row">
              <span className="skills-row-icon">
                <Cpu size={15} />
              </span>
              <div className="skills-row-main">
                <div className="skills-row-title">
                  {provider.displayName}
                  <span className={`tag runtime-status-tag ${provider.installed ? 'ready' : 'missing'}`}>
                    <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
                    {provider.installed ? 'Installed' : 'Not installed'}
                  </span>
                  {provider.installed && provider.version && <span className="tag">v{provider.version}</span>}
                  {provider.installed && provider.login_required === false && (
                    <span className="tag runtime-login-tag no-login" title={provider.login_hint}>
                      No sign-in required
                    </span>
                  )}
                  {provider.installed && provider.login_required !== false && provider.logged_in === true && (
                    <span className="tag runtime-login-tag signed-in">
                      <Check size={11} /> Signed in
                    </span>
                  )}
                  {provider.installed && provider.login_required !== false && provider.logged_in === false && (
                    <span className="tag runtime-login-tag signed-out">
                      <LogIn size={11} /> Sign in required
                    </span>
                  )}
                </div>
                <div className="skills-row-desc">{provider.description}</div>
                {renderMeta(provider)}
              </div>
              <div className="runtime-row-actions">
                {provider.installed && provider.login_required !== false && provider.logged_in === false && provider.login_command && (
                  loginOpened.has(provider.id) ? (
                    <button
                      className="runtime-action recheck"
                      onClick={() => void recheckLogin(provider.id)}
                      disabled={loginBusyId === provider.id}
                      title={provider.login_hint}
                      type="button"
                    >
                      {loginBusyId === provider.id ? (
                        <Loader2 size={12} className="spin" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                      Recheck
                    </button>
                  ) : (
                    <button
                      className="runtime-action login"
                      onClick={() => void signIn(provider)}
                      title={provider.login_hint}
                      type="button"
                    >
                      <LogIn size={12} /> Sign in
                    </button>
                  )
                )}
                {busy ? (
                  <span className="runtime-action busy">
                    <Loader2 size={13} className="spin" />
                    {provider.installed ? 'Updating…' : 'Installing…'}
                  </span>
                ) : showUpdate ? (
                  <button
                    className="runtime-action update"
                    onClick={() => void install(provider.id)}
                    title={`Update ${provider.displayName} to v${provider.latest_version}`}
                    type="button"
                  >
                    <RefreshCw size={12} />
                    <span>→ v{provider.latest_version}</span>
                    <ArrowDown size={13} />
                  </button>
                ) : showDownload ? (
                  <button
                    className="runtime-action download"
                    onClick={() => void install(provider.id)}
                    title={`Download and install ${provider.displayName}${provider.latest_version ? ` v${provider.latest_version}` : ''}`}
                    type="button"
                  >
                    <span>{provider.latest_version ? `Download v${provider.latest_version}` : 'Download'}</span>
                    <ArrowDown size={13} />
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="runtime-section-head">
        <span className="section-label">Manual · Custom Runtimes</span>
        <button className="btn ghost small" onClick={() => setModal({ mode: 'create' })} type="button">
          <Plus size={14} /> Add Custom Runtime
        </button>
      </div>
      <p className="runtime-section-help">
        Custom runtimes are added by you and are not auto-detected. Litecode runs their command in the project directory
        and sends the task prompt on stdin.
      </p>
      {manualProviders.length === 0 ? (
        <div className="runtime-manual-empty">
          No custom runtimes yet. Add one to reuse any CLI command across Agents.
        </div>
      ) : (
        <ul className="skills-list runtime-list-page">
          {manualProviders.map((provider) => {
            const runtime = customRuntimes.find((item) => item.id === provider.custom_runtime_id);
            const busy = busyId === provider.id;
            return (
              <li key={provider.id} className="skills-row runtime-row">
                <span className="skills-row-icon">
                  <Terminal size={15} />
                </span>
                <div className="skills-row-main">
                  <div className="skills-row-title">
                    {provider.displayName}
                    <span className="tag">Manual</span>
                    <span className={`tag runtime-status-tag ${provider.installed ? 'ready' : 'missing'}`}>
                      <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
                      {provider.installed ? 'Available' : 'Not found'}
                    </span>
                    {provider.installed && provider.version && <span className="tag">v{provider.version}</span>}
                  </div>
                  <div className="skills-row-desc">{provider.description}</div>
                  <div className="runtime-row-meta" title={provider.installHint}>
                    {provider.installHint}
                  </div>
                </div>
                {runtime && (
                  <div className="runtime-row-actions">
                    <button
                      className="text-btn"
                      onClick={() => setModal({ mode: 'edit', runtime })}
                      type="button"
                    >
                      <Pencil size={13} /> Edit
                    </button>
                    <button
                      className="text-btn danger-hover"
                      onClick={() => void removeCustom(runtime)}
                      onBlur={() => setConfirmDeleteId(null)}
                      disabled={busy}
                      type="button"
                    >
                      {busy ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}{' '}
                      {confirmDeleteId === runtime.id ? 'Confirm Delete' : 'Delete'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {modal && (
        <CustomRuntimeModal
          runtime={modal.runtime}
          onClose={() => setModal(null)}
          onSubmit={async (input) => {
            if (modal.runtime) await onUpdateCustomRuntime(modal.runtime.id, input);
            else await onCreateCustomRuntime(input);
          }}
        />
      )}
    </div>
  );
}
