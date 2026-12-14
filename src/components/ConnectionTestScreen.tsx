import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Play, XCircle, MinusCircle } from 'lucide-react';
import type { ConnectionCheckReport, ConnectionCheckStep, HealthStatus } from '../shared/types.ts';
import { formatIST } from '../shared/time.ts';
import { api } from '../lib/api.ts';

interface ConnectionTestScreenProps {
  health: HealthStatus | null;
}

const DEFAULT_STEPS: ConnectionCheckStep[] = [
  {
    id: 'env_vars',
    label: 'Environment variables present',
    description: 'Verify ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_MPIN, and ANGEL_TOTP_SECRET in .env',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'login',
    label: 'Login',
    description: 'Authenticate via client code, MPIN, and generated TOTP',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'profile',
    label: 'Profile fetch',
    description: 'Call getProfile to verify active session token and headers',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'instrument_master',
    label: 'Instrument master loaded',
    description: 'Download/read cached OpenAPIScripMaster.json and populate SQLite',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'historical_fetch',
    label: 'Historical fetch (5 days Nifty 5m)',
    description: 'Fetch 5 days of Nifty 50 5-minute candles and store in SQLite',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'websocket_connect',
    label: 'WebSocket connected',
    description: 'Open market data WebSocket stream and subscribe to Nifty 50',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
  {
    id: 'first_tick',
    label: 'First tick received',
    description: 'Confirm a valid live LTP tick arrives within 10 seconds',
    status: 'pending',
    durationMs: null,
    message: '',
    error: null,
  },
];

export function ConnectionTestScreen({ health }: ConnectionTestScreenProps) {
  const [report, setReport] = useState<ConnectionCheckReport | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getLastConnectionTest()
      .then((res) => {
        if (res.report) setReport(res.report);
      })
      .catch(() => {});
  }, []);

  const handleRunAll = async () => {
    setRunning(true);
    setRunError(null);
    try {
      const res = await api.runConnectionTest();
      setReport(res.report);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const steps = report?.steps ?? DEFAULT_STEPS;
  const passCount = steps.filter((s) => s.status === 'pass').length;
  const failCount = steps.filter((s) => s.status === 'fail').length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Connection Test
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Step-by-step verification for environment variables, SmartAPI authentication,
            instrument master, historical Nifty 5m fetch, and live tick delivery.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunAll}
          disabled={running}
          className="green-gradient-bg flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-4 py-2 text-sm font-medium transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Play className="h-4 w-4" />
          {running ? 'Running checks...' : 'Run all checks'}
        </button>
      </div>

      {/* Summary & env status strip */}
      <div
        className="grid grid-cols-1 gap-4 rounded-lg border p-4 sm:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <div className="text-xs text-[var(--text-muted)]">Data Source (.env)</div>
          <div
            className="mt-1 text-sm font-semibold"
            style={{
              color:
                health?.loginStatus === 'authenticated'
                  ? 'var(--accent-green-text)'
                  : 'var(--text-secondary)',
            }}
          >
            ANGEL (SmartAPI)
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--text-muted)]">Credentials in .env</div>
          <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">
            {health?.envConfigured
              ? 'All 4 keys present'
              : `${health?.envStatus.filter((e) => e.present).length ?? 0} of 4 configured`}
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--text-muted)]">Checklist Result</div>
          <div className="font-mono-tabular mt-1 text-sm font-medium text-[var(--text-primary)]">
            {report ? `${passCount} passed · ${failCount} failed` : 'Not run yet'}
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--text-muted)]">Last Executed</div>
          <div className="font-mono-tabular mt-1 text-sm text-[var(--text-secondary)]">
            {report ? formatIST(report.runAtUtc) : '—'}
          </div>
        </div>
      </div>

      {health?.lastError && (
        <div
          role="alert"
          data-testid="connection-error-banner"
          className="rounded-md border px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--accent-red-soft)',
            borderColor: 'var(--accent-red)',
            color: 'var(--accent-red-text)',
          }}
        >
          <strong className="font-semibold">Angel One Error:</strong> {health.lastError}
        </div>
      )}

      {runError && (
        <div
          className="rounded-md border px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--accent-red-soft)',
            borderColor: 'var(--accent-red)',
            color: 'var(--accent-red-text)',
          }}
        >
          {runError}
        </div>
      )}

      {/* Checklist table */}
      <div
        className="overflow-hidden rounded-lg border"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr
                className="border-b text-xs font-medium text-[var(--text-muted)]"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <th className="w-10 px-4 py-3">#</th>
                <th className="px-4 py-3">Check</th>
                <th className="w-28 px-4 py-3">Status</th>
                <th className="w-24 px-4 py-3 text-right">Duration</th>
                <th className="px-4 py-3">Result / Error</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((step, index) => {
                const isRunning = running && !report;
                return (
                  <tr
                    key={step.id}
                    className="border-b align-top last:border-b-0"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td className="font-mono-tabular px-4 py-3.5 text-xs text-[var(--text-muted)]">
                      {String(index + 1).padStart(2, '0')}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-[var(--text-primary)]">{step.label}</div>
                      <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {step.description}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <StepStatusText status={isRunning ? 'running' : step.status} />
                    </td>
                    <td className="font-mono-tabular px-4 py-3.5 text-right text-xs text-[var(--text-secondary)]">
                      {step.durationMs !== null ? `${step.durationMs} ms` : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-xs leading-relaxed">
                      {step.message && (
                        <div className="text-[var(--text-secondary)]">{step.message}</div>
                      )}
                      {step.error && (
                        <div
                          className="mt-1 rounded border px-2.5 py-1.5 font-mono text-[11px]"
                          style={{
                            backgroundColor: 'var(--accent-red-soft)',
                            borderColor: 'var(--accent-red)',
                            color: 'var(--accent-red-text)',
                          }}
                        >
                          {step.error}
                        </div>
                      )}
                      {!step.message && !step.error && (
                        <span className="text-[var(--text-muted)]">Waiting to run</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Required .env key presence matrix */}
      {health && (
        <div
          className="rounded-lg border p-4"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Server Environment Keys (.env — values are never sent to the browser)
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {health.envStatus.map((env) => (
              <div
                key={env.name}
                className="flex items-center justify-between rounded border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <span className="font-mono truncate text-[var(--text-primary)]">{env.name}</span>
                <span
                  className="ml-2 shrink-0 font-semibold"
                  style={{
                    color: env.present ? 'var(--accent-green-text)' : 'var(--accent-amber-text)',
                  }}
                >
                  {env.present ? 'SET' : 'MISSING'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StepStatusText({ status }: { status: ConnectionCheckStep['status'] }) {
  switch (status) {
    case 'pass':
      return (
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: 'var(--accent-green-text)' }}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          PASS
        </span>
      );
    case 'fail':
      return (
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: 'var(--accent-red-text)' }}
        >
          <XCircle className="h-3.5 w-3.5" />
          FAIL
        </span>
      );
    case 'running':
      return (
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: 'var(--accent-amber-text)' }}
        >
          <Clock className="h-3.5 w-3.5" />
          RUNNING
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
          <MinusCircle className="h-3.5 w-3.5" />
          SKIPPED
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
          <Clock className="h-3.5 w-3.5" />
          PENDING
        </span>
      );
  }
}
