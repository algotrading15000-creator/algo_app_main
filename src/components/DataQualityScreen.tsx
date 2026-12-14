import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  NATIVE_TIMEFRAMES,
  type Instrument,
  type QualityIssueType,
  type QualityReport,
  type Timeframe,
} from '../shared/types.ts';
import { formatIST } from '../shared/time.ts';
import { formatNumberIN } from '../shared/format.ts';
import { api } from '../lib/api.ts';
import { InstrumentPicker } from './InstrumentPicker.tsx';

interface DataQualityScreenProps {
  instrument: Instrument;
  onSelectInstrument: (instrument: Instrument) => void;
}

const ISSUE_TYPE_LABELS: Record<QualityIssueType, string> = {
  DUPLICATE: 'Duplicate',
  OUT_OF_ORDER: 'Out of Order',
  MISSING_CANDLE: 'Missing Candle',
  NON_POSITIVE_PRICE: 'Non-Positive Price',
  HIGH_BELOW_LOW: 'High < Low',
  INVALID_OHLC_RANGE: 'Invalid OHLC Range',
  LARGE_GAP: 'Large Gap',
  OUTSIDE_SESSION: 'Outside Session',
};

export function DataQualityScreen({
  instrument,
  onSelectInstrument,
}: DataQualityScreenProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [typeFilter, setTypeFilter] = useState<QualityIssueType | 'ALL'>('ALL');
  const [report, setReport] = useState<QualityReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const result = await api.runDataQuality({
        token: instrument.token,
        exchange: instrument.exchange,
        timeframe,
      });
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const filteredIssues =
    report?.issues.filter((i) => typeFilter === 'ALL' || i.type === typeFilter) ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          Data Quality
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Inspect stored SQLite candles for duplicates, out-of-order timestamps, missing
          session bars (09:15–15:30 IST, holidays excluded), non-positive prices, inverted
          high/low, and unexpected intraday gaps.
        </p>
      </div>

      {/* Controls */}
      <div
        className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <InstrumentPicker value={instrument} onSelect={onSelectInstrument} />

        <div
          className="flex items-center gap-0.5 rounded-md border p-0.5"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
        >
          {NATIVE_TIMEFRAMES.map((tf) => {
            const active = tf === timeframe;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`font-mono-tabular rounded px-2.5 py-1 text-xs font-medium transition-all ${
                  active ? 'green-gradient-bg' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {tf === '1d' ? '1D' : tf}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleRun}
          disabled={running}
          className="green-gradient-bg ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-4 py-2 text-sm font-medium transition-all hover:brightness-110 disabled:opacity-60"
        >
          <ShieldCheck className="h-4 w-4" />
          {running ? 'Checking...' : 'Run Quality Check'}
        </button>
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

      {report && (
        <>
          {/* Summary metrics */}
          <div
            className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-4 lg:grid-cols-8"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <MetricCell label="Stored" value={formatNumberIN(report.totalStored)} />
            <MetricCell label="Expected" value={formatNumberIN(report.expectedInSession)} />
            <MetricCell
              label="Complete"
              value={`${report.completenessPct}%`}
              tone={report.completenessPct >= 99 ? 'green' : report.completenessPct >= 95 ? 'amber' : 'red'}
            />
            <MetricCell
              label="Duplicates"
              value={String(report.summary.duplicates)}
              tone={report.summary.duplicates > 0 ? 'red' : 'neutral'}
            />
            <MetricCell
              label="Out of Order"
              value={String(report.summary.outOfOrder)}
              tone={report.summary.outOfOrder > 0 ? 'red' : 'neutral'}
            />
            <MetricCell
              label="Missing"
              value={String(report.summary.missingCandles)}
              tone={report.summary.missingCandles > 0 ? 'amber' : 'neutral'}
            />
            <MetricCell
              label="Bad Prices"
              value={String(report.summary.nonPositivePrices + report.summary.highBelowLow)}
              tone={
                report.summary.nonPositivePrices + report.summary.highBelowLow > 0 ? 'red' : 'neutral'
              }
            />
            <MetricCell
              label="Large Gaps"
              value={String(report.summary.largeGaps)}
              tone={report.summary.largeGaps > 0 ? 'amber' : 'neutral'}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
            <div className="font-mono-tabular">
              Checked {report.exchange}:{report.token} ({report.timeframe}) ·{' '}
              {report.fromUtc ? formatIST(report.fromUtc, { includeSeconds: false }) : 'No data'} —{' '}
              {report.toUtc ? formatIST(report.toUtc, { includeSeconds: false }) : 'No data'}
              {report.truncated ? ' · Showing first 1,000 issues' : ''}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="dq-filter" className="text-[var(--text-muted)]">
                Filter:
              </label>
              <select
                id="dq-filter"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as QualityIssueType | 'ALL')}
                className="rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="ALL">All Issues ({report.issues.length})</option>
                {(Object.keys(ISSUE_TYPE_LABELS) as QualityIssueType[]).map((t) => (
                  <option key={t} value={t}>
                    {ISSUE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Issues table */}
          <div
            className="overflow-hidden rounded-lg border"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            {report.totalStored === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-[var(--text-muted)]">
                No candles stored in SQLite for {instrument.symbol} ({timeframe}). Open the
                Chart screen to fetch historical candles first.
              </div>
            ) : filteredIssues.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm" style={{ color: 'var(--accent-green-text)' }}>
                No issues found for {instrument.symbol} ({timeframe}). Stored candles passed all checks.
              </div>
            ) : (
              <div className="max-h-[480px] overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead
                    className="sticky top-0 border-b text-[var(--text-muted)]"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <tr>
                      <th className="w-24 px-4 py-2.5 font-medium">Severity</th>
                      <th className="w-40 px-4 py-2.5 font-medium">Type</th>
                      <th className="w-48 px-4 py-2.5 font-medium">Timestamp (IST)</th>
                      <th className="px-4 py-2.5 font-medium">Message</th>
                      <th className="px-4 py-2.5 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredIssues.map((issue) => (
                      <tr
                        key={issue.id}
                        className="border-b last:border-b-0 hover:bg-[var(--bg-hover)]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td
                          className="px-4 py-2.5 font-semibold uppercase"
                          style={{
                            color:
                              issue.severity === 'error'
                                ? 'var(--accent-red-text)'
                                : issue.severity === 'warning'
                                  ? 'var(--accent-amber-text)'
                                  : 'var(--text-secondary)',
                          }}
                        >
                          {issue.severity}
                        </td>
                        <td className="px-4 py-2.5 text-[var(--text-primary)]">
                          {ISSUE_TYPE_LABELS[issue.type]}
                        </td>
                        <td className="font-mono-tabular px-4 py-2.5 text-[var(--text-secondary)]">
                          {issue.timestampIst}
                        </td>
                        <td className="px-4 py-2.5 text-[var(--text-primary)]">
                          {issue.message}
                        </td>
                        <td className="font-mono-tabular px-4 py-2.5 text-[var(--text-muted)]">
                          {issue.details ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {!report && !error && (
        <div
          className="rounded-lg border px-6 py-12 text-center text-sm text-[var(--text-muted)]"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          Select an instrument and timeframe, then click <strong>Run Quality Check</strong> to
          inspect candles stored in SQLite.
        </div>
      )}
    </div>
  );
}

function MetricCell({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'neutral' | 'green' | 'amber' | 'red';
}) {
  const color =
    tone === 'green'
      ? 'var(--accent-green-text)'
      : tone === 'amber'
        ? 'var(--accent-amber-text)'
        : tone === 'red'
          ? 'var(--accent-red-text)'
          : 'var(--text-primary)';
  return (
    <div>
      <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
      <div className="font-mono-tabular mt-1 text-base font-semibold" style={{ color }}>
        {value}
      </div>
    </div>
  );
}
