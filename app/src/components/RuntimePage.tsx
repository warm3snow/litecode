import { ChevronLeft, Cpu } from 'lucide-react';
import type { ProviderDetection } from '../lib/types';

export interface RuntimePageProps {
  providers: ProviderDetection[];
  onBack: () => void;
}

export function RuntimePage({ providers, onBack }: RuntimePageProps) {
  const installedCount = providers.filter((provider) => provider.installed && provider.id !== 'custom').length;

  return (
    <div className="view runtime-page">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">AGENT RUNTIME / LOCAL EXECUTION ENVIRONMENTS</div>
          <h1>Agent Runtime</h1>
          <p className="page-sub">
            {installedCount} of {providers.length} Agent Runtime{providers.length === 1 ? '' : 's'} detected on this
            machine. Litecode drives the runtimes already installed and signed in — no API keys, no model lock-in.
          </p>
        </div>
        <div className="page-head-side">
          <button className="btn ghost" onClick={onBack} type="button">
            <ChevronLeft size={15} /> Back to Agents
          </button>
        </div>
      </header>

      <ul className="skills-list runtime-list-page">
        {providers.map((provider) => (
          <li key={provider.id} className="skills-row runtime-row">
            <span className="skills-row-icon">
              <Cpu size={15} />
            </span>
            <div className="skills-row-main">
              <div className="skills-row-title">
                {provider.displayName}
                {provider.id === 'custom' && <span className="tag">Any command</span>}
                <span className={`tag runtime-status-tag ${provider.installed ? 'ready' : 'missing'}`}>
                  <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
                  {provider.installed ? 'Installed' : 'Not installed'}
                </span>
                {provider.installed && provider.version && <span className="tag">v{provider.version}</span>}
              </div>
              <div className="skills-row-desc">{provider.description}</div>
              <div className="runtime-row-meta" title={provider.path ?? provider.installHint}>
                {provider.installed ? provider.path ?? provider.installHint : provider.installHint}
              </div>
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
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
