import type { Candle, ExchangeSegment, Timeframe } from '../../shared/types.ts';
import {
  createDefaultDrawingStyle,
  getRequiredPointCount,
  type DrawingPoint,
  type DrawingRecord,
  type DrawingToolId,
  type DrawingType,
  type ScreenPoint,
} from '../../shared/drawingTypes.ts';
import type { CoordinateAdapter } from './coords.ts';
import { hitTestDrawings } from './hitTest.ts';

export type InteractionPhase = 'idle' | 'placing' | 'selected' | 'dragging';

export interface ActiveDragContext {
  drawingId: string;
  handleIndex: number | null; // null = dragging body, number = dragging specific anchor handle
  startPoint: DrawingPoint;
  initialPoints: DrawingPoint[];
  didMove: boolean;
  snapshotBefore: DrawingRecord[];
}

export interface MachineEventResult {
  changedDrawings: boolean;
  commitHistorySnapshot: DrawingRecord[] | null;
  transientDrawings: DrawingRecord[] | null;
  preview: DrawingRecord | null;
  selectedId: string | null;
  activeTool: DrawingToolId;
  phase: InteractionPhase;
  lockChart: boolean;
  consumed: boolean;
}

function cloneDrawings(list: readonly DrawingRecord[]): DrawingRecord[] {
  return list.map((d) => ({
    ...d,
    points: d.points.map((p) => ({ ...p })),
    style: {
      ...d.style,
      fibLevels: d.style.fibLevels?.map((l) => ({ ...l })),
    },
  }));
}

/**
 * Single authoritative state machine controlling all chart drawing interactions:
 *   idle -> placing -> selected -> dragging -> selected/idle
 *
 * Guarantees:
 * - No two competing mouse handlers.
 * - Chart scroll/scale is locked strictly while `phase === 'placing' || phase === 'dragging'`.
 * - Escape, window blur, and pointercancel ALWAYS return cleanly to `idle` (or `selected` when safe).
 */
export class DrawingInteractionMachine {
  private phase: InteractionPhase = 'idle';
  private activeTool: DrawingToolId = 'cursor';
  private selectedId: string | null = null;
  private draftPoints: DrawingPoint[] = [];
  private draftCursor: DrawingPoint | null = null;
  private drag: ActiveDragContext | null = null;
  private drawings: DrawingRecord[] = [];
  private locked = false;
  private hidden = false;
  private context = {
    token: '99926000',
    exchange: 'NSE' as ExchangeSegment,
    timeframe: '5m' as Timeframe,
  };

  setSeriesContext(token: string, exchange: ExchangeSegment, timeframe: Timeframe): void {
    this.context = { token, exchange, timeframe };
  }

  setFlags(flags: { locked?: boolean; hidden?: boolean }): void {
    if (typeof flags.locked === 'boolean') this.locked = flags.locked;
    if (typeof flags.hidden === 'boolean') this.hidden = flags.hidden;
  }

  setDrawings(drawings: DrawingRecord[]): void {
    this.drawings = cloneDrawings(drawings);
    if (this.selectedId && !this.drawings.some((d) => d.id === this.selectedId)) {
      this.selectedId = null;
      if (this.phase === 'selected') this.phase = 'idle';
    }
  }

  getDrawings(): DrawingRecord[] {
    return this.drawings;
  }

  getPhase(): InteractionPhase {
    return this.phase;
  }

  getActiveTool(): DrawingToolId {
    return this.activeTool;
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }

  shouldLockChartInteraction(): boolean {
    return this.phase === 'placing' || this.phase === 'dragging';
  }

  private buildPreview(): DrawingRecord | null {
    if (
      this.phase !== 'placing' ||
      this.activeTool === 'cursor' ||
      this.activeTool === 'eraser' ||
      this.draftPoints.length === 0 ||
      !this.draftCursor
    ) {
      return null;
    }
    return {
      id: '__preview__',
      token: this.context.token,
      exchange: this.context.exchange,
      timeframe: this.context.timeframe,
      type: this.activeTool,
      points: [...this.draftPoints, this.draftCursor],
      style: createDefaultDrawingStyle(this.activeTool),
      text: this.activeTool === 'text' ? 'Note' : undefined,
      createdAtUtc: 0,
      updatedAtUtc: 0,
    };
  }

  private result(
    partial: Partial<MachineEventResult> & { consumed?: boolean } = {}
  ): MachineEventResult {
    return {
      changedDrawings: false,
      commitHistorySnapshot: null,
      transientDrawings: null,
      preview: this.buildPreview(),
      selectedId: this.selectedId,
      activeTool: this.activeTool,
      phase: this.phase,
      lockChart: this.shouldLockChartInteraction(),
      consumed: partial.consumed ?? false,
      ...partial,
    };
  }

  selectTool(tool: DrawingToolId): MachineEventResult {
    this.draftPoints = [];
    this.draftCursor = null;
    this.drag = null;
    this.activeTool = tool;
    this.phase = this.selectedId && tool === 'cursor' ? 'selected' : 'idle';
    return this.result({ consumed: true });
  }

  pointerDown(
    screen: ScreenPoint,
    point: DrawingPoint,
    adapter: CoordinateAdapter,
    candles: readonly Candle[]
  ): MachineEventResult {
    // 1. Placing a drawing tool
    if (this.activeTool !== 'cursor' && this.activeTool !== 'eraser') {
      const tool = this.activeTool as DrawingType;
      const needed = getRequiredPointCount(tool);
      const nextPts = [...this.draftPoints, point];

      if (nextPts.length >= needed) {
        const snapshotBefore = cloneDrawings(this.drawings);
        const now = Date.now();
        const created: DrawingRecord = {
          id: `drw-${now}-${Math.random().toString(36).slice(2, 7)}`,
          token: this.context.token,
          exchange: this.context.exchange,
          timeframe: this.context.timeframe,
          type: tool,
          points: nextPts,
          style: createDefaultDrawingStyle(tool),
          text: tool === 'text' ? 'Note' : undefined,
          createdAtUtc: now,
          updatedAtUtc: now,
        };
        this.drawings = [...this.drawings, created];
        this.draftPoints = [];
        this.draftCursor = null;
        this.selectedId = created.id;
        this.activeTool = 'cursor';
        this.phase = 'selected';
        return this.result({
          changedDrawings: true,
          commitHistorySnapshot: snapshotBefore,
          consumed: true,
          preview: null,
        });
      }

      this.draftPoints = nextPts;
      this.draftCursor = point;
      this.phase = 'placing';
      return this.result({ consumed: true });
    }

    // 2. Eraser mode
    if (this.activeTool === 'eraser') {
      if (this.locked || this.hidden) {
        return this.result({ consumed: true });
      }
      const hit = hitTestDrawings(this.drawings, screen, adapter, candles);
      if (hit) {
        const snapshotBefore = cloneDrawings(this.drawings);
        this.drawings = this.drawings.filter((d) => d.id !== hit.drawingId);
        if (this.selectedId === hit.drawingId) {
          this.selectedId = null;
        }
        return this.result({
          changedDrawings: true,
          commitHistorySnapshot: snapshotBefore,
          consumed: true,
        });
      }
      return this.result({ consumed: true });
    }

    // 3. Cursor mode: hit-test existing drawings for select / drag
    if (this.hidden) {
      this.selectedId = null;
      this.phase = 'idle';
      return this.result({ consumed: false });
    }

    const hit = hitTestDrawings(this.drawings, screen, adapter, candles);
    if (!hit) {
      this.selectedId = null;
      this.phase = 'idle';
      return this.result({ consumed: false });
    }

    this.selectedId = hit.drawingId;
    if (this.locked) {
      this.phase = 'selected';
      return this.result({ consumed: true });
    }

    const target = this.drawings.find((d) => d.id === hit.drawingId);
    if (!target) {
      this.phase = 'idle';
      return this.result({ consumed: false });
    }

    this.drag = {
      drawingId: hit.drawingId,
      handleIndex: hit.handleIndex,
      startPoint: { ...point },
      initialPoints: target.points.map((p) => ({ ...p })),
      didMove: false,
      snapshotBefore: cloneDrawings(this.drawings),
    };
    this.phase = 'dragging';
    return this.result({ consumed: true });
  }

  pointerMove(point: DrawingPoint): MachineEventResult {
    if (this.phase === 'placing') {
      this.draftCursor = point;
      return this.result({ consumed: true });
    }

    if (this.phase === 'dragging' && this.drag) {
      const dt = point.timeSec - this.drag.startPoint.timeSec;
      const dp = point.price - this.drag.startPoint.price;
      if (dt === 0 && dp === 0) {
        return this.result({ consumed: true });
      }
      this.drag.didMove = true;
      const drag = this.drag;
      this.drawings = this.drawings.map((d) => {
        if (d.id !== drag.drawingId) return d;
        const nextPoints =
          drag.handleIndex !== null
            ? d.points.map((pt, idx) => (idx === drag.handleIndex ? { ...point } : pt))
            : drag.initialPoints.map((pt) => ({
                timeSec: pt.timeSec + dt,
                price: Number((pt.price + dp).toFixed(2)),
              }));
        return { ...d, points: nextPoints, updatedAtUtc: Date.now() };
      });
      return this.result({
        transientDrawings: this.drawings,
        consumed: true,
      });
    }

    return this.result({ consumed: false });
  }

  pointerUp(): MachineEventResult {
    if (this.phase === 'dragging' && this.drag) {
      const finished = this.drag;
      this.drag = null;
      this.phase = this.selectedId ? 'selected' : 'idle';
      if (finished.didMove) {
        return this.result({
          changedDrawings: true,
          commitHistorySnapshot: finished.snapshotBefore,
          consumed: true,
        });
      }
      return this.result({ consumed: true });
    }
    return this.result({ consumed: false });
  }

  pointerCancel(): MachineEventResult {
    if (this.phase === 'dragging' && this.drag) {
      // Revert incomplete drag cleanly and unlock chart
      this.drawings = this.drag.snapshotBefore;
      this.drag = null;
      this.phase = 'idle';
      this.selectedId = null;
      return this.result({
        changedDrawings: true,
        transientDrawings: this.drawings,
        preview: null,
        consumed: true,
      });
    }
    if (this.phase === 'placing') {
      this.draftPoints = [];
      this.draftCursor = null;
      this.activeTool = 'cursor';
      this.phase = 'idle';
      return this.result({ preview: null, consumed: true });
    }
    return this.result({ consumed: false });
  }

  escape(): MachineEventResult {
    if (this.phase === 'dragging' && this.drag) {
      this.drawings = this.drag.snapshotBefore;
      this.drag = null;
    }
    this.draftPoints = [];
    this.draftCursor = null;
    this.activeTool = 'cursor';
    this.selectedId = null;
    this.phase = 'idle';
    return this.result({
      transientDrawings: this.drawings,
      preview: null,
      consumed: true,
    });
  }

  blur(): MachineEventResult {
    // Same clean recovery as pointerCancel + exit placement so nothing ever stays stuck after alt-tab
    if (this.phase === 'dragging' && this.drag) {
      const finished = this.drag;
      this.drag = null;
      this.phase = 'idle';
      this.selectedId = null;
      if (finished.didMove) {
        return this.result({
          changedDrawings: true,
          commitHistorySnapshot: finished.snapshotBefore,
          consumed: true,
        });
      }
      return this.result({ consumed: true });
    }
    if (this.phase === 'placing') {
      this.draftPoints = [];
      this.draftCursor = null;
      this.activeTool = 'cursor';
      this.phase = 'idle';
      return this.result({ preview: null, consumed: true });
    }
    return this.result({ consumed: false });
  }

  deleteSelected(): MachineEventResult {
    if (!this.selectedId || this.locked) {
      return this.result({ consumed: false });
    }
    const snapshotBefore = cloneDrawings(this.drawings);
    this.drawings = this.drawings.filter((d) => d.id !== this.selectedId);
    this.selectedId = null;
    this.phase = 'idle';
    return this.result({
      changedDrawings: true,
      commitHistorySnapshot: snapshotBefore,
      consumed: true,
    });
  }
}
