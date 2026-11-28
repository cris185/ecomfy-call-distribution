import { useEffect, useState } from 'react';
import type { CampaignView } from '@ecomfy/shared';
import { api } from './api';
import { AgentsView } from './agents/AgentsView';
import { useMonitor } from './hooks/useMonitor';
import { MonitorView } from './monitor/MonitorView';
import { SimulatorView } from './simulator/SimulatorView';

const TABS = [
  { id: 'monitor', label: 'Monitor' },
  { id: 'agents', label: 'Agentes' },
  { id: 'simulator', label: 'Simulador' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const tabFromHash = (): TabId => TABS.find((tab) => `#${tab.id}` === window.location.hash)?.id ?? 'monitor';

/**
 * All three views stay mounted and only the active one is shown: agent consoles keep
 * their sockets while you look at the monitor, as a real agent's tab would.
 */
export function App() {
  const monitor = useMonitor();
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);

  useEffect(() => {
    api
      .campaigns()
      .then(setCampaigns)
      .catch((error: unknown) => console.error(error));
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden />
          <span>Ecomfy · Call Distribution</span>
        </div>
        <nav className="tabs" role="tablist">
          {TABS.map((item) => (
            <a key={item.id} href={`#${item.id}`} role="tab" aria-selected={tab === item.id} className={`tab ${tab === item.id ? 'is-active' : ''}`}>
              {item.label}
            </a>
          ))}
        </nav>
        <span className={`live-pill ${monitor.online ? 'is-on' : ''}`}>{monitor.online ? 'En vivo' : 'Sin conexión'}</span>
      </header>
      <main className="content">
        <div hidden={tab !== 'monitor'}>
          <MonitorView monitor={monitor} />
        </div>
        <div hidden={tab !== 'agents'}>
          <AgentsView monitor={monitor} campaigns={campaigns} onAgentSaved={monitor.remember} />
        </div>
        <div hidden={tab !== 'simulator'}>
          <SimulatorView monitor={monitor} campaigns={campaigns} />
        </div>
      </main>
    </div>
  );
}
