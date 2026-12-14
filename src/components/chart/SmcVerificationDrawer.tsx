import { useMemo, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import type { Candle } from '../../shared/types.ts';
import type { SmcDetection } from '../../smc-core/types.ts';
import {
  compareDetectionsWithCsv,
  exportDetectionsToCsv,
} from '../../smc-core/csv.ts';
import { formatDateKeyIST, formatDateTimeIST } from '../../shared/format.ts';

interface SmcVerificationDrawerProps {
  open: boolean;
  onClose: () => void;
  candles: readonly Candle[];
  detections: readonly SmcDetection[];
  symbol: string;
  timeframe: string;
  onZoomToEvent: (formingTime: number, confirmedTime: number) => void;
}

type DrawerTab = 'detections' | 'compare' | 'export';

const SAMPLE_CSV_HEADER = 'timestamp_ist,type,direction,price\n';

export function SmcVerificationDrawer({
  open,
  onClose,
  candles,
  detections,
  symbol,
  timeframe,
  onZoomToEvent,
}: SmcVerificationDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('detections');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [dirFilter, setDirFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<string>('ALL');

  const [csvInput, setCsvInput] = useState<string>('');
  const [toleranceK, setToleranceK] = useState<number>(1);
  const [compareTriggered, setCompareTriggered] = useState(false);

  const uniqueTypes = useMemo(
    () => Array.from(new Set(detections.map((d) => d.type))).sort(),
    [detections]
  );
  const uniqueDates = useMemo(
    () => Array.from(new Set(detections.map((d) => d.sessionDate))).sort().reverse(),
    [detections]
  );

  const filteredDetections = useMemo(
    () =>
      detections.filter((d) => {
        if (typeFilter !== 'ALL' && d.type !== typeFilter) return false;
        if (dirFilter !== 'ALL' && d.direction !== dirFilter) return false;
        if (dateFilter !== 'ALL' && d.sessionDate !== dateFilter) return false;
        return true;
      }),
    [detections, typeFilter, dirFilter, dateFilter]
  );

  const comparison = useMemo(() => {
    if (!compareTriggered || !csvInput.trim()) return null;
    return compareDetectionsWithCsv(candles, detections, csvInput, toleranceK);
  }, [compareTriggered, csvInput, candles, detections, toleranceK]);

  if (!open) return null;

  const handleDownloadCsv = () => {
    const csv = exportDetectionsToCsv(detections);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeSym = symbol.replace(/[^a-zA-Z0-9_-]+/g, '_');
    a.download = `smc-detections-${safeSym}-${timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvInput(String(reader.result ?? ''));
      setCompareTriggered(true);
    };
    reader.readAsText(file);
  };

  return (
    <div
      data-testid="smc-verification-drawer"
      className="flex h-[280px] shrink-0 flex-col border-t"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Header tabs */}
      <div
        className="flex shrink-0 items-center justify-between border-b px-3 py-1.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1">
          {(
            [
              ['detections', `Detections (${detections.length})`],
              ['compare', 'Compare with my labels'],
              ['export', 'Export CSV'],
            ] as const
          ).map(([id, label]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-colors"
                style={{
                  background: active ? 'var(--bg-elevated)' : 'transparent',
                  color: active ? 'var(--accent-green-text)' : 'var(--text-secondary)',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close verification panel"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
        {tab === 'detections' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded border px-2 py-1 text-[11px]"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="ALL">All types</option>
                {uniqueTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by direction"
                value={dirFilter}
                onChange={(e) => setDirFilter(e.target.value)}
                className="rounded border px-2 py-1 text-[11px]"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="ALL">All directions</option>
                <option value="bullish">Bullish</option>
                <option value="bearish">Bearish</option>
                <option value="neutral">Neutral</option>
              </select>

              <select
                aria-label="Filter by session date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="rounded border px-2 py-1 text-[11px]"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="ALL">All sessions</option>
                {uniqueDates.map((d) => (
                  <option key={d} value={d}>
                    {formatDateKeyIST(d)}
                  </option>
                ))}
              </select>

              <span className="ml-auto text-[11px] text-[var(--text-muted)]">
                Click any row to zoom chart
              </span>
            </div>

            {filteredDetections.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">
                No detections match the current filters.
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr
                    className="border-b text-[var(--text-muted)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <th className="px-2 py-1.5 font-medium">Type</th>
                    <th className="px-2 py-1.5 font-medium">Direction</th>
                    <th className="px-2 py-1.5 text-right font-medium">Price</th>
                    <th className="px-2 py-1.5 font-medium">Forming (IST)</th>
                    <th className="px-2 py-1.5 font-medium">Confirmed (IST)</th>
                    <th className="px-2 py-1.5 font-medium">Status</th>
                    <th className="px-2 py-1.5 font-medium">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDetections.map((d) => (
                    <tr
                      key={d.id}
                      onClick={() => onZoomToEvent(d.formingTime, d.confirmedTime)}
                      className="cursor-pointer border-b hover:bg-[var(--bg-elevated)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-2 py-1 font-semibold">{d.label}</td>
                      <td
                        className="px-2 py-1 capitalize"
                        style={{
                          color:
                            d.direction === 'bullish'
                              ? 'var(--tv-up)'
                              : d.direction === 'bearish'
                                ? 'var(--tv-down)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {d.direction}
                      </td>
                      <td className="font-mono-tabular px-2 py-1 text-right">
                        {d.price.toFixed(2)}
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-2 py-1 text-[var(--text-secondary)]">
                        {formatDateTimeIST(d.formingTime)}
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-2 py-1 text-[var(--text-secondary)]">
                        {formatDateTimeIST(d.confirmedTime)}
                      </td>
                      <td className="px-2 py-1 capitalize text-[var(--text-muted)]">{d.status}</td>
                      <td className="max-w-[280px] truncate px-2 py-1 text-[var(--text-muted)]" title={d.why}>
                        {d.why}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'compare' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] hover:bg-[var(--bg-elevated)]" style={{ borderColor: 'var(--border-subtle)' }}>
                <Upload className="h-3.5 w-3.5" />
                <span>Import CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e.target.files?.[0])}
                />
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <span>Tolerance (K candles):</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={1}
                  value={toleranceK}
                  onChange={(e) => setToleranceK(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                  className="font-mono-tabular w-14 rounded border px-1.5 py-0.5 text-[11px]"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
                />
              </label>

              <button
                type="button"
                onClick={() => setCompareTriggered(true)}
                className="cursor-pointer rounded px-2.5 py-1 text-[11px] font-semibold"
                style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
              >
                Run comparison
              </button>
            </div>

            <textarea
              rows={3}
              value={csvInput}
              onChange={(e) => setCsvInput(e.target.value)}
              placeholder={`${SAMPLE_CSV_HEADER}"13 Dec 2026, 9:15 AM",HH,bullish,24500.50\n2026-12-13T10:30:00+05:30,BOS,bullish,24540.00`}
              className="w-full rounded border p-2 font-mono text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />

            {comparison && (
              <div className="space-y-3">
                {comparison.parseErrors.length > 0 && (
                  <div className="rounded border px-2.5 py-1.5 text-[11px]" style={{ borderColor: 'var(--accent-red)', color: 'var(--accent-red-text)', backgroundColor: 'var(--accent-red-soft)' }}>
                    {comparison.parseErrors.join(' · ')}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Precision &amp; Recall by Type (K={comparison.toleranceCandles})
                    </div>
                    <table className="w-full border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                          <th className="px-1.5 py-1 text-left">Type</th>
                          <th className="px-1.5 py-1 text-right">Exp</th>
                          <th className="px-1.5 py-1 text-right">Det</th>
                          <th className="px-1.5 py-1 text-right">Match</th>
                          <th className="px-1.5 py-1 text-right">Prec</th>
                          <th className="px-1.5 py-1 text-right">Rec</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparison.byType.map((m) => (
                          <tr key={m.key} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                            <td className="px-1.5 py-1 font-semibold">{m.key}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{m.expected}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{m.detected}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{m.matched}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{(m.precision * 100).toFixed(0)}%</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{(m.recall * 100).toFixed(0)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Precision &amp; Recall by Day
                    </div>
                    <table className="w-full border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                          <th className="px-1.5 py-1 text-left">Day</th>
                          <th className="px-1.5 py-1 text-right">Match</th>
                          <th className="px-1.5 py-1 text-right">Prec</th>
                          <th className="px-1.5 py-1 text-right">Rec</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparison.byDay.map((m) => (
                          <tr key={m.key} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                            <td className="px-1.5 py-1">{m.key}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{m.matched}/{m.expected}</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{(m.precision * 100).toFixed(0)}%</td>
                            <td className="font-mono-tabular px-1.5 py-1 text-right">{(m.recall * 100).toFixed(0)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-red-text)]">
                      Missed labels ({comparison.missedLabels.length})
                    </div>
                    <div className="space-y-1">
                      {comparison.missedLabels.map((m) => (
                        <button
                          key={`${m.rowNumber}-${m.type}`}
                          type="button"
                          onClick={() => onZoomToEvent(m.timestampUtc, m.timestampUtc)}
                          className="flex w-full cursor-pointer items-center justify-between rounded border px-2 py-1 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <span><strong>{m.type}</strong> · {m.direction}</span>
                          <span className="font-mono-tabular text-[var(--text-muted)]">{m.rawTimestamp}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-amber-text)]">
                      Extra detections ({comparison.extraDetections.length})
                    </div>
                    <div className="space-y-1">
                      {comparison.extraDetections.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => onZoomToEvent(d.formingTime, d.confirmedTime)}
                          className="flex w-full cursor-pointer items-center justify-between rounded border px-2 py-1 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <span><strong>{d.label}</strong> · {d.price.toFixed(2)}</span>
                          <span className="font-mono-tabular text-[var(--text-muted)]">
                            {formatDateTimeIST(d.type === 'BOS' ? d.confirmedTime : d.formingTime)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'export' && (
          <div className="flex flex-col items-start gap-3 py-2">
            <p className="text-xs text-[var(--text-secondary)]">
              Export all {detections.length} SMC detections ({symbol}, {timeframe}) as CSV with{' '}
              <code className="font-mono">forming_time_ist</code> and{' '}
              <code className="font-mono">confirmed_time_ist</code> formatted in 12-hour IST.
            </p>
            <button
              type="button"
              disabled={detections.length === 0}
              onClick={handleDownloadCsv}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
              style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
            >
              <Download className="h-3.5 w-3.5" />
              Download Detections CSV
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
