import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Rows3,
  Ruler,
  SeparatorVertical,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
  type LucideIcon,
} from 'lucide-react';
import type { DrawingToolId } from '../../shared/drawingTypes.ts';

interface ToolButtonDef {
  id: DrawingToolId;
  label: string;
  icon: LucideIcon;
}

const TOOL_GROUPS: ToolButtonDef[][] = [
  [{ id: 'cursor', label: 'Cursor (Cross)', icon: Crosshair }],
  [
    { id: 'trendline', label: 'Trend line', icon: TrendingUp },
    { id: 'ray', label: 'Ray', icon: ArrowUpRight },
    { id: 'horizontal_line', label: 'Horizontal line', icon: Minus },
    { id: 'horizontal_ray', label: 'Horizontal ray', icon: MoveHorizontal },
    { id: 'vertical_line', label: 'Vertical line', icon: SeparatorVertical },
  ],
  [
    { id: 'rectangle', label: 'Rectangle', icon: Square },
    { id: 'fib_retracement', label: 'Fibonacci retracement', icon: Rows3 },
  ],
  [
    { id: 'long_position', label: 'Long position (R:R)', icon: ArrowUpRight },
    { id: 'short_position', label: 'Short position (R:R)', icon: ArrowDownRight },
  ],
  [
    { id: 'price_range', label: 'Price range', icon: MoveVertical },
    { id: 'date_range', label: 'Date range', icon: CalendarRange },
    { id: 'date_price_range', label: 'Date & price range', icon: Ruler },
  ],
  [{ id: 'text', label: 'Text label', icon: Type }],
];

interface DrawingToolbarProps {
  activeTool: DrawingToolId;
  onSelectTool: (tool: DrawingToolId) => void;
  magnetEnabled: boolean;
  onToggleMagnet: () => void;
  locked: boolean;
  onToggleLock: () => void;
  hidden: boolean;
  onToggleHide: () => void;
  onRemoveAll: () => void;
  drawingCount: number;
}

function buttonStyle(active: boolean, defaultColor: string): React.CSSProperties {
  return {
    background: active ? 'var(--green-gradient)' : 'transparent',
    color: active ? 'var(--text-on-accent)' : defaultColor,
  };
}

export function DrawingToolbar({
  activeTool,
  onSelectTool,
  magnetEnabled,
  onToggleMagnet,
  locked,
  onToggleLock,
  hidden,
  onToggleHide,
  onRemoveAll,
  drawingCount,
}: DrawingToolbarProps) {
  return (
    <div
      className="flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r py-2"
      style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
    >
      {TOOL_GROUPS.map((group, gi) => (
        <div key={gi} className="flex w-full flex-col items-center gap-0.5">
          {gi > 0 && (
            <div
              className="my-1.5 h-px w-6"
              style={{ backgroundColor: 'var(--border-subtle)' }}
            />
          )}
          {group.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            const isShort = tool.id === 'short_position';
            const isLong = tool.id === 'long_position';
            const color = isLong ? 'var(--tv-up)' : isShort ? 'var(--tv-down)' : 'var(--text-primary)';
            return (
              <button
                key={tool.id}
                type="button"
                title={tool.label}
                aria-label={tool.label}
                onClick={() => onSelectTool(tool.id)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors"
                style={buttonStyle(active, color)}
                onMouseEnter={(e) => {
                  if (!active) e.currentTarget.style.background = 'var(--bg-elevated)';
                }}
                onMouseLeave={(e) => {
                  if (!active) e.currentTarget.style.background = 'transparent';
                }}
              >
                <Icon className="h-4 w-4" strokeWidth={1.75} />
              </button>
            );
          })}
        </div>
      ))}

      <div className="my-1.5 h-px w-6" style={{ backgroundColor: 'var(--border-subtle)' }} />

      {/* Eraser */}
      <button
        type="button"
        title="Eraser (click a drawing to delete)"
        aria-label="Eraser"
        onClick={() => onSelectTool(activeTool === 'eraser' ? 'cursor' : 'eraser')}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors"
        style={buttonStyle(activeTool === 'eraser', 'var(--text-primary)')}
        onMouseEnter={(e) => {
          if (activeTool !== 'eraser') e.currentTarget.style.background = 'var(--bg-elevated)';
        }}
        onMouseLeave={(e) => {
          if (activeTool !== 'eraser') e.currentTarget.style.background = 'transparent';
        }}
      >
        <Eraser className="h-4 w-4" strokeWidth={1.75} />
      </button>

      {/* Magnet */}
      <button
        type="button"
        title="Magnet mode (snap to O/H/L/C)"
        aria-label="Magnet mode"
        onClick={onToggleMagnet}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors"
        style={buttonStyle(magnetEnabled, 'var(--text-muted)')}
        onMouseEnter={(e) => {
          if (!magnetEnabled) e.currentTarget.style.background = 'var(--bg-elevated)';
        }}
        onMouseLeave={(e) => {
          if (!magnetEnabled) e.currentTarget.style.background = 'transparent';
        }}
      >
        <Magnet className="h-4 w-4" strokeWidth={1.75} />
      </button>

      {/* Lock all */}
      <button
        type="button"
        title={locked ? 'Unlock all drawings' : 'Lock all drawings'}
        aria-label={locked ? 'Unlock all drawings' : 'Lock all drawings'}
        onClick={onToggleLock}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors"
        style={buttonStyle(locked, 'var(--text-muted)')}
        onMouseEnter={(e) => {
          if (!locked) e.currentTarget.style.background = 'var(--bg-elevated)';
        }}
        onMouseLeave={(e) => {
          if (!locked) e.currentTarget.style.background = 'transparent';
        }}
      >
        {locked ? <Lock className="h-4 w-4" strokeWidth={1.75} /> : <Unlock className="h-4 w-4" strokeWidth={1.75} />}
      </button>

      {/* Hide all */}
      <button
        type="button"
        title={hidden ? 'Show all drawings' : 'Hide all drawings'}
        aria-label={hidden ? 'Show all drawings' : 'Hide all drawings'}
        onClick={onToggleHide}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors"
        style={buttonStyle(hidden, 'var(--text-muted)')}
        onMouseEnter={(e) => {
          if (!hidden) e.currentTarget.style.background = 'var(--bg-elevated)';
        }}
        onMouseLeave={(e) => {
          if (!hidden) e.currentTarget.style.background = 'transparent';
        }}
      >
        {hidden ? <EyeOff className="h-4 w-4" strokeWidth={1.75} /> : <Eye className="h-4 w-4" strokeWidth={1.75} />}
      </button>

      <div className="my-1.5 h-px w-6" style={{ backgroundColor: 'var(--border-subtle)' }} />

      {/* Remove all */}
      <button
        type="button"
        title={`Remove all drawings (${drawingCount})`}
        aria-label="Remove all drawings"
        disabled={drawingCount === 0}
        onClick={onRemoveAll}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded transition-colors disabled:opacity-35"
        style={{ color: 'var(--text-muted)' }}
        onMouseEnter={(e) => {
          if (drawingCount > 0) {
            e.currentTarget.style.background = 'var(--bg-elevated)';
            e.currentTarget.style.color = 'var(--tv-down)';
          }
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = 'transparent';
          e.currentTarget.style.color = 'var(--text-muted)';
        }}
      >
        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
      </button>
    </div>
  );
}
