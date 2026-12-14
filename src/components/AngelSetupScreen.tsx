import { CheckCircle2, KeyRound, PlugZap, RefreshCw, XCircle } from 'lucide-react';
import type { HealthStatus } from '../shared/types.ts';

interface AngelSetupScreenProps {
  health: HealthStatus | null;
  onOpenConnectionTest?: () => void;
  onRetry?: () => void;
}

const KEY_DESCRIPTIONS: Record<string, string> = {
  ANGEL_API_KEY: 'SmartAPI app API key from smartapi.angelbroking.com',
  ANGEL_CLIENT_CODE: 'Your Angel One client code (e.g., A123456)',
  ANGEL_MPIN: '4-digit Angel One login MPIN',
  ANGEL_TOTP_SECRET: 'Base32 TOTP secret key used to generate 6-digit login codes',
};

export function AngelSetupScreen({
  health,
  onOpenConnectionTest,
  onRetry,
}: AngelSetupScreenProps) {
  const envStatus = health?.envStatus ?? [
    { name: 'ANGEL_API_KEY', present: false },
    { name: 'ANGEL_CLIENT_CODE', present: false },
    { name: 'ANGEL_MPIN', present: false },
    { name: 'ANGEL_TOTP_SECRET', present: false },
  ];
  const missingKeys = envStatus.filter((k) => !k.present);

  return (
    <div
      data-testid="angel-setup-screen"
      className="flex h-full min-h-[420px] w-full items-center justify-center p-6"
      style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-primary)' }}
    >
      <div
        className="w-full max-w-xl rounded-lg border p-6"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent-green-text)',
            }}
          >
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Angel One SmartAPI Setup Required
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              AlgoQuant displays only real Angel One market data. No simulated or mock prices are
              used. Add the missing environment variables to your local{' '}
              <code className="font-mono text-[var(--text-primary)]">.env</code> file and restart
              the server.
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-2">
          {envStatus.map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: item.present ? 'var(--border-subtle)' : 'var(--accent-red)',
              }}
            >
              <div className="min-w-0">
                <div className="font-mono font-semibold text-[var(--text-primary)]">
                  {item.name}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {KEY_DESCRIPTIONS[item.name] ?? 'Required Angel One credential'}
                </div>
              </div>
              <span
                className="flex shrink-0 items-center gap-1 font-semibold"
                style={{
                  color: item.present ? 'var(--tv-up)' : 'var(--accent-red-text)',
                }}
              >
                {item.present ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Configured
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" />
                    Missing
                  </>
                )}
              </span>
            </div>
          ))}
        </div>

        <div
          className="mt-4 rounded-md border p-3 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]"
          style={{
            backgroundColor: 'var(--bg-page)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="mb-1 text-[var(--text-muted)]"># .env (values stay strictly server-side)</div>
          {missingKeys.map((k) => (
            <div key={k.name}>{k.name}=&quot;&quot;</div>
          ))}
          {missingKeys.length === 0 && (
            <div>All required keys are present. Check Connection Test for login errors.</div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:opacity-90"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-check
            </button>
          )}
          {onOpenConnectionTest && (
            <button
              type="button"
              onClick={onOpenConnectionTest}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold hover:opacity-95"
              style={{
                background: 'var(--green-gradient)',
                color: 'var(--text-on-accent)',
              }}
            >
              <PlugZap className="h-3.5 w-3.5" />
              Open Connection Test
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
