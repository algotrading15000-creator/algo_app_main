import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, Mail, RefreshCw, Send } from 'lucide-react';
import type { ReportsStatusResponse } from '../shared/paperTypes.ts';
import {
  formatClockString12h,
  formatDateKeyIST,
  formatDateTimeIST,
} from '../shared/format.ts';
import { api } from '../lib/api.ts';

export function ReportsScreen() {
  const [status, setStatus] = useState<ReportsStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadReports = useCallback(async () => {
    try {
      const res = await api.getReportsStatus();
      setStatus(res);
    } catch (err) {
      setMessage({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleGenerate = async (dateIst?: string) => {
    const key = dateIst ? `regen-${dateIst}` : 'gen-today';
    setBusyKey(key);
    setMessage(null);
    try {
      const res = dateIst ? await api.regenerateReport(dateIst) : await api.generateReport();
      setMessage({ type: 'ok', text: `Generated ${res.report.fileName}.` });
      await loadReports();
    } catch (err) {
      setMessage({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleResend = async (dateIst: string) => {
    setBusyKey(`send-${dateIst}`);
    setMessage(null);
    try {
      const res = await api.resendReport(dateIst);
      setMessage({
        type: res.reason ? 'err' : 'ok',
        text: res.reason || `Emailed ${res.entry.fileName} successfully.`,
      });
      await loadReports();
    } catch (err) {
      setMessage({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Daily PDF Reports
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Saved in <code className="font-mono text-[var(--text-secondary)]">./data/reports</code>{' '}
            · Scheduled daily (trading days only) at{' '}
            <span className="font-mono-tabular font-semibold text-[var(--text-secondary)]">
              {status ? formatClockString12h(status.scheduledSendTimeIst) : '3:45 PM'} IST
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={busyKey === 'gen-today'}
          onClick={() => handleGenerate()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
        >
          <FileText className="h-3.5 w-3.5" />
          {busyKey === 'gen-today' ? 'Generating...' : "Generate Today's PDF"}
        </button>
      </div>

      {status?.missedReportToday && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'var(--accent-amber)',
            color: 'var(--accent-amber-text)',
          }}
        >
          <span>
            Today&apos;s report ({formatDateKeyIST(status.todayDateIst)}) has not been emailed yet
            past the scheduled time ({formatClockString12h(status.scheduledSendTimeIst)} IST).
          </span>
          <button
            type="button"
            disabled={busyKey === `send-${status.todayDateIst}`}
            onClick={() => handleResend(status.todayDateIst)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold"
            style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
          >
            <Send className="h-3.5 w-3.5" />
            Send today&apos;s report now
          </button>
        </div>
      )}

      {message && (
        <div
          className="rounded-md border px-4 py-2.5 text-xs"
          style={{
            backgroundColor:
              message.type === 'ok' ? 'var(--accent-green-soft)' : 'var(--tv-down-soft)',
            borderColor: message.type === 'ok' ? 'var(--accent-green)' : 'var(--tv-down)',
            color: message.type === 'ok' ? 'var(--accent-green-text)' : 'var(--tv-down)',
          }}
        >
          {message.text}
        </div>
      )}

      <div
        className="overflow-hidden rounded-lg border"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {loading ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">Loading reports...</div>
        ) : !status || status.reports.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            No PDF reports generated yet. Click &ldquo;Generate Today&apos;s PDF&rdquo; above to
            create one.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr
                  className="border-b text-[11px] text-[var(--text-muted)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <th className="px-4 py-2.5">Report Date</th>
                  <th className="px-4 py-2.5">File</th>
                  <th className="px-4 py-2.5">Generated (IST)</th>
                  <th className="px-4 py-2.5">Email Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {status.reports.map((r) => (
                  <tr
                    key={r.dateIst}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                      {formatDateKeyIST(r.dateIst)}
                    </td>
                    <td className="font-mono-tabular px-4 py-3 text-[var(--text-secondary)]">
                      {r.fileName}
                    </td>
                    <td className="font-mono-tabular px-4 py-3 whitespace-nowrap text-[var(--text-secondary)]">
                      {formatDateTimeIST(r.generatedAtUtc)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="font-semibold uppercase"
                        style={{
                          color:
                            r.sendStatus === 'sent'
                              ? 'var(--tv-up)'
                              : r.sendStatus === 'failed'
                                ? 'var(--tv-down)'
                                : 'var(--text-muted)',
                        }}
                      >
                        {r.sendStatus}
                      </span>
                      {r.sentAtUtc && (
                        <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          {formatDateTimeIST(r.sentAtUtc)}
                        </div>
                      )}
                      {r.sendError && (
                        <div className="max-w-xs text-[10px] text-[var(--tv-down)]">
                          {r.sendError}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        {r.fileExists && (
                          <a
                            href={`/api/reports/${encodeURIComponent(r.dateIst)}/download`}
                            download={r.fileName}
                            className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <Download className="h-3 w-3" />
                            Download
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={busyKey === `regen-${r.dateIst}`}
                          onClick={() => handleGenerate(r.dateIst)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <RefreshCw className="h-3 w-3" />
                          Regenerate
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `send-${r.dateIst}`}
                          onClick={() => handleResend(r.dateIst)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <Mail className="h-3 w-3" />
                          Resend
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Paper trading simulation. Not real trades. Resend credentials live strictly in server-side{' '}
        <code className="font-mono">.env</code> (<code>RESEND_API_KEY</code> and{' '}
        <code>REPORT_FROM_EMAIL</code>).
      </p>
    </div>
  );
}
