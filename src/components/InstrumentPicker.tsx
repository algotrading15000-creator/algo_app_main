import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { Instrument } from '../shared/types.ts';
import { api } from '../lib/api.ts';

interface InstrumentPickerProps {
  value: Instrument;
  onSelect: (instrument: Instrument) => void;
  placeholder?: string;
}

export function InstrumentPicker({
  value,
  onSelect,
  placeholder = 'Search symbol or name...',
}: InstrumentPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Instrument[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchInstruments({ q: query, limit: 30 });
        if (!cancelled) setResults(res.items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [open, query]);

  return (
    <div ref={containerRef} className="relative w-full max-w-[290px]">
      <button
        type="button"
        onClick={() => {
          setQuery('');
          setOpen((v) => !v);
        }}
        className="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:border-[var(--border-strong)]"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <span className="truncate font-medium">{value.symbol}</span>
        </div>
        <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
          {value.exchange} · {value.instrumentType === 'INDEX' ? 'IDX' : value.instrumentType === 'EQUITY' ? 'EQ' : 'FUT'}
        </span>
      </button>

      {open && (
        <div
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-[360px] max-w-[90vw] overflow-hidden rounded-md border shadow-2xl"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="border-b p-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              className="w-full rounded border px-2.5 py-1.5 text-sm outline-none focus:border-[var(--accent-green)]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {loading && (
              <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                Searching instruments...
              </div>
            )}
            {!loading && results.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                No instruments matched "{query}"
              </div>
            )}
            {!loading &&
              results.map((inst) => (
                <button
                  key={`${inst.exchange}:${inst.token}`}
                  type="button"
                  onClick={() => {
                    onSelect(inst);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">
                      {inst.symbol}
                    </div>
                    <div className="truncate text-xs text-[var(--text-muted)]">
                      {inst.name}
                      {inst.expiry ? ` · ${inst.expiry}` : ''}
                    </div>
                  </div>
                  <div className="font-mono-tabular shrink-0 text-right text-[11px] text-[var(--text-secondary)]">
                    <div>{inst.exchange}</div>
                    <div className="text-[var(--text-muted)]">{inst.token}</div>
                  </div>
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
