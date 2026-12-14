import { useEffect, useState } from 'react';
import { LineChart, RefreshCw, Search } from 'lucide-react';
import type { Instrument, InstrumentType } from '../shared/types.ts';
import { formatIST } from '../shared/time.ts';
import { formatNumberIN } from '../shared/format.ts';
import { api } from '../lib/api.ts';

interface InstrumentsScreenProps {
  onOpenChart: (instrument: Instrument) => void;
}

const TYPE_FILTERS: { label: string; value: InstrumentType | '' }[] = [
  { label: 'All', value: '' },
  { label: 'Indices', value: 'INDEX' },
  { label: 'Equities', value: 'EQUITY' },
  { label: 'Index Futures', value: 'FUTURES' },
];

export function InstrumentsScreen({ onOpenChart }: InstrumentsScreenProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<InstrumentType | ''>('');
  const [items, setItems] = useState<Instrument[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [lastRefreshUtc, setLastRefreshUtc] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (q: string, t: InstrumentType | '') => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchInstruments({ q, type: t, limit: 250 });
      setItems(res.items);
      setTotalCount(res.totalCount);
      setLastRefreshUtc(res.lastRefreshUtc);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      load(query, typeFilter);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, typeFilter]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await api.refreshInstruments();
      await load(query, typeFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Instruments
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Cached instrument master supporting NSE indices (Nifty 50, Nifty Bank), equities,
            and NFO index futures.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="green-gradient-bg flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-4 py-2 text-sm font-medium transition-all hover:brightness-110 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh Master'}
        </button>
      </div>

      {/* Filter bar */}
      <div
        className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by symbol, name, or token..."
            className="w-full rounded-md border py-1.5 pl-9 pr-3 text-sm outline-none focus:border-[var(--accent-green)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div
          className="flex items-center gap-0.5 rounded-md border p-0.5"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
        >
          {TYPE_FILTERS.map((f) => {
            const active = f.value === typeFilter;
            return (
              <button
                key={f.label}
                type="button"
                onClick={() => setTypeFilter(f.value)}
                className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-all ${
                  active ? 'green-gradient-bg' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="font-mono-tabular ml-auto text-xs text-[var(--text-muted)]">
          {formatNumberIN(totalCount)} cached
          {lastRefreshUtc ? ` · Updated ${formatIST(lastRefreshUtc, { includeSeconds: false })}` : ''}
        </div>
      </div>

      {error && (
        <div
          className="rounded-md border px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--accent-red-soft)',
            borderColor: 'var(--accent-red)',
            color: 'var(--accent-red-text)',
          }}
        >
          {error}
        </div>
      )}

      {/* Table */}
      <div
        className="overflow-hidden rounded-lg border"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="max-h-[600px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead
              className="sticky top-0 border-b text-[var(--text-muted)]"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <tr>
                <th className="px-4 py-3 font-medium">Symbol</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Token</th>
                <th className="px-4 py-3 font-medium">Exchange</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 text-right font-medium">Lot Size</th>
                <th className="px-4 py-3 text-right font-medium">Tick Size</th>
                <th className="px-4 py-3 font-medium">Expiry</th>
                <th className="px-4 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[var(--text-muted)]">
                    Loading instruments...
                  </td>
                </tr>
              )}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[var(--text-muted)]">
                    No instruments found matching your filters.
                  </td>
                </tr>
              )}
              {items.map((inst) => (
                <tr
                  key={`${inst.exchange}:${inst.token}`}
                  className="border-b last:border-b-0 hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                    {inst.symbol}
                  </td>
                  <td className="px-4 py-2.5 text-[var(--text-secondary)]">{inst.name}</td>
                  <td className="font-mono-tabular px-4 py-2.5 text-[var(--text-secondary)]">
                    {inst.token}
                  </td>
                  <td className="font-mono-tabular px-4 py-2.5 text-[var(--text-secondary)]">
                    {inst.exchange}
                  </td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{inst.instrumentType}</td>
                  <td className="font-mono-tabular px-4 py-2.5 text-right text-[var(--text-secondary)]">
                    {inst.lotSize}
                  </td>
                  <td className="font-mono-tabular px-4 py-2.5 text-right text-[var(--text-secondary)]">
                    {inst.tickSize.toFixed(2)}
                  </td>
                  <td className="font-mono-tabular px-4 py-2.5 text-[var(--text-muted)]">
                    {inst.expiry ?? '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenChart(inst)}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded border px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-green)] hover:text-[var(--accent-green-text)]"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <LineChart className="h-3 w-3" />
                      Chart
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
