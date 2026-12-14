import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FastForward,
  Pause,
  Play,
  Radio,
  X,
} from 'lucide-react';
import { formatDateTimeIST } from '../../shared/format.ts';

export const REPLAY_SPEEDS = [1, 2, 5, 10, 20] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

interface ReplayBarProps {
  selectingStart: boolean;
  active: boolean;
  playing: boolean;
  speed: ReplaySpeed;
  currentIndex: number;
  totalCandles: number;
  currentTimestampUtc: number | null;
  atLatestCandle: boolean;
  marketOpen: boolean;
  onTogglePlay: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onChangeSpeed: (speed: ReplaySpeed) => void;
  onJumpToDateTime: (localDateTime: string) => void;
  onJumpNextSession: () => void;
  onContinueLive: () => void;
  onExit: () => void;
}

export function ReplayBar({
  selectingStart,
  active,
  playing,
  speed,
  currentIndex,
  totalCandles,
  currentTimestampUtc,
  atLatestCandle,
  marketOpen,
  onTogglePlay,
  onStepBack,
  onStepForward,
  onChangeSpeed,
  onJumpToDateTime,
  onJumpNextSession,
  onContinueLive,
  onExit,
}: ReplayBarProps) {
  const [jumpInput, setJumpInput] = useState('');

  if (!selectingStart && !active) return null;

  return (
    <div
      data-testid="replay-bar"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-xs"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      {selectingStart ? (
        <div className="flex flex-wrap items-center gap-3">
          <span
            className="font-semibold"
            style={{ color: 'var(--accent-green-text)' }}
          >
            Replay Mode: click any candle on the chart to start
          </span>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (jumpInput) onJumpToDateTime(jumpInput);
            }}
          >
            <input
              type="datetime-local"
              aria-label="Pick replay start date and time (IST)"
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              className="rounded border px-2 py-0.5 text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="submit"
              className="cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-panel)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Start here
            </button>
          </form>
          <span className="text-[10px] text-[var(--text-muted)]">
            Whole candles only — no intrabar movement.
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="Step Back"
              aria-label="Step Back"
              disabled={currentIndex <= 0}
              onClick={onStepBack}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border hover:bg-[var(--bg-panel)] disabled:opacity-35"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              title={playing ? 'Pause' : 'Play'}
              aria-label={playing ? 'Pause' : 'Play'}
              disabled={atLatestCandle && !playing}
              onClick={onTogglePlay}
              className="flex h-7 w-8 cursor-pointer items-center justify-center rounded font-semibold disabled:opacity-40"
              style={{
                background: 'var(--green-gradient)',
                color: 'var(--text-on-accent)',
              }}
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              title="Step Forward"
              aria-label="Step Forward"
              disabled={atLatestCandle}
              onClick={onStepForward}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border hover:bg-[var(--bg-panel)] disabled:opacity-35"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <select
            aria-label="Replay speed"
            value={speed}
            onChange={(e) => onChangeSpeed(Number(e.target.value) as ReplaySpeed)}
            className="font-mono-tabular h-7 cursor-pointer rounded border px-1.5 text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {REPLAY_SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s} c/s
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onJumpNextSession}
            title="Jump to next session open (9:15 AM IST)"
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] hover:bg-[var(--bg-panel)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <FastForward className="h-3 w-3" />
            Next open
          </button>

          <form
            className="hidden items-center gap-1 md:flex"
            onSubmit={(e) => {
              e.preventDefault();
              if (jumpInput) onJumpToDateTime(jumpInput);
            }}
          >
            <input
              type="datetime-local"
              aria-label="Jump to date and time (IST)"
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              className="h-7 rounded border px-1.5 text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="submit"
              className="h-7 cursor-pointer rounded border px-2 text-[11px] hover:bg-[var(--bg-panel)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Jump
            </button>
          </form>

          <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
            {currentTimestampUtc !== null ? formatDateTimeIST(currentTimestampUtc) : '—'} ·{' '}
            {currentIndex + 1}/{totalCandles}
          </span>

          <span className="hidden text-[10px] text-[var(--text-muted)] xl:inline">
            Whole candles only (no intrabar replay)
          </span>

          {atLatestCandle && marketOpen && (
            <button
              type="button"
              onClick={onContinueLive}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded px-2.5 text-[11px] font-semibold"
              style={{
                background: 'var(--green-gradient)',
                color: 'var(--text-on-accent)',
              }}
            >
              <Radio className="h-3 w-3" />
              Continue with live data
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={onExit}
        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] font-medium hover:bg-[var(--bg-panel)]"
        style={{
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <X className="h-3.5 w-3.5" />
        Exit replay
      </button>
    </div>
  );
}
