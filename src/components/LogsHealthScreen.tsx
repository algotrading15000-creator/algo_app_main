import { useEffect, useState } from 'react';
import { AlertTriangle, Save } from 'lucide-react';
import type { HealthStatus, HolidayCalendar, LogEntry, LogLevel } from '../shared/types.ts';
import { computeBadgeStatus } from '../shared/feedBadge.ts';
import { formatIST } from '../shared/time.ts';
import { api } from '../lib/api.ts';

interface LogsHealthScreenProps {
  health: HealthStatus | null;
  logs: LogEntry[];
  wsConnected: boolean;
}

export function LogsHealthScreen({ health, logs, wsConnected }: LogsHealthScreenProps) {
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'all'>('all');
  const [holidayText, setHolidayText] = useState('');
  const [holidaySavedMsg, setHolidaySavedMsg] = useState<string | null>(null);
  const [holidayErr, setHolidayErr] = useState<string | null>(null);
  const [clockUtc, setClockUtc] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setClockUtc(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    api
      .getHolidays()
      .then((cal) => {
        setHolidayText(JSON.stringify(cal, null, 2));
      })
      .catch((err) => {
        setHolidayErr(err instanceof Error ? err.message : String(err));
      });
  }, []);

  const handleSaveHolidays = async () => {
    setHolidayErr(null);
    setHolidaySavedMsg(null);
    try {
      const parsed = JSON.parse(holidayText) as HolidayCalendar;
      const saved = await api.saveHolidays(parsed);
      setHolidayText(JSON.stringify(saved, null, 2));
      setHolidaySavedMsg(`Saved ${saved.holidays.length} NSE holidays.`);
    } catch (err) {
      setHolidayErr(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredLogs = logs.filter((l) => levelFilter === 'all' || l.level === levelFilter);
  const dataSource = health?.dataSource ?? 'ANGEL';
  const badgeStatus = health
    ? computeBadgeStatus({
        dataSource: health.dataSource,
        feedStatus: health.feedStatus,
        marketOpen: health.marketOpen,
        lastTickUtc: health.lastTickUtc,
        nowUtc: clockUtc,
      })
    : 'NO FEED';
  const secondsAgo =
    health?.lastTickUtc !== null && health?.lastTickUtc !== undefined
      ? Math.max(0, Math.floor((clockUtc - health.lastTickUtc) / 1000))
      : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Logs & Health
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Structured backend logs, feed status, last tick time, login status, and editable
            NSE holiday calendar.
          </p>
        </div>

        <div
          className="rounded-md border px-3 py-1.5 text-xs text-[var(--text-secondary)]"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          Data source:{' '}
          <code className="font-mono text-[var(--text-primary)]">Angel One SmartAPI</code> (real
          market data only).
        </div>
      </div>

      {/* 60-second market hours stale-tick warning */}
      {health?.staleTickWarning && (
        <div
          className="flex items-start gap-3 rounded-lg border px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'var(--accent-amber)',
            color: 'var(--accent-amber-text)',
          }}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <strong>Stale tick warning during NSE market hours:</strong> No tick has arrived
            for {health.secondsSinceLastTick ?? '60+'} seconds while the session (09:15–15:30 IST)
            is open. Check WebSocket connection and active subscriptions.
          </div>
        </div>
      )}

      {/* Health overview grid */}
      <div
        className="grid grid-cols-1 gap-4 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <HealthCard
          label="Data Source"
          value={`${dataSource} · ${badgeStatus}`}
          sub={health?.profileName ?? 'Angel One SmartAPI'}
          tone={badgeStatus === 'LIVE' ? 'green' : 'neutral'}
        />
        <HealthCard
          label="Login Status"
          value={health?.loginStatus ?? 'logged_out'}
          sub={health?.envConfigured ? 'Credentials found in .env' : 'Missing .env credentials'}
          tone={
            health?.loginStatus === 'authenticated'
              ? 'green'
              : health?.loginStatus === 'error'
                ? 'red'
                : 'amber'
          }
        />
        <HealthCard
          label="Feed Status"
          value={health?.feedStatus ?? 'disconnected'}
          sub={`Browser WS: ${wsConnected ? 'connected' : 'reconnecting'} · Reconnects: ${health?.reconnectCount ?? 0}`}
          tone={health?.feedStatus === 'connected' ? 'green' : health?.feedStatus === 'error' ? 'red' : 'amber'}
        />
        <HealthCard
          label="Last Tick (IST)"
          value={
            health?.lastTickUtc
              ? formatIST(health.lastTickUtc, { includeDate: true })
              : 'None received'
          }
          sub={
            secondsAgo !== null
              ? `${secondsAgo}s ago · Market ${health?.marketOpen ? 'Open' : 'Closed'}`
              : `Market ${health?.marketOpen ? 'Open' : 'Closed'}`
          }
          tone={health?.staleTickWarning ? 'amber' : 'neutral'}
        />
      </div>

      {health?.lastError && (
        <div
          className="rounded-md border px-4 py-3 font-mono text-xs"
          style={{
            backgroundColor: 'var(--accent-red-soft)',
            borderColor: 'var(--accent-red)',
            color: 'var(--accent-red-text)',
          }}
        >
          Last error: {health.lastError}
        </div>
      )}

      {/* Structured log viewer */}
      <div
        className="overflow-hidden rounded-lg border"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-sm font-medium text-[var(--text-primary)]">
            Structured Logs ({filteredLogs.length})
          </div>
          <div className="flex items-center gap-1">
            {(['all', 'error', 'warn', 'info', 'debug'] as const).map((lvl) => {
              const active = lvl === levelFilter;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium uppercase transition-all ${
                    active ? 'green-gradient-bg' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {lvl}
                </button>
              );
            })}
          </div>
        </div>
        <div className="max-h-[380px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <tbody>
              {filteredLogs.length === 0 && (
                <tr>
                  <td className="px-4 py-8 text-center text-[var(--text-muted)]">
                    No log entries for this filter.
                  </td>
                </tr>
              )}
              {filteredLogs.map((entry) => (
                <tr
                  key={entry.id}
                  className="border-b last:border-b-0 hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <td className="font-mono-tabular w-44 whitespace-nowrap px-4 py-2 text-[var(--text-muted)]">
                    {formatIST(entry.timestampUtc)}
                  </td>
                  <td
                    className="w-16 px-2 py-2 font-mono text-[11px] font-semibold uppercase"
                    style={{
                      color:
                        entry.level === 'error'
                          ? 'var(--accent-red-text)'
                          : entry.level === 'warn'
                            ? 'var(--accent-amber-text)'
                            : entry.level === 'debug'
                              ? 'var(--text-muted)'
                              : 'var(--accent-green-text)',
                    }}
                  >
                    {entry.level}
                  </td>
                  <td className="w-36 px-2 py-2 font-mono text-[var(--text-secondary)]">
                    {entry.source}
                  </td>
                  <td className="px-4 py-2 text-[var(--text-primary)]">{entry.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Editable NSE Holiday Calendar JSON */}
      <div
        className="overflow-hidden rounded-lg border"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">
              NSE Holiday Calendar (data/nse-holidays.json)
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              Editable JSON used by the data quality checker and market-hours stale-tick alert.
            </div>
          </div>
          <button
            type="button"
            onClick={handleSaveHolidays}
            className="green-gradient-bg flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-all hover:brightness-110"
          >
            <Save className="h-3.5 w-3.5" />
            Save JSON
          </button>
        </div>
        <div className="p-4">
          <textarea
            value={holidayText}
            onChange={(e) => setHolidayText(e.target.value)}
            rows={10}
            spellCheck={false}
            className="font-mono w-full rounded border p-3 text-xs leading-relaxed outline-none focus:border-[var(--accent-green)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
          {holidaySavedMsg && (
            <div className="mt-2 text-xs" style={{ color: 'var(--accent-green-text)' }}>
              {holidaySavedMsg}
            </div>
          )}
          {holidayErr && (
            <div className="mt-2 text-xs" style={{ color: 'var(--accent-red-text)' }}>
              {holidayErr}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HealthCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone: 'green' | 'amber' | 'red' | 'neutral';
}) {
  const color =
    tone === 'green'
      ? 'var(--accent-green-text)'
      : tone === 'amber'
        ? 'var(--accent-amber-text)'
        : tone === 'red'
          ? 'var(--accent-red-text)'
          : 'var(--text-primary)';
  return (
    <div>
      <div className="text-xs text-[var(--text-muted)]">{label}</div>
      <div className="font-mono-tabular mt-1 text-base font-semibold uppercase" style={{ color }}>
        {value}
      </div>
      <div className="mt-1 truncate text-xs text-[var(--text-secondary)]">{sub}</div>
    </div>
  );
}
