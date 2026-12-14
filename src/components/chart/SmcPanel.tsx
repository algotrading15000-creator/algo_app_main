import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Layers, Table2 } from 'lucide-react';
import type {
  SmcEngineConfig,
  SmcVisibilityOptions,
} from '../../smc-core/types.ts';
import { DEFAULT_SMC_CONFIG } from '../../smc-core/types.ts';

interface SmcPanelProps {
  visibility: SmcVisibilityOptions;
  onChangeVisibility: (next: SmcVisibilityOptions) => void;
  config: Omit<SmcEngineConfig, 'timeframe'>;
  onChangeConfig: (next: Omit<SmcEngineConfig, 'timeframe'>) => void;
  detectionCount: number;
  skippedPartialSessionDate: string | null;
  onOpenVerification: () => void;
}

export function SmcPanel({
  visibility,
  onChangeVisibility,
  config,
  onChangeConfig,
  detectionCount,
  skippedPartialSessionDate,
  onOpenVerification,
}: SmcPanelProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 44, left: 16 });

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const panelWidth = 310;
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - panelWidth - 8)
    );
    setCoords({ top: Math.round(rect.bottom + 6), left: Math.round(left) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (triggerRef.current?.contains(target) || panelRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const anyVisible =
    visibility.swings ||
    visibility.bos ||
    visibility.initialAndOppositeBreaks ||
    visibility.sessionLines ||
    visibility.confirmationConnectors;

  const setNumField = (
    raw: string,
    min: number,
    max: number,
    fallback: number
  ): number => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="smc-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded px-2 text-xs font-semibold transition-colors"
        style={{
          background: open || anyVisible ? 'var(--bg-elevated)' : 'transparent',
          color: anyVisible ? 'var(--accent-green-text)' : 'var(--text-primary)',
          border: `1px solid ${open || anyVisible ? 'var(--border-strong)' : 'transparent'}`,
        }}
        title="Smart Money Concepts structure overlays & settings"
      >
        <Layers className="h-3.5 w-3.5" />
        <span>SMC</span>
        <ChevronDown className="h-3 w-3 opacity-80" />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="SMC Structure Settings"
            data-testid="smc-panel"
            className="fixed z-[9999] w-[310px] rounded-md border p-3 text-xs shadow-2xl"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
              maxHeight: 'calc(100vh - 64px)',
              overflowY: 'auto',
            }}
          >
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <div className="font-semibold text-[var(--text-primary)]">Structure Analysis (SMC)</div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  Fractal swings &amp; BOS · {detectionCount} event(s)
                </div>
              </div>
              <button
                type="button"
                onClick={() => onChangeConfig({ ...DEFAULT_SMC_CONFIG, swings: { ...DEFAULT_SMC_CONFIG.swings }, bos: { ...DEFAULT_SMC_CONFIG.bos } })}
                className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                Reset
              </button>
            </div>

            {skippedPartialSessionDate && (
              <div
                className="mt-2 rounded border px-2 py-1.5 text-[10px]"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                Skipped partial opening session ({skippedPartialSessionDate}); started at next 9:15 AM IST open.
              </div>
            )}

            {/* Visibility toggles */}
            <div className="mt-2.5 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Visible layers
              </div>
              {(
                [
                  ['swings', 'Swing labels (HH, HL, LH, LL, EQ)'],
                  ['bos', 'BOS'],
                  ['initialAndOppositeBreaks', 'Initial and opposite breaks'],
                  ['sessionLines', 'Session lines'],
                  ['confirmationConnectors', 'Swing confirmation connectors'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--bg-elevated)]"
                >
                  <input
                    type="checkbox"
                    checked={visibility[key]}
                    onChange={(e) =>
                      onChangeVisibility({ ...visibility, [key]: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#10b981]"
                  />
                  <span className="text-[11px] text-[var(--text-primary)]">{label}</span>
                </label>
              ))}
            </div>

            {/* Editable detector params */}
            <div
              className="mt-3 space-y-2 border-t pt-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Parameters
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="block text-[10px] text-[var(--text-muted)]">Left bars (L, 1–20)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={config.swings.leftBars}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        swings: {
                          ...config.swings,
                          leftBars: Math.round(setNumField(e.target.value, 1, 20, 2)),
                        },
                      })
                    }
                    className="font-mono-tabular w-full rounded border px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[10px] text-[var(--text-muted)]">Right bars (R, 1–20)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={config.swings.rightBars}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        swings: {
                          ...config.swings,
                          rightBars: Math.round(setNumField(e.target.value, 1, 20, 2)),
                        },
                      })
                    }
                    className="font-mono-tabular w-full rounded border px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="block text-[10px] text-[var(--text-muted)]">Equality tol. (pts)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={config.swings.equalityTolerancePoints}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        swings: {
                          ...config.swings,
                          equalityTolerancePoints: setNumField(e.target.value, 0, 100000, 0),
                        },
                      })
                    }
                    className="font-mono-tabular w-full rounded border px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>

                <label className="space-y-1">
                  <span className="block text-[10px] text-[var(--text-muted)]">Min break dist. (pts)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={config.bos.minBreakDistance}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        bos: {
                          ...config.bos,
                          minBreakDistance: setNumField(e.target.value, 0, 100000, 0),
                        },
                      })
                    }
                    className="font-mono-tabular w-full rounded border px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--bg-elevated)]">
                <input
                  type="checkbox"
                  checked={config.swings.allowSessionStartEdge}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      swings: { ...config.swings, allowSessionStartEdge: e.target.checked },
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#10b981]"
                />
                <span className="text-[11px]">Allow swings at session start</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--bg-elevated)]">
                <input
                  type="checkbox"
                  checked={config.resetEachSession}
                  onChange={(e) =>
                    onChangeConfig({ ...config, resetEachSession: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-[#10b981]"
                />
                <span className="text-[11px]">Reset structure each session</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--bg-elevated)]">
                <input
                  type="checkbox"
                  checked={config.bos.breakByWick}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      bos: { ...config.bos, breakByWick: e.target.checked },
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#10b981]"
                />
                <span className="text-[11px]">Break by wick (off = close)</span>
              </label>
            </div>

            <div className="mt-3 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                data-testid="open-smc-verification"
                onClick={() => {
                  setOpen(false);
                  onOpenVerification();
                }}
                className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-95"
                style={{
                  background: 'var(--green-gradient)',
                  color: 'var(--text-on-accent)',
                }}
              >
                <Table2 className="h-3.5 w-3.5" />
                Verification &amp; CSV Tools
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
