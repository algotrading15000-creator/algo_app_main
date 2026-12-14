import { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Mail, RotateCcw, Save, Send, ShieldAlert, Trash2 } from 'lucide-react';
import type { HealthStatus } from '../shared/types.ts';
import type {
  ChargeChangeHistoryEntry,
  ChargeConfig,
  ChargePresetId,
  CircuitBreakerSettings,
  EmailSettings,
  ExecutionSettings,
  RiskSettings,
  SegmentChargeRates,
  TradeSegment,
} from '../shared/paperTypes.ts';
import {
  applyChargePreset,
  computeRoundTripPreview,
  resetSegmentToPreset,
} from '../shared/charges.ts';
import {
  formatDateTimeIST,
  formatINR,
  formatNumberIN,
  formatSignedINR,
  pnlColorVar,
} from '../shared/format.ts';
import { api } from '../lib/api.ts';

interface SettingsScreenProps {
  health: HealthStatus | null;
}

const LAST_TF_STORAGE_KEY = 'algoquant_last_tf_by_instrument_v1';

const SEGMENTS: { id: TradeSegment; label: string }[] = [
  { id: 'EQUITY_INTRADAY', label: 'Equity Intraday' },
  { id: 'EQUITY_DELIVERY', label: 'Equity Delivery' },
  { id: 'FUTURES', label: 'Futures' },
  { id: 'OPTIONS', label: 'Options' },
];

const RATE_FIELDS: { key: keyof SegmentChargeRates; label: string; suffix: string }[] = [
  { key: 'brokerageFlatPerOrder', label: 'Brokerage Flat / Order', suffix: '₹' },
  { key: 'brokeragePct', label: 'Brokerage %', suffix: '%' },
  { key: 'brokerageCapPerOrder', label: 'Brokerage Cap / Order', suffix: '₹' },
  { key: 'sttCttBuyPct', label: 'STT / CTT Buy', suffix: '%' },
  { key: 'sttCttSellPct', label: 'STT / CTT Sell', suffix: '%' },
  { key: 'exchangeTxPct', label: 'Exchange Tx', suffix: '%' },
  { key: 'sebiTurnoverPct', label: 'SEBI Turnover', suffix: '%' },
  { key: 'stampDutyBuyPct', label: 'Stamp Duty Buy', suffix: '%' },
  { key: 'stampDutySellPct', label: 'Stamp Duty Sell', suffix: '%' },
  { key: 'gstPct', label: 'GST (on Brk+Exch+SEBI)', suffix: '%' },
  { key: 'otherChargesFlat', label: 'Other Flat / Order', suffix: '₹' },
  { key: 'otherChargesPct', label: 'Other %', suffix: '%' },
];

export function SettingsScreen({ health }: SettingsScreenProps) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [charges, setCharges] = useState<ChargeConfig | null>(null);
  const [chargeVersion, setChargeVersion] = useState<number>(1);
  const [chargeEffectiveFromUtc, setChargeEffectiveFromUtc] = useState<number | null>(null);
  const [chargeHistory, setChargeHistory] = useState<ChargeChangeHistoryEntry[]>([]);
  const [activeSeg, setActiveSeg] = useState<TradeSegment>('EQUITY_INTRADAY');
  const [previewBuy, setPreviewBuy] = useState('1000');
  const [previewSell, setPreviewSell] = useState('1010');
  const [previewQty, setPreviewQty] = useState('10');
  const [circuitBreaker, setCircuitBreaker] = useState<CircuitBreakerSettings | null>(null);
  const [risk, setRisk] = useState<RiskSettings | null>(null);
  const [execution, setExecution] = useState<ExecutionSettings | null>(null);
  const [email, setEmail] = useState<EmailSettings | null>(null);
  const [recipientsText, setRecipientsText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const [bundle, histRes] = await Promise.all([
        api.getPaperSettings(),
        typeof api.getChargeHistory === 'function'
          ? api.getChargeHistory()
          : Promise.resolve({ versions: [], history: [] }),
      ]);
      setCharges(bundle.charges);
      setChargeVersion(bundle.chargeVersion ?? 1);
      setChargeEffectiveFromUtc(bundle.chargeEffectiveFromUtc ?? null);
      setChargeHistory(histRes.history);
      setCircuitBreaker(bundle.circuitBreaker ?? null);
      setRisk(bundle.risk);
      setExecution(bundle.execution);
      setEmail(bundle.email);
      setRecipientsText(bundle.email.recipients.join(', '));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const preview = useMemo(() => {
    if (!charges) return null;
    const buyPrice = Math.max(0, Number(previewBuy) || 0);
    const sellPrice = Math.max(0, Number(previewSell) || 0);
    const quantityUnits = Math.max(0, Number(previewQty) || 0);
    return computeRoundTripPreview({
      config: charges,
      segment: activeSeg,
      buyPrice,
      sellPrice,
      quantityUnits,
    });
  }, [charges, activeSeg, previewBuy, previewSell, previewQty]);

  const showOk = (text: string) => {
    setError(null);
    setMessage(text);
  };
  const showErr = (text: string) => {
    setMessage(null);
    setError(text);
  };

  const handlePreset = (preset: ChargePresetId) => {
    if (!charges) return;
    setCharges(applyChargePreset(charges, preset));
  };

  const handleResetSegment = () => {
    if (!charges) return;
    setCharges(resetSegmentToPreset(charges, activeSeg, 'ZERO'));
    showOk(`Reset ${activeSeg.replace(/_/g, ' ')} fields to zero placeholder preset (unsaved).`);
  };

  const updateRateField = (key: keyof SegmentChargeRates, raw: string) => {
    if (!charges) return;
    const val = Number(raw);
    setCharges({
      ...charges,
      preset: 'CUSTOM',
      segments: {
        ...charges.segments,
        [activeSeg]: {
          ...charges.segments[activeSeg],
          [key]: Number.isFinite(val) && val >= 0 ? val : 0,
        },
      },
    });
  };

  const saveCharges = async () => {
    if (!charges) return;
    setBusy('charges');
    try {
      const res = await api.saveChargeConfig(charges, 'User');
      setCharges(res.charges);
      setChargeVersion(res.chargeVersion);
      setChargeEffectiveFromUtc(res.chargeEffectiveFromUtc);
      setChargeHistory(res.history);
      showOk(
        `Saved charge version v${res.chargeVersion} (effective ${formatDateTimeIST(res.chargeEffectiveFromUtc, { includeSeconds: true, includeZone: true })}). Past trades were not recalculated.`
      );
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saveCircuitBreaker = async () => {
    if (!circuitBreaker) return;
    setBusy('cb');
    try {
      const res = await api.saveCircuitBreakerSettings(circuitBreaker);
      setCircuitBreaker(res.circuitBreaker);
      showOk('Loss circuit breaker settings saved to SQLite.');
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saveRisk = async () => {
    if (!risk) return;
    setBusy('risk');
    try {
      const res = await api.saveRiskSettings(risk);
      setRisk(res.risk);
      showOk('Risk limit settings saved.');
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saveExecution = async () => {
    if (!execution) return;
    setBusy('exec');
    try {
      const res = await api.saveExecutionSettings(execution);
      setExecution(res.execution);
      showOk('Slippage, delay, and square-off time saved.');
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const parseRecipients = () =>
    recipientsText
      .split(/[,\n;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const saveEmail = async () => {
    if (!email) return;
    setBusy('email');
    try {
      const res = await api.saveEmailSettings({
        enabled: email.enabled,
        recipients: parseRecipients(),
        sendTimeIst: email.sendTimeIst,
      });
      setEmail(res.email);
      setRecipientsText(res.email.recipients.join(', '));
      showOk('Daily report email settings saved and scheduler updated.');
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleTestEmail = async () => {
    setBusy('test-email');
    try {
      await api.sendTestEmail(parseRecipients());
      await loadSettings();
      showOk('Test email sent via Resend.');
    } catch (err) {
      await loadSettings();
      showErr((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleClearSavedTimeframes = () => {
    try {
      window.localStorage.removeItem(LAST_TF_STORAGE_KEY);
      showOk('Cleared remembered per-instrument timeframes.');
    } catch {
      showErr('Unable to access browser local storage.');
    }
  };

  const dataSource = health?.dataSource ?? 'ANGEL';

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          Settings
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Paper trading charges, risk limits, execution simulation, daily email reports, and local
          preferences. Secrets remain strictly in server-side{' '}
          <code className="font-mono text-xs text-[var(--text-primary)]">.env</code>.
        </p>
      </div>

      {message && (
        <div
          className="rounded-md border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--accent-green-soft)',
            borderColor: 'var(--accent-green)',
            color: 'var(--accent-green-text)',
          }}
        >
          {message}
        </div>
      )}
      {error && (
        <div
          className="rounded-md border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--tv-down-soft)',
            borderColor: 'var(--tv-down)',
            color: 'var(--tv-down)',
          }}
        >
          {error}
        </div>
      )}

      {/* Brokerage & Charges */}
      {charges && (
        <div
          className="space-y-4 rounded-lg border p-5"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Brokerage &amp; Statutory Charges
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Version <span className="font-mono-tabular font-semibold text-[var(--text-secondary)]">v{chargeVersion}</span>
                {chargeEffectiveFromUtc ? (
                  <> · Effective from {formatDateTimeIST(chargeEffectiveFromUtc, { includeZone: true })}</>
                ) : null}
                {' · '}Changes apply only to future trades.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResetSegment}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-input)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset to preset
              </button>
              <button
                type="button"
                disabled={busy === 'charges'}
                onClick={saveCharges}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
              >
                <Save className="h-3.5 w-3.5" />
                Save
              </button>
            </div>
          </div>

          {!charges.verified && (
            <div
              className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                borderColor: 'var(--accent-amber)',
                color: 'var(--accent-amber-text)',
              }}
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{charges.note}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {(['ZERO', 'FLAT_PER_ORDER', 'PERCENT_WITH_CAP', 'CUSTOM'] as ChargePresetId[]).map(
              (preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePreset(preset)}
                  className="cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium"
                  style={{
                    background:
                      charges.preset === preset ? 'var(--green-gradient)' : 'var(--bg-input)',
                    borderColor:
                      charges.preset === preset ? 'transparent' : 'var(--border-subtle)',
                    color:
                      charges.preset === preset
                        ? 'var(--text-on-accent)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {preset.replace(/_/g, ' ')}
                </button>
              )
            )}
          </div>

          <div className="flex flex-wrap gap-1 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
            {SEGMENTS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSeg(s.id)}
                className="cursor-pointer rounded px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor:
                    activeSeg === s.id ? 'var(--bg-elevated)' : 'transparent',
                  color:
                    activeSeg === s.id ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {RATE_FIELDS.map((f) => (
              <label key={f.key} className="block text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {f.label} ({f.suffix})
                </span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={charges.segments[activeSeg][f.key]}
                  onChange={(e) => updateRateField(f.key, e.target.value)}
                  className="font-mono-tabular mt-1 w-full rounded border px-2 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                  }}
                />
              </label>
            ))}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={charges.verified}
              onChange={(e) =>
                setCharges({
                  ...charges,
                  verified: e.target.checked,
                  note: e.target.checked
                    ? 'Verified by user against broker brokerage calculator.'
                    : "UNVERIFIED: copy from your broker's brokerage calculator",
                })
              }
            />
            <span>I have verified these rates</span>
          </label>

          {/* Live Round-Trip Preview */}
          {preview && (
            <div
              className="space-y-3 rounded-md border p-3.5"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                  Live Preview ({SEGMENTS.find((s) => s.id === activeSeg)?.label})
                </h4>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Calculated using the unsaved rates above
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <label className="text-[11px]">
                  <span className="text-[var(--text-muted)]">Buy Price (₹)</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={previewBuy}
                    onChange={(e) => setPreviewBuy(e.target.value)}
                    className="font-mono-tabular mt-1 w-full rounded border px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
                <label className="text-[11px]">
                  <span className="text-[var(--text-muted)]">Sell Price (₹)</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={previewSell}
                    onChange={(e) => setPreviewSell(e.target.value)}
                    className="font-mono-tabular mt-1 w-full rounded border px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
                <label className="text-[11px]">
                  <span className="text-[var(--text-muted)]">Quantity</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={previewQty}
                    onChange={(e) => setPreviewQty(e.target.value)}
                    className="font-mono-tabular mt-1 w-full rounded border px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="border-b text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="py-1 text-left font-medium">Component</th>
                      <th className="py-1 text-right font-medium">Buy Leg</th>
                      <th className="py-1 text-right font-medium">Sell Leg</th>
                      <th className="py-1 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono-tabular">
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">Brokerage</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.brokerage)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.brokerage)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.brokerage + preview.sell.brokerage)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">STT / CTT</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.sttCtt)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.sttCtt)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.sttCtt + preview.sell.sttCtt)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">Exchange Tx</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.exchangeTxCharge)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.exchangeTxCharge)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.exchangeTxCharge + preview.sell.exchangeTxCharge)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">SEBI Turnover</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.sebiTurnoverFee)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.sebiTurnoverFee)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.sebiTurnoverFee + preview.sell.sebiTurnoverFee)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">Stamp Duty</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.stampDuty)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.stampDuty)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.stampDuty + preview.sell.stampDuty)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">GST</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.gst)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.gst)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.gst + preview.sell.gst)}</td>
                    </tr>
                    <tr>
                      <td className="py-0.5 text-[var(--text-secondary)]">Other Charges</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.otherCharges)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.sell.otherCharges)}</td>
                      <td className="py-0.5 text-right">{formatINR(preview.buy.otherCharges + preview.sell.otherCharges)}</td>
                    </tr>
                    <tr className="border-t font-semibold" style={{ borderColor: 'var(--border-subtle)' }}>
                      <td className="pt-1.5 text-[var(--text-primary)]">Total Charges</td>
                      <td className="pt-1.5 text-right">{formatINR(preview.buy.total)}</td>
                      <td className="pt-1.5 text-right">{formatINR(preview.sell.total)}</td>
                      <td className="pt-1.5 text-right text-[var(--accent-amber-text)]">{formatINR(preview.totalCharges)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-2 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>
                  Gross P&amp;L:{' '}
                  <strong className="font-mono-tabular" style={{ color: pnlColorVar(preview.grossPnl) }}>
                    {formatSignedINR(preview.grossPnl)}
                  </strong>
                </span>
                <span>
                  Total Charges:{' '}
                  <strong className="font-mono-tabular text-[var(--accent-amber-text)]">
                    {formatINR(preview.totalCharges)}
                  </strong>
                </span>
                <span>
                  Net P&amp;L:{' '}
                  <strong className="font-mono-tabular" style={{ color: pnlColorVar(preview.netPnl) }}>
                    {formatSignedINR(preview.netPnl)}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Change History */}
          <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <History className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Change History ({chargeHistory.length})</span>
            </div>
            {chargeHistory.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)]">No charge rate edits recorded yet.</p>
            ) : (
              <div className="max-h-48 overflow-y-auto rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
                <table className="w-full text-left text-[11px]">
                  <thead style={{ backgroundColor: 'var(--bg-elevated)' }}>
                    <tr className="text-[var(--text-muted)]">
                      <th className="px-2 py-1.5 font-medium">When (IST)</th>
                      <th className="px-2 py-1.5 font-medium">Who</th>
                      <th className="px-2 py-1.5 font-medium">Segment / Field</th>
                      <th className="px-2 py-1.5 text-right font-medium">Old</th>
                      <th className="px-2 py-1.5 text-right font-medium">New</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chargeHistory.map((h) => (
                      <tr key={h.id} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                        <td className="font-mono-tabular px-2 py-1 whitespace-nowrap text-[var(--text-secondary)]">
                          {formatDateTimeIST(h.changedAtUtc)}
                        </td>
                        <td className="px-2 py-1 text-[var(--text-primary)]">{h.changedBy}</td>
                        <td className="px-2 py-1 text-[var(--text-secondary)]">
                          {h.segment} · <span className="font-mono">{h.field}</span> (v{h.version})
                        </td>
                        <td className="font-mono-tabular px-2 py-1 text-right text-[var(--text-muted)]">{h.oldValue}</td>
                        <td className="font-mono-tabular px-2 py-1 text-right font-semibold text-[var(--text-primary)]">{h.newValue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Loss Circuit Breaker */}
      {circuitBreaker && (
        <div
          className="space-y-4 rounded-lg border p-5"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Loss Circuit Breaker
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Losing trade = closed round trip with net P&amp;L after all charges &lt; 0. Exits and
                kill switch are never blocked.
              </p>
            </div>
            <button
              type="button"
              disabled={busy === 'cb'}
              onClick={saveCircuitBreaker}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
            >
              <Save className="h-3.5 w-3.5" />
              Save Circuit Breaker
            </button>
          </div>

          <div className="flex flex-wrap gap-5 text-xs text-[var(--text-secondary)]">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={circuitBreaker.enabled}
                onChange={(e) =>
                  setCircuitBreaker({ ...circuitBreaker, enabled: e.target.checked })
                }
              />
              <span className="font-medium text-[var(--text-primary)]">Enable loss circuit breaker</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={circuitBreaker.maxDailyLossesEnabled}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    maxDailyLossesEnabled: e.target.checked,
                  })
                }
              />
              <span>Lock trading after M losing trades in total today</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={circuitBreaker.autoResetNextTradingDay}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    autoResetNextTradingDay: e.target.checked,
                  })
                }
              />
              <span>Reset the lock automatically at the next trading day&apos;s open</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 md:grid-cols-5">
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Consecutive Losses (N)</span>
              <input
                type="number"
                min={1}
                max={50}
                step={1}
                value={circuitBreaker.maxConsecutiveLosses}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    maxConsecutiveLosses: Math.max(1, Number(e.target.value) || 2),
                  })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Total Daily Losses (M)</span>
              <input
                type="number"
                min={1}
                max={200}
                step={1}
                disabled={!circuitBreaker.maxDailyLossesEnabled}
                value={circuitBreaker.maxDailyLosses}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    maxDailyLosses: Math.max(1, Number(e.target.value) || 4),
                  })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none disabled:opacity-45"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Override Cooldown (min)</span>
              <input
                type="number"
                min={0}
                max={240}
                step={1}
                value={circuitBreaker.overrideCooldownMinutes}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    overrideCooldownMinutes: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Max Overrides / Day</span>
              <input
                type="number"
                min={0}
                max={20}
                step={1}
                value={circuitBreaker.maxOverridesPerDay}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    maxOverridesPerDay: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Re-lock After X Losses</span>
              <input
                type="number"
                min={1}
                max={20}
                step={1}
                value={circuitBreaker.postOverrideLossLimit}
                onChange={(e) =>
                  setCircuitBreaker({
                    ...circuitBreaker,
                    postOverrideLossLimit: Math.max(1, Number(e.target.value) || 1),
                  })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>

          {circuitBreaker.overrideCooldownMinutes === 0 && (
            <div
              className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                borderColor: 'var(--accent-amber)',
                color: 'var(--accent-amber-text)',
              }}
            >
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                Warning: Override cooldown is 0 minutes. You will be able to override a lock
                immediately without a cooling-off pause.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Risk Limits */}
      {risk && (
        <div
          className="space-y-4 rounded-lg border p-5"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Risk Limits</h3>
            <button
              type="button"
              disabled={busy === 'risk'}
              onClick={saveRisk}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
            >
              <Save className="h-3.5 w-3.5" />
              Save Risk
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Default Capital (₹)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={risk.defaultStartingCapital}
                onChange={(e) =>
                  setRisk({ ...risk, defaultStartingCapital: Number(e.target.value) || 100000 })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Max Open Positions</span>
              <input
                type="number"
                min={1}
                step={1}
                value={risk.maxOpenPositions}
                onChange={(e) =>
                  setRisk({ ...risk, maxOpenPositions: Number(e.target.value) || 1 })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={0}
                step={100}
                value={risk.maxDailyLoss}
                onChange={(e) => setRisk({ ...risk, maxDailyLoss: Number(e.target.value) || 0 })}
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Futures Margin (%)</span>
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                value={risk.futuresMarginPct}
                onChange={(e) =>
                  setRisk({ ...risk, futuresMarginPct: Number(e.target.value) || 15 })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>
        </div>
      )}

      {/* Slippage, Delay & Auto Square-Off */}
      {execution && (
        <div
          className="space-y-4 rounded-lg border p-5"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Slippage, Fill Delay &amp; Square-Off
            </h3>
            <button
              type="button"
              disabled={busy === 'exec'}
              onClick={saveExecution}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
            >
              <Save className="h-3.5 w-3.5" />
              Save Execution
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Slippage (points)</span>
              <input
                type="number"
                min={0}
                step="any"
                value={execution.slippagePoints}
                onChange={(e) =>
                  setExecution({ ...execution, slippagePoints: Number(e.target.value) || 0 })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Market Fill Delay (ms)</span>
              <input
                type="number"
                min={0}
                max={5000}
                step={50}
                value={execution.fillDelayMs}
                onChange={(e) =>
                  setExecution({ ...execution, fillDelayMs: Number(e.target.value) || 0 })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px]">
              <span className="text-[var(--text-muted)]">Auto Square-Off Time (IST HH:mm)</span>
              <input
                type="time"
                value={execution.squareOffTimeIst}
                onChange={(e) =>
                  setExecution({ ...execution, squareOffTimeIst: e.target.value })
                }
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>
        </div>
      )}

      {/* Email & Daily PDF Report */}
      {email && (
        <div
          className="space-y-4 rounded-lg border p-5"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-[var(--accent-green-text)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Daily Report Email (Resend)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy === 'test-email'}
                onClick={handleTestEmail}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Send className="h-3.5 w-3.5" />
                Send test email
              </button>
              <button
                type="button"
                disabled={busy === 'email'}
                onClick={saveEmail}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{ background: 'var(--green-gradient)', color: 'var(--text-on-accent)' }}
              >
                <Save className="h-3.5 w-3.5" />
                Save Email
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-[11px]">
            <span
              className="rounded border px-2 py-1 font-mono-tabular"
              style={{
                borderColor: email.resendApiKeyConfigured ? 'var(--tv-up)' : 'var(--accent-amber)',
                color: email.resendApiKeyConfigured
                  ? 'var(--tv-up)'
                  : 'var(--accent-amber-text)',
              }}
            >
              RESEND_API_KEY: {email.resendApiKeyConfigured ? 'Configured' : 'Missing in .env'}
            </span>
            <span
              className="rounded border px-2 py-1 font-mono-tabular"
              style={{
                borderColor: email.fromEmailConfigured ? 'var(--tv-up)' : 'var(--accent-amber)',
                color: email.fromEmailConfigured ? 'var(--tv-up)' : 'var(--accent-amber-text)',
              }}
            >
              REPORT_FROM_EMAIL: {email.fromEmailConfigured ? 'Configured' : 'Missing in .env'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex items-center gap-2 self-end pb-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={email.enabled}
                onChange={(e) => setEmail({ ...email, enabled: e.target.checked })}
              />
              <span>Enable daily scheduled email</span>
            </label>
            <label className="text-[11px] sm:col-span-1">
              <span className="text-[var(--text-muted)]">Send Time (IST HH:mm)</span>
              <input
                type="time"
                value={email.sendTimeIst}
                onChange={(e) => setEmail({ ...email, sendTimeIst: e.target.value })}
                className="font-mono-tabular mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="text-[11px] sm:col-span-3">
              <span className="text-[var(--text-muted)]">Recipients (comma separated)</span>
              <input
                type="text"
                placeholder="you@example.com, desk@example.com"
                value={recipientsText}
                onChange={(e) => setRecipientsText(e.target.value)}
                className="mt-1 w-full rounded border px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)]">
            <span>
              Last Send Status:{' '}
              <strong
                style={{
                  color:
                    email.lastSendStatus === 'sent'
                      ? 'var(--tv-up)'
                      : email.lastSendStatus === 'failed'
                        ? 'var(--tv-down)'
                        : 'var(--text-secondary)',
                }}
              >
                {email.lastSendStatus.toUpperCase()}
              </strong>
            </span>
            {email.lastSentAtUtc && (
              <span className="font-mono-tabular">
                Last Sent: {formatDateTimeIST(email.lastSentAtUtc)}
              </span>
            )}
            {email.lastSendError && (
              <span style={{ color: 'var(--tv-down)' }}>Error: {email.lastSendError}</span>
            )}
          </div>
        </div>
      )}

      {/* Read-only data source */}
      <div
        className="rounded-lg border p-5"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Data Source</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          AlgoQuant connects exclusively to real Angel One SmartAPI market data. Simulated and mock
          data sources have been permanently removed.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
          <span
            className="font-mono-tabular rounded-md border px-3 py-1.5 font-semibold"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {dataSource} (SmartAPI)
          </span>
          {health?.dataSourceError && (
            <span style={{ color: 'var(--accent-red-text)' }}>{health.dataSourceError}</span>
          )}
        </div>
      </div>

      {/* Browser Preferences */}
      <div
        className="rounded-lg border p-5"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Chart Preferences</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Last selected timeframe is remembered per instrument locally in your browser.
        </p>
        <button
          type="button"
          onClick={handleClearSavedTimeframes}
          className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Reset remembered timeframes
        </button>
      </div>

      {/* Storage Summary */}
      <div
        className="rounded-lg border p-5"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Local Storage</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div>
            <div className="text-[var(--text-muted)]">Cached Instruments</div>
            <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
              {formatNumberIN(health?.instrumentCount ?? 0)}
            </div>
          </div>
          <div>
            <div className="text-[var(--text-muted)]">Active Session</div>
            <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
              {health?.marketOpen ? 'Open (9:15 AM – 3:30 PM IST)' : 'Closed'}
            </div>
          </div>
          <div>
            <div className="text-[var(--text-muted)]">Database</div>
            <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
              SQLite (Local)
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
