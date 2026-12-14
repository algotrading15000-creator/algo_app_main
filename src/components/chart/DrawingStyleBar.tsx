import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  DEFAULT_FIB_LEVELS,
  DRAWING_COLORS,
  type DrawingLineStyle,
  type DrawingRecord,
  type FibLevel,
} from '../../shared/drawingTypes.ts';

interface DrawingStyleBarProps {
  drawing: DrawingRecord;
  onUpdate: (patch: Partial<DrawingRecord>) => void;
  onDelete: () => void;
}

export function DrawingStyleBar({
  drawing,
  onUpdate,
  onDelete,
}: DrawingStyleBarProps) {
  const [fibOpen, setFibOpen] = useState(false);

  const updateStyle = (stylePatch: Partial<DrawingRecord['style']>) => {
    onUpdate({
      style: { ...drawing.style, ...stylePatch },
      updatedAtUtc: Date.now(),
    });
  };

  const fibLevels: FibLevel[] = drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS.map((l) => ({ ...l }));

  return (
    <div
      className="relative flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5 shadow-xl"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Stroke color swatches */}
      <div className="flex items-center gap-1">
        {DRAWING_COLORS.map((hex) => {
          const active = drawing.style.color.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              title={hex}
              onClick={() => updateStyle({ color: hex })}
              className="h-4 w-4 rounded-sm border transition-transform hover:scale-110"
              style={{
                backgroundColor: hex,
                borderColor: active ? '#ffffff' : 'rgba(255,255,255,0.18)',
              }}
            />
          );
        })}
        <input
          type="color"
          value={drawing.style.color}
          onChange={(e) => updateStyle({ color: e.target.value })}
          title="Custom colour"
          className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
        />
      </div>

      <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

      {/* Line width */}
      <select
        value={drawing.style.lineWidth}
        onChange={(e) => updateStyle({ lineWidth: Number(e.target.value) })}
        title="Line width"
        className="font-mono-tabular rounded border px-1.5 py-0.5 text-[11px] outline-none"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        {[1, 2, 3, 4].map((w) => (
          <option key={w} value={w}>
            {w}px
          </option>
        ))}
      </select>

      {/* Line style */}
      <select
        value={drawing.style.lineStyle}
        onChange={(e) => updateStyle({ lineStyle: e.target.value as DrawingLineStyle })}
        title="Line style"
        className="rounded border px-1.5 py-0.5 text-[11px] outline-none"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>

      {/* Rectangle fill color + opacity */}
      {drawing.type === 'rectangle' && (
        <>
          <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
          <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            Fill
            <input
              type="color"
              value={drawing.style.fillColor ?? drawing.style.color}
              onChange={(e) => updateStyle({ fillColor: e.target.value })}
              className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
            />
          </label>
          <label className="font-mono-tabular flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <input
              type="range"
              min={0}
              max={0.7}
              step={0.05}
              value={drawing.style.fillOpacity ?? 0.14}
              onChange={(e) => updateStyle({ fillOpacity: Number(e.target.value) })}
              className="w-14 accent-[var(--accent-green)]"
            />
            {Math.round((drawing.style.fillOpacity ?? 0.14) * 100)}%
          </label>
        </>
      )}

      {/* Fibonacci level editor toggle */}
      {drawing.type === 'fib_retracement' && (
        <>
          <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
          <button
            type="button"
            onClick={() => setFibOpen((v) => !v)}
            className="rounded border px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-panel)]"
            style={{
              background: fibOpen ? 'var(--green-gradient)' : 'var(--bg-input)',
              borderColor: fibOpen ? 'var(--accent-green-hover)' : 'var(--border-subtle)',
              color: fibOpen ? 'var(--text-on-accent)' : 'var(--text-primary)',
            }}
          >
            Levels
          </button>
          {fibOpen && (
            <div
              className="absolute left-0 top-[calc(100%+6px)] z-50 w-56 rounded-md border p-2.5 shadow-2xl"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="mb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                Fibonacci Levels
              </div>
              <div className="space-y-1.5">
                {fibLevels.map((lvl, idx) => (
                  <label
                    key={lvl.level}
                    className="flex items-center justify-between gap-2 text-xs text-[var(--text-primary)]"
                  >
                    <span className="font-mono-tabular flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={lvl.enabled}
                        onChange={(e) => {
                          const next = fibLevels.map((item, i) =>
                            i === idx ? { ...item, enabled: e.target.checked } : item
                          );
                          updateStyle({ fibLevels: next });
                        }}
                        className="accent-[var(--accent-green)]"
                      />
                      {lvl.level}
                    </span>
                    <input
                      type="color"
                      value={lvl.color}
                      onChange={(e) => {
                        const next = fibLevels.map((item, i) =>
                          i === idx ? { ...item, color: e.target.value } : item
                        );
                        updateStyle({ fibLevels: next });
                      }}
                      className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Text label inline editor */}
      {drawing.type === 'text' && (
        <>
          <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
          <input
            type="text"
            value={drawing.text ?? ''}
            onChange={(e) => onUpdate({ text: e.target.value, updatedAtUtc: Date.now() })}
            placeholder="Label text..."
            className="w-36 rounded border px-2 py-0.5 text-xs outline-none focus:border-[var(--accent-green)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </>
      )}

      <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

      <button
        type="button"
        onClick={onDelete}
        title="Delete selected drawing (Delete)"
        className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-panel)] hover:text-[var(--tv-down)]"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
