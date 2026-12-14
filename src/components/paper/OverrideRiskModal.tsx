import React, { useEffect, useState } from 'react';
import { AlertTriangle, Clock, ShieldAlert, X } from 'lucide-react';
import type { CircuitBreakerSettings, CircuitBreakerState } from '../../shared/paperTypes.ts';
import { formatDateTimeIST, formatINR, formatSignedINR } from '../../shared/format.ts';

const REQUIRED_PHRASE = 'I ACCEPT MY RISK';

interface OverrideRiskModalProps {
  open: boolean;
  onClose: () => void;
  state: CircuitBreakerState;
  settings: CircuitBreakerSettings;
  todayPnl: number;
  onConfirmOverride: (payload: { acknowledged: boolean; phrase: string }) => Promise<void>;
}

export const OverrideRiskModal: React.FC<OverrideRiskModalProps> = ({
  open,
  onClose,
  state,
  settings,
  todayPnl,
  onConfirmOverride,
}) => {
  const [acknowledged, setAcknowledged] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setAcknowledged(false);
      setPhrase('');
      setError(null);
      setSubmitting(false);
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const cooldownMs = Math.max(0, settings.overrideCooldownMinutes) * 60_000;
  const lockedAtMs = state.lockedAtUtc ?? nowMs;
  const unlockAtMs = lockedAtMs + cooldownMs;
  const remainingMs = Math.max(0, unlockAtMs - nowMs);
  const cooldownElapsed = cooldownMs === 0 || remainingMs === 0;
  const limitReached = state.overridesUsedToday >= settings.maxOverridesPerDay;
  const phraseMatches = phrase === REQUIRED_PHRASE;
  const canConfirm = !limitReached && cooldownElapsed && acknowledged && phraseMatches && !submitting;

  const remMins = Math.floor(remainingMs / 60_000);
  const remSecs = Math.floor((remainingMs % 60_000) / 1000);
  const countdownText = `${String(remMins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    setError(null);
    setSubmitting(true);
    try {
      await onConfirmOverride({ acknowledged, phrase });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to override circuit breaker.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="override-risk-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-lg border border-[#f23645]/60 bg-[#161616] p-5 text-[#d1d4dc] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#2a2a2a] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#f23645]/20 text-[#f23645]">
              <ShieldAlert size={20} />
            </div>
            <div>
              <h2 id="override-risk-title" className="text-base font-bold text-white">
                Override Loss Circuit Breaker
              </h2>
              <p className="text-xs text-[#787b86]">
                This action will be permanently recorded in Risk Events and flagged in today&apos;s report.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close override dialog"
            className="rounded p-1 text-[#787b86] hover:bg-[#1c1c1c] hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5">
          <div className="rounded border border-[#2a2a2a] bg-[#0f0f0f] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#787b86]">Today&apos;s P&amp;L</div>
            <div
              className={`mt-1 text-sm font-bold tabular-nums ${
                todayPnl < 0 ? 'text-[#f23645]' : 'text-[#089981]'
              }`}
            >
              {formatSignedINR(todayPnl)}
            </div>
          </div>
          <div className="rounded border border-[#2a2a2a] bg-[#0f0f0f] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#787b86]">Losing Trades</div>
            <div className="mt-1 text-sm font-bold text-[#f23645] tabular-nums">
              {state.dailyLossCount} (Streak: {state.currentLossStreak})
            </div>
          </div>
          <div className="rounded border border-[#2a2a2a] bg-[#0f0f0f] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#787b86]">Money Lost Today</div>
            <div className="mt-1 text-sm font-bold text-[#f23645] tabular-nums">
              {formatINR(state.dailyLossAmount)}
            </div>
          </div>
        </div>

        <div className="mt-3 rounded border border-[#2a2a2a] bg-[#1c1c1c] px-3 py-2 text-xs text-[#d1d4dc]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[#787b86]">
              <Clock size={14} /> Cooldown timer ({settings.overrideCooldownMinutes} min)
            </span>
            {cooldownElapsed ? (
              <span className="font-semibold text-[#34d399]">Cooldown elapsed</span>
            ) : (
              <span className="font-mono font-bold text-[#f59e0b] tabular-nums">
                {countdownText} remaining
              </span>
            )}
          </div>
          {!cooldownElapsed && (
            <div className="mt-1 text-[11px] text-[#787b86]">
              Override unlocks at {formatDateTimeIST(unlockAtMs, { includeSeconds: true, includeZone: true })}.
            </div>
          )}
          <div className="mt-1.5 text-[11px] text-[#787b86]">
            Overrides used today: <strong>{state.overridesUsedToday}</strong> / {settings.maxOverridesPerDay}. After override, trading will re-lock after{' '}
            <strong>{settings.postOverrideLossLimit}</strong> additional consecutive losing trade
            {settings.postOverrideLossLimit === 1 ? '' : 's'}.
          </div>
        </div>

        {settings.overrideCooldownMinutes === 0 && (
          <div className="mt-3 flex items-center gap-2 rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#fcd34d]">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Warning: Override cooldown is set to 0 minutes in Settings.</span>
          </div>
        )}

        {limitReached && (
          <div className="mt-3 rounded border border-[#f23645]/50 bg-[#3a1217] px-3 py-2 text-xs text-[#fecaca]">
            Maximum overrides per trading day ({settings.maxOverridesPerDay}) reached. Trading remains locked until the next trading day.
          </div>
        )}

        <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs text-[#d1d4dc]">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            disabled={limitReached}
            className="mt-0.5 h-4 w-4 accent-[#f23645]"
          />
          <span>I understand I am overriding my own rule</span>
        </label>

        <div className="mt-4">
          <label htmlFor="override-phrase-input" className="block text-xs text-[#94a3b8]">
            Type <span className="font-mono font-bold text-white">{REQUIRED_PHRASE}</span> exactly to enable override:
          </label>
          <input
            id="override-phrase-input"
            type="text"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            disabled={limitReached}
            autoComplete="off"
            placeholder={REQUIRED_PHRASE}
            className="mt-1.5 w-full rounded border border-[#2a2a2a] bg-[#0f0f0f] px-3 py-2 font-mono text-sm text-white outline-none focus:border-[#f23645]"
          />
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#f23645]/60 bg-[#3a1217] px-3 py-2 text-xs text-[#fecaca]">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#2a2a2a] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#2a2a2a] bg-[#1c1c1c] px-4 py-1.5 text-xs font-medium text-[#d1d4dc] hover:bg-[#262626]"
          >
            Stay Locked
          </button>
          <button
            type="submit"
            disabled={!canConfirm}
            className={`rounded px-4 py-1.5 text-xs font-semibold transition-colors ${
              canConfirm
                ? 'bg-[#f23645] text-white hover:bg-[#d92636]'
                : 'cursor-not-allowed bg-[#2a1518] text-[#9e7a7e] border border-[#4a2025]'
            }`}
          >
            {submitting ? 'Overriding...' : 'Confirm Override'}
          </button>
        </div>
      </form>
    </div>
  );
};
