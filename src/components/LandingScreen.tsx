import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import type { HealthStatus, Instrument } from '../shared/types.ts';
import { formatNumberIN } from '../shared/format.ts';
import { api } from '../lib/api.ts';
import { AlgoQuantLogo } from './AlgoQuantLogo.tsx';

interface LandingScreenProps {
  health: HealthStatus | null;
  onSelectInstrument: (instrument: Instrument) => void;
  onOpenSection: (tab: 'connection' | 'quality' | 'instruments' | 'logs') => void;
}

export function LandingScreen({
  health,
  onSelectInstrument,
  onOpenSection,
}: LandingScreenProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Instrument[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // "/" focuses search box from anywhere on the landing screen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Debounced search against cached instrument master
  useEffect(() => {
    if (!open && query.trim() === '') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchInstruments({ q: query, limit: 12 });
        if (!cancelled) {
          setResults(res.items);
          setHighlightedIndex(0);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setHighlightedIndex((prev) =>
        results.length === 0 ? 0 : Math.min(prev + 1, results.length - 1)
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'Enter' && open && results[highlightedIndex]) {
      e.preventDefault();
      onSelectInstrument(results[highlightedIndex]);
    }
  };

  const dataSource = health?.dataSource ?? 'ANGEL';
  const badgeStatus = health?.badgeStatus ?? 'NO FEED';
  const feedStatus = health?.feedStatus ?? 'disconnected';

  return (
    <div
      className="relative flex h-full min-h-screen w-full flex-col items-center justify-between overflow-hidden px-6 py-8"
      style={{
        backgroundColor: 'var(--bg-page)',
        backgroundImage: 'var(--hero-radial-glow)',
      }}
    >
      {/* Top quiet nav links */}
      <nav className="flex w-full max-w-5xl items-center justify-end gap-6 text-xs font-medium text-[var(--text-muted)]">
        <button
          type="button"
          onClick={() => onOpenSection('connection')}
          className="cursor-pointer whitespace-nowrap transition-colors hover:text-[var(--text-primary)]"
        >
          Connection Test
        </button>
        <button
          type="button"
          onClick={() => onOpenSection('quality')}
          className="cursor-pointer whitespace-nowrap transition-colors hover:text-[var(--text-primary)]"
        >
          Data Quality
        </button>
        <button
          type="button"
          onClick={() => onOpenSection('instruments')}
          className="cursor-pointer whitespace-nowrap transition-colors hover:text-[var(--text-primary)]"
        >
          Instruments
        </button>
        <button
          type="button"
          onClick={() => onOpenSection('logs')}
          className="cursor-pointer whitespace-nowrap transition-colors hover:text-[var(--text-primary)]"
        >
          Logs & Health
        </button>
      </nav>

      {/* Centered Logo + Search */}
      <div className="flex w-full max-w-2xl -translate-y-6 flex-col items-center">
        <AlgoQuantLogo size="lg" />

        <p className="mt-4 text-center text-sm text-[var(--text-muted)]">
          Local-first NSE market data verification &amp; charting desk
        </p>

        {/* Wide search box */}
        <div ref={wrapperRef} className="relative mt-9 w-full">
          <div
            className="input-green-focus flex w-full items-center gap-3 rounded-xl border px-4 py-3.5 transition-all"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: open ? 'var(--accent-green-hover)' : 'var(--border-subtle)',
              boxShadow: open ? 'var(--green-glow)' : 'none',
            }}
          >
            <Search className="h-5 w-5 shrink-0 text-[var(--text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search Nifty, BankNifty, stocks..."
              className="w-full border-0 bg-transparent text-base text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
              style={{ boxShadow: 'none' }}
              autoComplete="off"
              spellCheck={false}
            />
            <kbd
              className="font-mono-tabular hidden shrink-0 rounded border px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] sm:inline"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              /
            </kbd>
          </div>

          {open && (
            <div
              className="absolute left-0 right-0 top-[calc(100%+8px)] z-30 max-h-80 overflow-y-auto rounded-xl border py-1.5 shadow-2xl"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {loading && results.length === 0 && (
                <div className="px-4 py-5 text-center text-xs text-[var(--text-muted)]">
                  Searching cached instruments...
                </div>
              )}
              {!loading && results.length === 0 && (
                <div className="px-4 py-5 text-center text-xs text-[var(--text-muted)]">
                  No instruments matched &ldquo;{query}&rdquo;
                </div>
              )}
              {results.map((inst, idx) => {
                const highlighted = idx === highlightedIndex;
                return (
                  <button
                    key={`${inst.exchange}:${inst.token}`}
                    type="button"
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => onSelectInstrument(inst)}
                    className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-2.5 text-left transition-colors"
                    style={{
                      background: highlighted ? 'var(--green-gradient)' : 'transparent',
                      color: highlighted ? 'var(--text-on-accent)' : 'var(--text-primary)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{inst.symbol}</div>
                      <div
                        className="truncate text-xs"
                        style={{
                          color: highlighted ? 'rgba(4,19,12,0.78)' : 'var(--text-muted)',
                        }}
                      >
                        {inst.name}
                        {inst.expiry ? ` · ${inst.expiry}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span
                        className="font-mono-tabular text-[11px]"
                        style={{
                          color: highlighted ? 'rgba(4,19,12,0.88)' : 'var(--text-secondary)',
                        }}
                      >
                        {inst.exchange}
                      </span>
                      <ArrowRight
                        className="h-3.5 w-3.5"
                        style={{
                          opacity: highlighted ? 1 : 0.35,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom status indicators */}
      <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-[var(--text-muted)]">
        <span className="font-mono-tabular">
          Source:{' '}
          <strong
            style={{
              color: badgeStatus === 'LIVE' ? 'var(--tv-up)' : 'var(--text-secondary)',
            }}
          >
            {dataSource} ({badgeStatus})
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono-tabular">
          Feed:{' '}
          <strong
            className="uppercase"
            style={{
              color:
                feedStatus === 'connected'
                  ? 'var(--tv-up)'
                  : feedStatus === 'error'
                    ? 'var(--tv-down)'
                    : 'var(--text-secondary)',
            }}
          >
            {feedStatus}
          </strong>
        </span>
        {health && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">
              {formatNumberIN(health.instrumentCount)} instruments cached
            </span>
          </>
        )}
      </div>
    </div>
  );
}
