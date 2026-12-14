import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Layers, X } from 'lucide-react';
import type { StrategyRegistryItem } from '../../shared/types.ts';
import { api } from '../../lib/api.ts';

const POPOVER_WIDTH = 320;
const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;

interface PopoverPosition {
  top: number;
  left: number;
  maxHeight: number;
}

interface StrategyPopoverProps {
  overlaysVisible: boolean;
  onToggleGlobalOverlays: (visible: boolean) => void;
  overlayCounts: { zones: number; markers: number; lines: number };
}

export function StrategyPopover({
  overlaysVisible,
  onToggleGlobalOverlays,
  overlayCounts,
}: StrategyPopoverProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [strategies, setStrategies] = useState<StrategyRegistryItem[]>([]);
  const [readmeOpen, setReadmeOpen] = useState(false);
  const [readmeContent, setReadmeContent] = useState<string | null>(null);
  const [popoverPos, setPopoverPos] = useState<PopoverPosition>({
    top: 0,
    left: 0,
    maxHeight: 420,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    const spaceBelow = Math.max(120, vh - rect.bottom - POPOVER_GAP - VIEWPORT_MARGIN);
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, vw - POPOVER_WIDTH - VIEWPORT_MARGIN)
    );
    setPopoverPos({
      top: rect.bottom + POPOVER_GAP,
      left,
      maxHeight: Math.min(Math.round(vh * 0.75), spaceBelow),
    });
  }, []);

  const closePopover = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getStrategies()
      .then((res) => {
        if (!cancelled) setStrategies(res.strategies);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => updatePosition();
    const onScroll = () => updatePosition();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closePopover(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopover(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, closePopover]);

  const handleToggle = async (
    item: StrategyRegistryItem,
    field: 'enabled' | 'showOverlays',
    nextVal: boolean
  ) => {
    setError(null);
    // Optimistic update synced to SQLite
    setStrategies((prev) =>
      prev.map((s) => (s.id === item.id ? { ...s, [field]: nextVal } : s))
    );
    try {
      const res = await api.updateStrategyPref(item.id, { [field]: nextVal });
      setStrategies((prev) =>
        prev.map((s) => (s.id === item.id ? res.strategy : s))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStrategies((prev) =>
        prev.map((s) => (s.id === item.id ? item : s))
      );
    }
  };

  const handleOpenReadme = async () => {
    if (readmeOpen) {
      setReadmeOpen(false);
      return;
    }
    setReadmeOpen(true);
    if (readmeContent !== null) return;
    try {
      const res = await api.getStrategyTemplateReadme();
      setReadmeContent(res.content);
    } catch {
      setReadmeContent('Unable to read src/strategies/_template/README.md.');
    }
  };

  const popoverPortal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Strategies"
            className="overflow-y-auto rounded-lg border p-3.5 shadow-2xl"
            style={{
              position: 'fixed',
              top: popoverPos.top,
              left: popoverPos.left,
              width: POPOVER_WIDTH,
              maxHeight: popoverPos.maxHeight,
              zIndex: 1000,
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Strategies
              </div>
              <button
                type="button"
                onClick={() => closePopover(true)}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                aria-label="Close strategy popover"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

          {error && (
            <div
              className="mt-2 rounded border px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor: 'var(--tv-down-soft)',
                borderColor: 'var(--tv-down)',
                color: 'var(--tv-down)',
              }}
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-5 text-center text-xs text-[var(--text-muted)]">
              Scanning strategy registry...
            </div>
          ) : strategies.length === 0 ? (
            <div
              className="mt-3 rounded-md border p-3 text-xs leading-relaxed text-[var(--text-secondary)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <p>
                No strategies installed yet. Add a folder under{' '}
                <code className="font-mono text-[11px] text-[var(--text-primary)]">
                  src/strategies
                </code>{' '}
                to see it here.
              </p>
              <button
                type="button"
                onClick={handleOpenReadme}
                className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium transition-opacity hover:opacity-85"
                style={{ color: 'var(--accent-green-text)' }}
              >
                <BookOpen className="h-3.5 w-3.5" />
                {readmeOpen ? 'Hide template README' : 'Open template README'}
              </button>

              {readmeOpen && (
                <pre
                  className="font-mono mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded border p-2 text-[10px] leading-relaxed text-[var(--text-muted)]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {readmeContent ?? 'Loading...'}
                </pre>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {strategies.map((s) => (
                <div
                  key={s.id}
                  className="rounded-md border p-2.5"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {s.name}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">
                    {s.folder}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3 text-[11px]">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) => handleToggle(s, 'enabled', e.target.checked)}
                        className="accent-[var(--accent-green)]"
                      />
                      Enable
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={s.showOverlays}
                        onChange={(e) =>
                          handleToggle(s, 'showOverlays', e.target.checked)
                        }
                        className="accent-[var(--accent-green)]"
                      />
                      Show overlays
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Overlay layer visibility footer */}
          <div
            className="mt-3 flex items-center justify-between border-t pt-2.5 text-[11px]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={overlaysVisible}
                onChange={(e) => onToggleGlobalOverlays(e.target.checked)}
                className="accent-[var(--accent-green)]"
              />
              Overlay layer visible
            </label>
            <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
              {overlayCounts.zones}z · {overlayCounts.markers}m · {overlayCounts.lines}l
            </span>
          </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-all"
        style={{
          background: open ? 'var(--green-gradient)' : 'var(--bg-input)',
          borderColor: open ? 'var(--accent-green-hover)' : 'var(--border-subtle)',
          color: open ? 'var(--text-on-accent)' : 'var(--text-primary)',
          boxShadow: open ? 'var(--green-glow)' : 'none',
        }}
      >
        <Layers
          className="h-3.5 w-3.5"
          style={{ color: open ? 'var(--text-on-accent)' : 'var(--accent-green-text)' }}
        />
        <span>Strategy</span>
      </button>
      {popoverPortal}
    </div>
  );
}
