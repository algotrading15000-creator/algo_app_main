import React from 'react';
import { Lock, ShieldAlert } from 'lucide-react';
import type { CircuitBreakerSettings, CircuitBreakerState } from '../../shared/paperTypes.ts';
import { formatDateTimeIST } from '../../shared/format.ts';

interface LockedBannerProps {
  state: CircuitBreakerState;
  settings: CircuitBreakerSettings;
  onRequestOverride: () => void;
  compact?: boolean;
  className?: string;
}

export const LockedBanner: React.FC<LockedBannerProps> = ({
  state,
  settings,
  onRequestOverride,
  compact = false,
  className = '',
}) => {
  if (state.status !== 'LOCKED') return null;

  const limitReached = state.overridesUsedToday >= settings.maxOverridesPerDay;
  const lockedAtLabel = state.lockedAtUtc
    ? formatDateTimeIST(state.lockedAtUtc, { includeSeconds: true, includeZone: true })
    : 'Unknown time';

  if (compact) {
    return (
      <div
        role="alert"
        data-testid="locked-banner-compact"
        className={`rounded border border-[#f23645]/60 bg-[#3a1217] px-2.5 py-2 text-[11px] text-[#fecaca] ${className}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-1.5 min-w-0">
            <Lock size={13} className="mt-0.5 shrink-0 text-[#f23645]" />
            <div className="min-w-0">
              <div className="font-bold tracking-wide text-[#ff6b77]">TRADING LOCKED</div>
              <div className="mt-0.5 text-[10px] leading-snug text-[#fecaca]/90">
                {state.lockReason || 'Loss circuit breaker triggered.'}
              </div>
              <div className="mt-0.5 text-[10px] text-[#fca5a5]/80 tabular-nums">
                Losing trades: {state.dailyLossCount} · Streak: {state.currentLossStreak} · Locked {lockedAtLabel}
              </div>
            </div>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-[#fca5a5]/80">Exits, cancels &amp; kill switch remain allowed.</span>
          <button
            type="button"
            disabled={limitReached}
            onClick={onRequestOverride}
            className={`shrink-0 rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
              limitReached
                ? 'cursor-not-allowed bg-[#2a1518] text-[#9e7a7e] border border-[#5c262c]'
                : 'bg-[#f23645] text-white hover:bg-[#d92636]'
            }`}
          >
            {limitReached ? 'Override limit reached' : 'I accept my risk'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="locked-banner"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#f23645]/70 bg-[#3a1217] px-4 py-3 text-[#fecaca] shadow-md ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#f23645]/20 border border-[#f23645]/50 text-[#f23645]">
          <ShieldAlert size={18} />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#f23645] px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-white">
              LOCKED
            </span>
            <span className="text-sm font-semibold text-white">
              New entry orders are blocked by the loss circuit breaker
            </span>
          </div>
          <p className="mt-1 text-xs text-[#fecaca]/90">
            {state.lockReason || 'Circuit breaker loss threshold reached.'}
          </p>
          <p className="mt-1 text-[11px] text-[#fca5a5]/90 tabular-nums">
            Losing trades today: <strong>{state.dailyLossCount}</strong> · Consecutive losses:{' '}
            <strong>{state.currentLossStreak}</strong> · Locked at: <strong>{lockedAtLabel}</strong> ·
            Overrides used: <strong>{state.overridesUsedToday}/{settings.maxOverridesPerDay}</strong>.{' '}
            <span className="text-[#fde68a]">Exits, reduce-only orders, cancellations, and Kill Switch always work.</span>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1">
        <button
          type="button"
          disabled={limitReached}
          onClick={onRequestOverride}
          className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            limitReached
              ? 'cursor-not-allowed border border-[#5c262c] bg-[#2a1518] text-[#9e7a7e]'
              : 'border border-[#ff6b77] bg-[#f23645] text-white hover:bg-[#d92636]'
          }`}
        >
          I accept my risk
        </button>
        {limitReached && (
          <span className="text-[10px] text-[#fca5a5]">
            Daily override limit reached. Locked until next trading day.
          </span>
        )}
      </div>
    </div>
  );
};
