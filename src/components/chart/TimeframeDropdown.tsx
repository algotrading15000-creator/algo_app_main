import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { ALL_TIMEFRAMES, type Timeframe } from '../../shared/types.ts';
import { formatTimeframeLabel } from '../../shared/time.ts';

interface TimeframeItem {
  value: Timeframe;
  label: string;
}

interface TimeframeGroup {
  label: string;
  items: TimeframeItem[];
}

export const TIMEFRAME_GROUPS: TimeframeGroup[] = [
  {
    label: 'Minutes',
    items: (['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'] as Timeframe[]).map((tf) => ({
      value: tf,
      label: formatTimeframeLabel(tf),
    })),
  },
  {
    label: 'Hours',
    items: (['1h', '2h', '3h', '4h'] as Timeframe[]).map((tf) => ({
      value: tf,
      label: formatTimeframeLabel(tf),
    })),
  },
  {
    label: 'Days',
    items: (['1d', '2d', '3d', '5d', '10d', '15d', '30d'] as Timeframe[]).map((tf) => ({
      value: tf,
      label: formatTimeframeLabel(tf),
    })),
  },
];

const FLAT_ITEMS: TimeframeItem[] = TIMEFRAME_GROUPS.flatMap((g) => g.items);

const MENU_WIDTH = 160;
const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;
const PREFERRED_MAX_HEIGHT = 420;

interface MenuPosition {
  top: number;
  left: number;
  maxHeight: number;
}

function safeFormatLabel(value: string): string {
  if (typeof value !== 'string' || !value.trim()) return '—';
  if (ALL_TIMEFRAMES.includes(value as Timeframe)) {
    return formatTimeframeLabel(value as Timeframe);
  }
  return value;
}

function findSelectedIndex(value: string): number {
  const idx = FLAT_ITEMS.findIndex((item) => item.value === value);
  return idx >= 0 ? idx : 0;
}

interface TimeframeDropdownProps {
  value: Timeframe;
  onChange: (tf: Timeframe) => void;
  /** True when the current timeframe is NOT one of the 4 quick buttons, so the trigger itself shows selected emphasis. */
  highlightTrigger?: boolean;
}

export function TimeframeDropdown({
  value,
  onChange,
  highlightTrigger = false,
}: TimeframeDropdownProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => findSelectedIndex(value));
  const [menuPos, setMenuPos] = useState<MenuPosition>({
    top: 0,
    left: 0,
    maxHeight: PREFERRED_MAX_HEIGHT,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const isKnownValue = useMemo(
    () => typeof value === 'string' && ALL_TIMEFRAMES.includes(value),
    [value]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    const spaceBelow = Math.max(0, vh - rect.bottom - MENU_GAP - VIEWPORT_MARGIN);
    const spaceAbove = Math.max(0, rect.top - MENU_GAP - VIEWPORT_MARGIN);
    const maxAllowed = Math.min(Math.round(vh * 0.7), PREFERRED_MAX_HEIGHT);

    const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(
      120,
      Math.min(maxAllowed, openAbove ? spaceAbove : spaceBelow)
    );

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, vw - MENU_WIDTH - VIEWPORT_MARGIN)
    );
    const top = openAbove
      ? Math.max(VIEWPORT_MARGIN, rect.top - MENU_GAP - maxHeight)
      : rect.bottom + MENU_GAP;

    setMenuPos({ top, left, maxHeight });
  }, []);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const selectItem = useCallback(
    (item: TimeframeItem) => {
      onChange(item.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [onChange]
  );

  // Sync active highlight & compute fixed portal position immediately on open
  useLayoutEffect(() => {
    if (!open) return;
    setActiveIndex(findSelectedIndex(value));
    updatePosition();
  }, [open, value, updatePosition]);

  // Keep portal anchored on resize / scroll (including horizontal toolbar scroll)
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

  // Close only on pointerdown outside BOTH trigger button and portal menu
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, closeMenu]);

  // Keyboard navigation while open (capture phase so Enter never toggles trigger and Esc stays scoped)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev + 1) % FLAT_ITEMS.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev - 1 + FLAT_ITEMS.length) % FLAT_ITEMS.length);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(0);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(FLAT_ITEMS.length - 1);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const item = FLAT_ITEMS[activeIndexRef.current];
        if (item) {
          selectItem(item);
        } else {
          closeMenu(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, closeMenu, selectItem]);

  // Ensure keyboard-highlighted option stays scrolled into view
  useEffect(() => {
    if (!open || !menuRef.current) return;
    const el = menuRef.current.querySelector<HTMLButtonElement>(
      `[data-tf-index="${activeIndex}"]`
    );
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  const activeItem = FLAT_ITEMS[activeIndex];

  const menuPortal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label="Timeframes"
            aria-activedescendant={activeItem ? `tf-option-${activeItem.value}` : undefined}
            className="overflow-y-auto rounded-lg border py-1.5 shadow-2xl"
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: MENU_WIDTH,
              maxHeight: menuPos.maxHeight,
              zIndex: 1000,
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {TIMEFRAME_GROUPS.map((group, gi) => (
              <div key={group.label} role="group" aria-label={group.label}>
                {gi > 0 && (
                  <div
                    className="my-1 h-px"
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                  />
                )}
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const flatIndex = FLAT_ITEMS.findIndex((f) => f.value === item.value);
                  const selected = isKnownValue && item.value === value;
                  const focused = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.value}
                      id={`tf-option-${item.value}`}
                      data-tf-index={flatIndex}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => selectItem(item)}
                      className="font-mono-tabular flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left text-xs font-medium transition-colors"
                      style={{
                        background: selected
                          ? 'var(--green-gradient)'
                          : focused
                            ? 'var(--bg-panel)'
                            : 'transparent',
                        color: selected ? 'var(--text-on-accent)' : 'var(--text-primary)',
                        outline:
                          focused && !selected ? '1px solid var(--border-subtle)' : 'none',
                        outlineOffset: '-1px',
                      }}
                    >
                      <span>{item.label}</span>
                      {selected && <span className="text-[10px] font-bold">✓</span>}
                    </button>
                  );
                })}
              </div>
            ))}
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
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Timeframe ${safeFormatLabel(value)}`}
        title="All timeframes"
        className="font-mono-tabular flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 text-xs font-semibold transition-all hover:brightness-105"
        style={{
          background: highlightTrigger
            ? 'var(--green-gradient)'
            : open
              ? 'var(--bg-elevated)'
              : 'var(--bg-input)',
          borderColor:
            open || highlightTrigger ? 'var(--accent-green-hover)' : 'var(--border-subtle)',
          color: highlightTrigger ? 'var(--text-on-accent)' : 'var(--text-primary)',
          boxShadow: open ? 'var(--green-glow)' : 'none',
        }}
      >
        <span>{safeFormatLabel(value)}</span>
        <ChevronDown
          className="h-3.5 w-3.5"
          style={{
            color: highlightTrigger ? 'var(--text-on-accent)' : 'var(--text-muted)',
          }}
        />
      </button>
      {menuPortal}
    </div>
  );
}

