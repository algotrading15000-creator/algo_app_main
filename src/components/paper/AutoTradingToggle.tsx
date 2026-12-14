import React from 'react';
import { Power } from 'lucide-react';

interface AutoTradingToggleProps {
  enabled: boolean;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  compact?: boolean;
}

export const AutoTradingToggle: React.FC<AutoTradingToggleProps> = ({
  enabled,
  onToggle,
  disabled = false,
  compact = false,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`Auto trading: ${enabled ? 'ON' : 'OFF'}`}
      data-testid="auto-trading-toggle"
      disabled={disabled}
      onClick={() => void onToggle(!enabled)}
      title={
        enabled
          ? 'Auto trading is ON. Strategy signals execute paper orders (subject to risk locks).'
          : 'Auto trading is OFF. Strategy signals are recorded only; manual orders remain allowed.'
      }
      className={`inline-flex shrink-0 items-center gap-1.5 rounded border font-semibold transition-colors whitespace-nowrap ${
        compact ? 'h-7 px-2 text-[11px]' : 'h-8 px-3 text-xs'
      } ${
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
      } ${
        enabled
          ? 'border-[#10b981] bg-[image:var(--green-gradient)] text-[#04130c]'
          : 'border-[#2a2a2a] bg-[#1c1c1c] text-[#94a3b8] hover:border-[#3a3a3a] hover:text-white'
      }`}
    >
      <Power size={compact ? 12 : 13} />
      <span>Auto trading: {enabled ? 'ON' : 'OFF'}</span>
    </button>
  );
};
