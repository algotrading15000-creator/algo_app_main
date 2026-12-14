import { useEffect, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  Database,
  FileText,
  PlugZap,
  Send,
  Settings,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { Instrument } from './shared/types.ts';
import type { ReportsStatusResponse } from './shared/paperTypes.ts';
import { computeBadgeStatus } from './shared/feedBadge.ts';
import { formatIST } from './shared/time.ts';
import { formatClockString12h, formatDateKeyIST } from './shared/format.ts';
import { api } from './lib/api.ts';
import { useLiveStream } from './hooks/useLiveStream.ts';
import { AlgoQuantLogo } from './components/AlgoQuantLogo.tsx';
import { LandingScreen } from './components/LandingScreen.tsx';
import { ConnectionTestScreen } from './components/ConnectionTestScreen.tsx';
import { ChartScreen } from './components/ChartScreen.tsx';
import { PaperTradingScreen } from './components/PaperTradingScreen.tsx';
import { ReportsScreen } from './components/ReportsScreen.tsx';
import { DataQualityScreen } from './components/DataQualityScreen.tsx';
import { InstrumentsScreen } from './components/InstrumentsScreen.tsx';
import { LogsHealthScreen } from './components/LogsHealthScreen.tsx';
import { SettingsScreen } from './components/SettingsScreen.tsx';

type NavTab =
  | 'landing'
  | 'connection'
  | 'chart'
  | 'paper'
  | 'reports'
  | 'quality'
  | 'instruments'
  | 'logs'
  | 'settings';

const DEFAULT_INSTRUMENT: Instrument = {
  token: '99926000',
  symbol: 'Nifty 50',
  name: 'NIFTY 50',
  exchange: 'NSE',
  instrumentType: 'INDEX',
  lotSize: 1,
  tickSize: 0.05,
  expiry: null,
  strike: null,
  updatedAtUtc: Date.now(),
};

const NAV_ITEMS: { id: Exclude<NavTab, 'landing'>; label: string; icon: typeof PlugZap }[] = [
  { id: 'connection', label: 'Connection Test', icon: PlugZap },
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'paper', label: 'Paper Trading', icon: Wallet },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'quality', label: 'Data Quality', icon: ShieldCheck },
  { id: 'instruments', label: 'Instruments', icon: Database },
  { id: 'logs', label: 'Logs & Health', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  // App opens on the AlgoQuant landing search screen first
  const [activeTab, setActiveTab] = useState<NavTab>('landing');
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument>(DEFAULT_INSTRUMENT);
  const [clockUtc, setClockUtc] = useState(() => Date.now());
  const [reportStatus, setReportStatus] = useState<ReportsStatusResponse | null>(null);
  const [sendingMissed, setSendingMissed] = useState(false);
  const stream = useLiveStream();

  useEffect(() => {
    const id = window.setInterval(() => setClockUtc(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getReportsStatus()
      .then((res) => {
        if (active) setReportStatus(res);
      })
      .catch(() => {
        // Non-blocking banner check
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  const handleSendMissedReport = async () => {
    if (!reportStatus) return;
    setSendingMissed(true);
    try {
      await api.resendReport(reportStatus.todayDateIst);
      const updated = await api.getReportsStatus();
      setReportStatus(updated);
    } catch {
      setActiveTab('reports');
    } finally {
      setSendingMissed(false);
    }
  };

  const missedBanner =
    reportStatus?.missedReportToday && activeTab !== 'reports' ? (
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-xs"
        style={{
          backgroundColor: 'var(--accent-amber-soft)',
          borderColor: 'var(--accent-amber)',
          color: 'var(--accent-amber-text)',
        }}
      >
        <span>
          Today&apos;s daily report ({formatDateKeyIST(reportStatus.todayDateIst)}) was not emailed
          after {formatClockString12h(reportStatus.scheduledSendTimeIst)} IST.
        </span>
        <button
          type="button"
          disabled={sendingMissed}
          onClick={handleSendMissedReport}
          className="inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
          style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
        >
          <Send className="h-3 w-3" />
          {sendingMissed ? 'Sending...' : "Send today's report now"}
        </button>
      </div>
    ) : null;

  const dataSource = stream.health?.dataSource ?? 'ANGEL';
  const badgeStatus = stream.health
    ? computeBadgeStatus({
        dataSource: stream.health.dataSource,
        feedStatus: stream.health.feedStatus,
        marketOpen: stream.health.marketOpen,
        lastTickUtc: stream.health.lastTickUtc,
        nowUtc: clockUtc,
      })
    : 'NO FEED';

  const statusColor = badgeStatus === 'LIVE' ? 'var(--tv-up)' : 'var(--text-muted)';

  if (activeTab === 'landing') {
    return (
      <div
        className="flex min-h-screen w-full flex-col"
        style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-primary)' }}
      >
        {missedBanner}
        <div className="flex-1">
          <LandingScreen
            health={stream.health}
            onSelectInstrument={(inst) => {
              setSelectedInstrument(inst);
              setActiveTab('chart');
            }}
            onOpenSection={(tab) => setActiveTab(tab)}
          />
        </div>
      </div>
    );
  }

  // Full-screen Chart screen with ZERO navigation sidebar and ZERO outer header
  if (activeTab === 'chart') {
    return (
      <div
        className="flex h-screen w-screen flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-primary)' }}
      >
        {missedBanner}
        <div className="min-h-0 flex-1 overflow-hidden">
          <ChartScreen
            instrument={selectedInstrument}
            onSelectInstrument={setSelectedInstrument}
            onNavigate={(dest) => setActiveTab(dest)}
            health={stream.health}
            ticksByKey={stream.ticksByKey}
            formingByKey={stream.formingByKey}
            lastClosedCandle={stream.lastClosedCandle}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-screen w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-primary)' }}
    >
      {missedBanner}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Navigation Sidebar (secondary screens only) */}
        <aside
          className="flex w-[224px] shrink-0 flex-col border-r"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="flex h-14 items-center border-b px-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <AlgoQuantLogo size="sm" onClick={() => setActiveTab('landing')} />
          </div>

          <nav className="flex-1 space-y-1 p-3">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="flex w-full cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm font-medium transition-colors"
                  style={{
                    background: active ? 'var(--green-gradient)' : 'transparent',
                    color: active ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div
            className="border-t p-4 text-xs"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Source</span>
              <span className="font-mono-tabular font-semibold" style={{ color: statusColor }}>
                {dataSource}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Status</span>
              <span className="font-mono-tabular font-semibold" style={{ color: statusColor }}>
                {badgeStatus}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Session</span>
              <span className="font-mono-tabular text-[var(--text-secondary)]">
                {stream.health?.marketOpen ? 'Open' : 'Closed'}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-muted)]">
              09:15 – 15:30 IST · SQLite Local
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top Bar */}
          <header
            className="flex h-14 shrink-0 items-center justify-between gap-4 border-b px-6"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <h1 className="truncate whitespace-nowrap text-sm font-semibold text-[var(--text-primary)]">
                {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
              </h1>
              <span className="text-[var(--text-muted)]" aria-hidden="true">
                /
              </span>
              <span
                className="font-mono-tabular whitespace-nowrap text-xs font-semibold"
                style={{ color: statusColor }}
              >
                {dataSource} · {badgeStatus}
              </span>
            </div>

            <div className="font-mono-tabular flex shrink-0 items-center gap-4 text-xs text-[var(--text-secondary)]">
              {stream.health?.staleTickWarning && (
                <span style={{ color: 'var(--accent-amber-text)' }}>
                  No tick &gt; 60s
                </span>
              )}
              <span className="hidden sm:inline">
                {formatIST(clockUtc, { includeDate: false })}
              </span>
            </div>
          </header>

          {/* Scrollable Screen Viewport */}
          <main className="flex-1 overflow-y-auto p-5">
            {activeTab === 'connection' && (
              <ConnectionTestScreen health={stream.health} />
            )}
            {activeTab === 'paper' && (
              <PaperTradingScreen
                defaultInstrument={selectedInstrument}
                health={stream.health}
              />
            )}
            {activeTab === 'reports' && <ReportsScreen />}
            {activeTab === 'quality' && (
              <DataQualityScreen
                instrument={selectedInstrument}
                onSelectInstrument={setSelectedInstrument}
              />
            )}
            {activeTab === 'instruments' && (
              <InstrumentsScreen
                onOpenChart={(inst) => {
                  setSelectedInstrument(inst);
                  setActiveTab('chart');
                }}
              />
            )}
            {activeTab === 'logs' && (
              <LogsHealthScreen
                health={stream.health}
                logs={stream.logs}
                wsConnected={stream.connected}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsScreen health={stream.health} />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
