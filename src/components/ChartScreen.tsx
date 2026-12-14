import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  Camera,
  ChartCandlestick,
  ChartColumn,
  ChartLine,
  Maximize2,
  Menu,
  Minimize2,
  Minus,
  Plus,
  Radio,
  Redo2,
  RefreshCw,
  Rewind,
  Undo2,
  Wallet,
} from 'lucide-react';
import {
  ALL_TIMEFRAMES,
  QUICK_TIMEFRAMES,
  type Candle,
  type FormingCandle,
  type HealthStatus,
  type Instrument,
  type NativeTimeframe,
  type Tick,
  type Timeframe,
} from '../shared/types.ts';
import {
  getRequiredPointCount,
  type ChartType,
  type DrawingPoint,
  type DrawingRecord,
  type DrawingToolId,
} from '../shared/drawingTypes.ts';
import { computeBadgeStatus } from '../shared/feedBadge.ts';
import {
  addISTCalendarDays,
  formatIST,
  formatISTDate,
  formatTimeframeLabel,
  getISTParts,
  isDayTimeframe,
  istDateTimeToUtcMs,
} from '../shared/time.ts';
import {
  formatChartCrosshairIST,
  formatChartTickIST,
  formatDateTimeIST,
  formatNumberIN,
} from '../shared/format.ts';
import { api } from '../lib/api.ts';
import { AlgoQuantLogo } from './AlgoQuantLogo.tsx';
import { AngelSetupScreen } from './AngelSetupScreen.tsx';
import { InstrumentPicker } from './InstrumentPicker.tsx';
import { DrawingToolbar } from './chart/DrawingToolbar.tsx';
import { DrawingStyleBar } from './chart/DrawingStyleBar.tsx';
import { TimeframeDropdown } from './chart/TimeframeDropdown.tsx';
import { StrategyPopover } from './chart/StrategyPopover.tsx';
import { SmcPanel } from './chart/SmcPanel.tsx';
import { ReplayBar, type ReplaySpeed } from './chart/ReplayBar.tsx';
import { SmcVerificationDrawer } from './chart/SmcVerificationDrawer.tsx';
import { FloatingOrderTicket } from './chart/FloatingOrderTicket.tsx';
import { ChartMenuDrawer, type DrawerDestination } from './chart/ChartMenuDrawer.tsx';
import { AutoTradingToggle } from './paper/AutoTradingToggle.tsx';
import { LockedBanner } from './paper/LockedBanner.tsx';
import { OverrideRiskModal } from './paper/OverrideRiskModal.tsx';
import type { AccountSummary } from '../shared/paperTypes.ts';
import { DrawingManagerPrimitive } from '../chart/drawings/index.ts';
import { applyMagnetSnap, screenToPoint } from '../chart/drawings/coords.ts';
import {
  DrawingInteractionMachine,
  type InteractionPhase,
  type MachineEventResult,
} from '../chart/drawings/stateMachine.ts';
import { StrategyOverlayLayer } from '../chart/overlays/overlayLayer.ts';
import { SmcOverlayPrimitive } from '../chart/smc/smcOverlayPrimitive.ts';
import {
  DEFAULT_SMC_CONFIG,
  DEFAULT_SMC_VISIBILITY,
  analyzeSmcCandles,
  type SmcDetection,
  type SmcEngineConfig,
  type SmcVisibilityOptions,
} from '../smc-core/index.ts';

interface ChartScreenProps {
  instrument: Instrument;
  onSelectInstrument: (instrument: Instrument) => void;
  onNavigate: (dest: DrawerDestination) => void;
  health: HealthStatus | null;
  ticksByKey: Record<string, Tick>;
  formingByKey: Record<string, FormingCandle>;
  lastClosedCandle: Candle | null;
  onOverlayLayerReady?: (layer: StrategyOverlayLayer) => void;
}

interface OhlcSnapshot {
  timeUtc: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

type RangePreset = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All';
const RANGE_PRESETS: RangePreset[] = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'];
const LAST_TF_STORAGE_KEY = 'algoquant_last_tf_by_instrument_v1';

function loadLastTimeframeMap(): Record<string, Timeframe> {
  try {
    const raw = window.localStorage.getItem(LAST_TF_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Timeframe>) : {};
  } catch {
    return {};
  }
}

function getSavedTimeframe(exchange: string, token: string): Timeframe {
  const map = loadLastTimeframeMap();
  const saved = map[`${exchange}:${token}`];
  return saved && ALL_TIMEFRAMES.includes(saved) ? saved : '5m';
}

function saveLastTimeframe(exchange: string, token: string, tf: Timeframe): void {
  try {
    const map = loadLastTimeframeMap();
    map[`${exchange}:${token}`] = tf;
    window.localStorage.setItem(LAST_TF_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function getCssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function toChartTime(utcMs: number): UTCTimestamp {
  return Math.floor(utcMs / 1000) as UTCTimestamp;
}

function computePresetRange(preset: RangePreset): { fromDate: string; toDate: string } {
  const nowMs = Date.now();
  const toDate = formatISTDate(nowMs);
  const { year } = getISTParts(nowMs);
  switch (preset) {
    case '1D':
      return { fromDate: addISTCalendarDays(toDate, -1), toDate };
    case '5D':
      return { fromDate: addISTCalendarDays(toDate, -7), toDate };
    case '1M':
      return { fromDate: addISTCalendarDays(toDate, -30), toDate };
    case '3M':
      return { fromDate: addISTCalendarDays(toDate, -90), toDate };
    case '6M':
      return { fromDate: addISTCalendarDays(toDate, -180), toDate };
    case 'YTD':
      return { fromDate: `${year}-01-01`, toDate };
    case '1Y':
      return { fromDate: addISTCalendarDays(toDate, -365), toDate };
    case '5Y':
      return { fromDate: addISTCalendarDays(toDate, -365 * 5), toDate };
    case 'All':
      return { fromDate: addISTCalendarDays(toDate, -365 * 10), toDate };
  }
}

type MainSeriesApi =
  | ISeriesApi<'Candlestick'>
  | ISeriesApi<'Bar'>
  | ISeriesApi<'Line'>;

const ENABLED_SCROLL = { mouseWheel: true, pressedMouseMove: true };
const ENABLED_SCALE = {
  mouseWheel: true,
  pinch: true,
  axisPressedMouseMove: true,
  axisDoubleClickReset: true,
};

export function ChartScreen({
  instrument,
  onSelectInstrument,
  onNavigate,
  health,
  ticksByKey,
  formingByKey,
  lastClosedCandle,
  onOverlayLayerReady,
}: ChartScreenProps) {
  const initialRange = useMemo(() => computePresetRange('5D'), []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [timeframe, setTimeframeState] = useState<Timeframe>(() =>
    getSavedTimeframe(instrument.exchange, instrument.token)
  );
  const [derivedFrom, setDerivedFrom] = useState<NativeTimeframe | null>(null);
  const [lastBarIncomplete, setLastBarIncomplete] = useState(false);
  const [chartType, setChartType] = useState<ChartType>('candles');
  const [activeRange, setActiveRange] = useState<RangePreset>('5D');
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullCandles, setFullCandles] = useState<Candle[]>([]);
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [hoverOhlc, setHoverOhlc] = useState<OhlcSnapshot | null>(null);
  const [lastOhlc, setLastOhlc] = useState<OhlcSnapshot | null>(null);
  const [clockUtc, setClockUtc] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);

  // SMC state & hover tooltip
  const [smcConfig, setSmcConfig] = useState<Omit<SmcEngineConfig, 'timeframe'>>(() => ({
    ...DEFAULT_SMC_CONFIG,
    swings: { ...DEFAULT_SMC_CONFIG.swings },
    bos: { ...DEFAULT_SMC_CONFIG.bos },
  }));
  const [smcVisibility, setSmcVisibility] = useState<SmcVisibilityOptions>(() => ({
    ...DEFAULT_SMC_VISIBILITY,
  }));
  const [smcHoverTooltip, setSmcHoverTooltip] = useState<{
    detection: SmcDetection;
    x: number;
    y: number;
  } | null>(null);
  const [verificationOpen, setVerificationOpen] = useState(false);

  // TradingView-style Replay state
  const [replaySelectingStart, setReplaySelectingStart] = useState(false);
  const [replayActive, setReplayActive] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(2);
  const [replayIndex, setReplayIndex] = useState(0);
  const replayTimestampRef = useRef<number | null>(null);
  const replaySelectingStartRef = useRef(false);
  replaySelectingStartRef.current = replaySelectingStart;

  // Committed UI state for drawings (never updated on raw mouse move — only on discrete state transitions!)
  const [activeTool, setActiveTool] = useState<DrawingToolId>('cursor');
  const [phase, setPhase] = useState<InteractionPhase>('idle');
  const [drawings, setDrawings] = useState<DrawingRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [magnetEnabled, setMagnetEnabled] = useState(false);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [undoStack, setUndoStack] = useState<DrawingRecord[][]>([]);
  const [redoStack, setRedoStack] = useState<DrawingRecord[][]>([]);

  // Strategy overlays layer visibility (separate read-only layer)
  const [overlaysVisible, setOverlaysVisible] = useState(true);
  const [overlayCounts, setOverlayCounts] = useState({ zones: 0, markers: 0, lines: 0 });
  const [tradeTicketOpen, setTradeTicketOpen] = useState(false);
  const [paperSummary, setPaperSummary] = useState<AccountSummary | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [autoToggleBusy, setAutoToggleBusy] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<MainSeriesApi | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const positionLinesRef = useRef<IPriceLine[]>([]);
  const drawingPrimitiveRef = useRef<DrawingManagerPrimitive | null>(null);
  const overlayLayerRef = useRef<StrategyOverlayLayer | null>(null);
  const smcPrimitiveRef = useRef<SmcOverlayPrimitive | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const candlesMapRef = useRef<Map<number, Candle>>(new Map());
  const timeframeRef = useRef<Timeframe>(timeframe);
  timeframeRef.current = timeframe;
  const chartTypeRef = useRef<ChartType>(chartType);
  chartTypeRef.current = chartType;
  const magnetRef = useRef(magnetEnabled);
  magnetRef.current = magnetEnabled;
  const saveTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef(true);

  // Single authoritative drawing interaction state machine held in a ref (zero mousemove React re-renders!)
  const machineRef = useRef<DrawingInteractionMachine>(new DrawingInteractionMachine());
  const chartLockedRef = useRef(false);

  const dataSource = health?.dataSource ?? 'ANGEL';
  const marketOpen = Boolean(health?.marketOpen);
  const allowLiveUpdates = marketOpen && !replayActive;
  const missingCredentials = health !== null && !health.envConfigured;

  const isIndex = instrument.instrumentType === 'INDEX';
  const tickKey = `${instrument.exchange}:${instrument.token}`;
  const liveTick = ticksByKey[tickKey] ?? null;
  const formingKey = `${instrument.exchange}:${instrument.token}:${timeframe}`;
  const liveForming =
    allowLiveUpdates && liveEnabled && !error && (timeframe === '1m' || timeframe === '5m')
      ? formingByKey[formingKey] ?? null
      : null;

  // Restore last used timeframe whenever switching instruments
  useEffect(() => {
    const savedTf = getSavedTimeframe(instrument.exchange, instrument.token);
    setTimeframeState(savedTf);
  }, [instrument.exchange, instrument.token]);

  const setTimeframe = useCallback(
    (nextTf: Timeframe) => {
      setTimeframeState(nextTf);
      saveLastTimeframe(instrument.exchange, instrument.token, nextTf);
    },
    [instrument.exchange, instrument.token]
  );

  // Lock / unlock chart scroll & scale cleanly based on machine phase
  const syncChartInteractionLock = useCallback((shouldLock: boolean) => {
    const chart = chartRef.current;
    if (!chart || chartLockedRef.current === shouldLock) return;
    chartLockedRef.current = shouldLock;
    if (shouldLock) {
      chart.applyOptions({ handleScroll: false, handleScale: false });
    } else {
      chart.applyOptions({ handleScroll: ENABLED_SCROLL, handleScale: ENABLED_SCALE });
    }
  }, []);

  // Apply machine transition result to primitive (always fast) and React state (only on discrete changes)
  const applyMachineResult = useCallback(
    (res: MachineEventResult, isTransientMove = false) => {
      syncChartInteractionLock(res.lockChart);

      if (isTransientMove) {
        drawingPrimitiveRef.current?.setTransientState(
          res.preview,
          res.transientDrawings ?? undefined
        );
        return;
      }

      setPhase(res.phase);
      setActiveTool(res.activeTool);
      setSelectedId(res.selectedId);

      if (res.commitHistorySnapshot) {
        setUndoStack((prev) => [...prev.slice(-79), res.commitHistorySnapshot!]);
        setRedoStack([]);
      }

      const nextDrawings = machineRef.current.getDrawings();
      if (res.changedDrawings) {
        setDrawings([...nextDrawings]);
      }

      drawingPrimitiveRef.current?.setState({
        drawings: nextDrawings,
        preview: res.preview,
        selectedId: res.selectedId,
        hidden: drawingsHidden,
        candles: candlesRef.current,
      });
    },
    [syncChartInteractionLock, drawingsHidden]
  );

  // Live IST clock for bottom bar
  useEffect(() => {
    const id = window.setInterval(() => setClockUtc(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keep fullscreen listener clean

  const applyMainSeriesData = useCallback(
    (series: MainSeriesApi, type: ChartType, candles: Candle[]) => {
      if (type === 'line') {
        (series as ISeriesApi<'Line'>).setData(
          candles.map((c) => ({ time: toChartTime(c.timestampUtc), value: c.close }))
        );
      } else {
        (series as ISeriesApi<'Candlestick'> | ISeriesApi<'Bar'>).setData(
          candles.map((c) => ({
            time: toChartTime(c.timestampUtc),
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      }

      if (candles.length > 0) {
        const last = candles[candles.length - 1];
        const upColor = getCssVar('--chart-up', '#089981');
        const downColor = getCssVar('--chart-down', '#f23645');
        const lastColor = last.close >= last.open ? upColor : downColor;
        if (type === 'line') {
          (series as ISeriesApi<'Line'>).applyOptions({
            color: lastColor,
            priceLineColor: lastColor,
          });
        } else {
          series.applyOptions({ priceLineColor: lastColor });
        }
      }
    },
    []
  );

  const attachPrimitives = useCallback((series: MainSeriesApi) => {
    if (overlayLayerRef.current) series.attachPrimitive(overlayLayerRef.current);
    if (smcPrimitiveRef.current) series.attachPrimitive(smcPrimitiveRef.current);
    if (drawingPrimitiveRef.current) series.attachPrimitive(drawingPrimitiveRef.current);
  }, []);

  const refreshPositionLines = useCallback(async () => {
    const series = mainSeriesRef.current;
    if (!series) return;
    // Clear previously drawn position lines
    for (const line of positionLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // Ignore if series already replaced
      }
    }
    positionLinesRef.current = [];
    if (typeof api.getPaperPositions !== 'function') return;
    try {
      const { positions } = await api.getPaperPositions();
      const matching = positions.filter(
        (p) => p.isOpen && p.token === instrument.token && p.exchange === instrument.exchange
      );
      const created: IPriceLine[] = [];
      for (const pos of matching) {
        const entryColor = pos.side === 'LONG' ? '#089981' : '#f23645';
        created.push(
          series.createPriceLine({
            price: pos.avgEntryPrice,
            color: entryColor,
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: `${pos.side} ${pos.quantityUnits} @ ${pos.avgEntryPrice.toFixed(2)}`,
          })
        );
        if (pos.stopLossPrice !== null) {
          created.push(
            series.createPriceLine({
              price: pos.stopLossPrice,
              color: '#f23645',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'SL',
            })
          );
        }
        if (pos.targetPrice !== null) {
          created.push(
            series.createPriceLine({
              price: pos.targetPrice,
              color: '#10b981',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'TGT',
            })
          );
        }
      }
      positionLinesRef.current = created;
    } catch {
      // Non-blocking overlay refresh
    }
  }, [instrument.exchange, instrument.token]);

  const refreshPaperRiskState = useCallback(async () => {
    if (typeof api.getPaperSummary !== 'function') return;
    try {
      const s = await api.getPaperSummary();
      setPaperSummary(s);
    } catch {
      // Non-blocking status sync
    }
  }, []);

  useEffect(() => {
    void refreshPositionLines();
    void refreshPaperRiskState();
    const timer = window.setInterval(() => {
      void refreshPositionLines();
      void refreshPaperRiskState();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [refreshPositionLines, refreshPaperRiskState, chartType]);

  const handleToggleAutoTrading = useCallback(async (next: boolean) => {
    if (typeof api.setAutoTrading !== 'function') return;
    setAutoToggleBusy(true);
    try {
      const res = await api.setAutoTrading(next);
      setPaperSummary(res.summary);
    } catch {
      // Keep prior state on failure
    } finally {
      setAutoToggleBusy(false);
    }
  }, []);

  const handleConfirmOverride = useCallback(
    async (payload: { acknowledged: boolean; phrase: string }) => {
      const res = await api.overrideCircuitBreaker(payload);
      setPaperSummary(res.summary);
    },
    []
  );

  const createMainSeries = useCallback((chart: IChartApi, type: ChartType): MainSeriesApi => {
    const up = getCssVar('--chart-up', '#089981');
    const down = getCssVar('--chart-down', '#f23645');

    if (type === 'bars') {
      return chart.addSeries(BarSeries, {
        upColor: up,
        downColor: down,
        lastValueVisible: true,
        priceLineVisible: true,
      });
    }
    if (type === 'line') {
      return chart.addSeries(LineSeries, {
        color: up,
        lineWidth: 2,
        lastValueVisible: true,
        priceLineVisible: true,
      });
    }
    return chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderUpColor: up,
      borderDownColor: down,
      wickUpColor: up,
      wickDownColor: down,
      lastValueVisible: true,
      priceLineVisible: true,
    });
  }, []);

  // Initialize TradingView Lightweight Charts once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: getCssVar('--chart-bg', '#0f0f0f') },
        textColor: getCssVar('--chart-text', '#787b86'),
        fontFamily: getCssVar('--font-mono', 'monospace'),
        fontSize: 11,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: getCssVar('--chart-grid', '#1a1a1a') },
        horzLines: { color: getCssVar('--chart-grid', '#1a1a1a') },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: getCssVar('--chart-crosshair', '#758696'),
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: getCssVar('--chart-crosshair-label', '#363a45'),
        },
        horzLine: {
          color: getCssVar('--chart-crosshair', '#758696'),
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: getCssVar('--chart-crosshair-label', '#363a45'),
        },
      },
      rightPriceScale: {
        borderColor: getCssVar('--chart-border', '#2a2a2a'),
        scaleMargins: { top: 0.08, bottom: 0.16 },
      },
      timeScale: {
        borderColor: getCssVar('--chart-border', '#2a2a2a'),
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: number, tickMarkType: number) =>
          formatChartTickIST(time, tickMarkType),
      },
      localization: {
        timeFormatter: (time: number) => formatChartCrosshairIST(time),
      },
      handleScroll: ENABLED_SCROLL,
      handleScale: ENABLED_SCALE,
    });

    const mainSeries = createMainSeries(chart, chartTypeRef.current);
    const overlayLayer = new StrategyOverlayLayer();
    const smcPrimitive = new SmcOverlayPrimitive();
    const drawingPrimitive = new DrawingManagerPrimitive();

    overlayLayerRef.current = overlayLayer;
    smcPrimitiveRef.current = smcPrimitive;
    drawingPrimitiveRef.current = drawingPrimitive;
    attachPrimitives(mainSeries);
    onOverlayLayerReady?.(overlayLayer);

    // Unused imports guard keep formatISTDate referenced if needed elsewhere
    void formatISTDate;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverOhlc(null);
      } else {
        const bar = candlesMapRef.current.get(param.time * 1000);
        if (bar) {
          setHoverOhlc({
            timeUtc: bar.timestampUtc,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume,
          });
        }
      }

      if (param.point && smcPrimitiveRef.current) {
        const hit = smcPrimitiveRef.current.hitTestDetection(param.point.x, param.point.y);
        smcPrimitiveRef.current.setHoveredId(hit?.detection.id ?? null);
        if (hit) {
          setSmcHoverTooltip({
            detection: hit.detection,
            x: param.point.x,
            y: param.point.y,
          });
        } else {
          setSmcHoverTooltip(null);
        }
      } else {
        smcPrimitiveRef.current?.setHoveredId(null);
        setSmcHoverTooltip(null);
      }
    });

    chart.subscribeClick((param) => {
      if (!replaySelectingStartRef.current) return;
      if (!param.time || typeof param.time !== 'number') return;
      const clickedUtc = param.time * 1000;
      const all = fullCandlesRef.current;
      if (all.length === 0) return;
      let idx = all.findIndex((c) => c.timestampUtc >= clickedUtc);
      if (idx < 0) idx = all.length - 1;
      setReplayIndex(idx);
      replayTimestampRef.current = all[idx].timestampUtc;
      setReplaySelectingStart(false);
      setReplayActive(true);
      setReplayPlaying(false);
    });

    chartRef.current = chart;
    mainSeriesRef.current = mainSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) chart.resize(width, height);
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chartLockedRef.current = false;
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
      drawingPrimitiveRef.current = null;
      overlayLayerRef.current = null;
    };
  }, [attachPrimitives, createMainSeries, onOverlayLayerReady]);

  // Swap main series when chartType changes (candles / bars / line)
  const initialMountRef = useRef(true);
  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    const chart = chartRef.current;
    if (!chart) return;

    const oldSeries = mainSeriesRef.current;
    if (oldSeries) {
      if (overlayLayerRef.current) oldSeries.detachPrimitive(overlayLayerRef.current);
      if (drawingPrimitiveRef.current) oldSeries.detachPrimitive(drawingPrimitiveRef.current);
      chart.removeSeries(oldSeries);
    }

    const nextSeries = createMainSeries(chart, chartType);
    mainSeriesRef.current = nextSeries;
    attachPrimitives(nextSeries);
    applyMainSeriesData(nextSeries, chartType, candlesRef.current);
  }, [chartType, createMainSeries, attachPrimitives, applyMainSeriesData]);

  // Faint volume histogram in the bottom of the same pane (non-indices only)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (isIndex) {
      if (volumeSeriesRef.current) {
        chart.removeSeries(volumeSeriesRef.current);
        volumeSeriesRef.current = null;
      }
      chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } });
    } else if (!volumeSeriesRef.current) {
      chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.2 } });
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        lastValueVisible: false,
        priceLineVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      volumeSeriesRef.current = vol;
      if (candlesRef.current.length > 0) {
        const volUp = getCssVar('--chart-vol-up', 'rgba(8, 153, 129, 0.28)');
        const volDown = getCssVar('--chart-vol-down', 'rgba(242, 54, 69, 0.28)');
        vol.setData(
          candlesRef.current.map((c) => ({
            time: toChartTime(c.timestampUtc),
            value: c.volume,
            color: c.close >= c.open ? volUp : volDown,
          }))
        );
      }
    }
  }, [isIndex]);

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ timeVisible: !isDayTimeframe(timeframe) });
  }, [timeframe]);

  // Sync overlay layer visibility
  useEffect(() => {
    const layer = overlayLayerRef.current;
    if (!layer) return;
    layer.setVisible(overlaysVisible);
    setOverlayCounts(layer.getCounts());
  }, [overlaysVisible]);

  // Keep machine flags & context in sync
  useEffect(() => {
    machineRef.current.setFlags({ locked: drawingsLocked, hidden: drawingsHidden });
    drawingPrimitiveRef.current?.setState({
      drawings: machineRef.current.getDrawings(),
      preview: null,
      selectedId,
      hidden: drawingsHidden,
      candles: candlesRef.current,
    });
  }, [drawingsLocked, drawingsHidden, selectedId]);

  useEffect(() => {
    machineRef.current.setSeriesContext(instrument.token, instrument.exchange, timeframe);
  }, [instrument.token, instrument.exchange, timeframe]);

  // Load saved drawings from SQLite when instrument or timeframe changes
  useEffect(() => {
    let cancelled = false;
    skipNextSaveRef.current = true;
    const resetRes = machineRef.current.escape();
    applyMachineResult(resetRes);
    setUndoStack([]);
    setRedoStack([]);

    api
      .getDrawings({
        token: instrument.token,
        exchange: instrument.exchange,
        timeframe,
      })
      .then((res) => {
        if (!cancelled) {
          machineRef.current.setDrawings(res.drawings);
          setDrawings(res.drawings);
          drawingPrimitiveRef.current?.setState({
            drawings: res.drawings,
            preview: null,
            selectedId: null,
            hidden: drawingsHidden,
            candles: candlesRef.current,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          machineRef.current.setDrawings([]);
          setDrawings([]);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrument.token, instrument.exchange, timeframe]);

  // Persist drawings to SQLite (debounced)
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      api
        .saveDrawings({
          token: instrument.token,
          exchange: instrument.exchange,
          timeframe,
          drawings,
        })
        .catch(() => {});
    }, 300);
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [drawings, instrument.token, instrument.exchange, timeframe]);

  // Pointer coordinate converter with logical extrapolation (works even right of last candle!)
  const resolvePointer = useCallback(
    (clientX: number, clientY: number): { screen: { x: number; y: number }; point: DrawingPoint } | null => {
      const el = containerRef.current;
      const adapter = drawingPrimitiveRef.current?.getCoordinateAdapter();
      if (!el || !adapter) return null;
      const rect = el.getBoundingClientRect();
      const screen = { x: clientX - rect.left, y: clientY - rect.top };
      const rawPt = screenToPoint(screen, adapter, candlesRef.current, true);
      if (!rawPt) return null;
      const point = magnetRef.current
        ? applyMagnetSnap(rawPt, candlesRef.current, adapter)
        : rawPt;
      return { screen, point };
    },
    []
  );

  // Single unified pointer event pipeline wired to the chart container (zero competing handlers!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let capturedPointerId: number | null = null;
    const releaseCapturedPointer = (pointerId?: number) => {
      const id = pointerId ?? capturedPointerId;
      if (id === null) return;
      if (el.hasPointerCapture?.(id)) {
        try {
          el.releasePointerCapture(id);
        } catch {
          // ignore
        }
      }
      if (capturedPointerId === id) {
        capturedPointerId = null;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const adapter = drawingPrimitiveRef.current?.getCoordinateAdapter();
      const resolved = resolvePointer(e.clientX, e.clientY);
      if (!adapter || !resolved) return;

      const res = machineRef.current.pointerDown(
        resolved.screen,
        resolved.point,
        adapter,
        candlesRef.current
      );
      if (res.consumed) {
        try {
          el.setPointerCapture(e.pointerId);
          capturedPointerId = e.pointerId;
        } catch {
          // ignore if capture rejected
        }
        e.stopPropagation();
        e.preventDefault();
      }
      applyMachineResult(res, false);
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = machineRef.current.getPhase();
      if (p !== 'placing' && p !== 'dragging') return;
      const resolved = resolvePointer(e.clientX, e.clientY);
      if (!resolved) return;
      const res = machineRef.current.pointerMove(resolved.point);
      if (res.consumed) {
        e.stopPropagation();
        applyMachineResult(res, true);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      releaseCapturedPointer(e.pointerId);
      const res = machineRef.current.pointerUp();
      if (res.consumed) {
        applyMachineResult(res, false);
      } else {
        // Always ensure chart lock is released if phase returned to idle
        syncChartInteractionLock(machineRef.current.shouldLockChartInteraction());
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      releaseCapturedPointer(e.pointerId);
      const res = machineRef.current.pointerCancel();
      applyMachineResult(res, false);
    };

    const onWindowBlur = () => {
      releaseCapturedPointer();
      const res = machineRef.current.blur();
      applyMachineResult(res, false);
    };

    el.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      el.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('blur', onWindowBlur);
      syncChartInteractionLock(false);
    };
  }, [resolvePointer, applyMachineResult, syncChartInteractionLock]);

  const handleSelectTool = useCallback(
    (tool: DrawingToolId) => {
      const res = machineRef.current.selectTool(tool);
      applyMachineResult(res, false);
    },
    [applyMachineResult]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-79), [...machineRef.current.getDrawings()]]);
      machineRef.current.setDrawings(previous);
      setDrawings(previous);
      const res = machineRef.current.selectTool('cursor');
      applyMachineResult(res, false);
      return prev.slice(0, -1);
    });
  }, [applyMachineResult]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-79), [...machineRef.current.getDrawings()]]);
      machineRef.current.setDrawings(restored);
      setDrawings(restored);
      const res = machineRef.current.selectTool('cursor');
      applyMachineResult(res, false);
      return prev.slice(0, -1);
    });
  }, [applyMachineResult]);

  const handleDeleteSelected = useCallback(() => {
    const res = machineRef.current.deleteSelected();
    if (res.consumed) applyMachineResult(res, false);
  }, [applyMachineResult]);

  const handleRemoveAll = useCallback(() => {
    if (drawings.length === 0) return;
    const snap = [...machineRef.current.getDrawings()];
    setUndoStack((prev) => [...prev.slice(-79), snap]);
    setRedoStack([]);
    machineRef.current.setDrawings([]);
    setDrawings([]);
    applyMachineResult(machineRef.current.escape(), false);
  }, [drawings.length, applyMachineResult]);

  // Keyboard shortcuts: Delete, Esc, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (inInput) return;

      if (e.key === 'Escape') {
        const res = machineRef.current.escape();
        applyMachineResult(res, false);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !drawingsLocked) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, drawingsLocked, applyMachineResult, handleDeleteSelected, handleUndo, handleRedo]);

  // Subscribe selected instrument to live ticks
  useEffect(() => {
    if (!liveEnabled) return;
    api
      .subscribeFeed([
        { token: instrument.token, exchange: instrument.exchange, symbol: instrument.symbol },
      ])
      .catch(() => {});
  }, [instrument.token, instrument.exchange, instrument.symbol, liveEnabled]);

  const loadCandles = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const fromUtc = istDateTimeToUtcMs(fromDate, 0, 0, 0);
        const toUtc = istDateTimeToUtcMs(toDate, 23, 59, 59);
        const res = await api.getCandles({
          token: instrument.token,
          exchange: instrument.exchange,
          timeframe,
          fromUtc,
          toUtc,
          refresh: forceRefresh,
        });

        setDerivedFrom(res.derivedFrom ?? null);
        setLastBarIncomplete(Boolean(res.lastBarIncomplete));
        setFullCandles(res.candles);

        // If replay is active across a timeframe change, preserve the replay timestamp!
        let nextVisible = res.candles;
        if (replayActive && replayTimestampRef.current !== null && res.candles.length > 0) {
          const targetTs = replayTimestampRef.current;
          let snapIdx = res.candles.length - 1;
          for (let i = 0; i < res.candles.length; i += 1) {
            if (res.candles[i].timestampUtc <= targetTs) snapIdx = i;
            else break;
          }
          setReplayIndex(snapIdx);
          nextVisible = res.candles.slice(0, snapIdx + 1);
        }

        candlesRef.current = nextVisible;
        const map = new Map<number, Candle>();
        for (const c of nextVisible) map.set(c.timestampUtc, c);
        candlesMapRef.current = map;

        if (mainSeriesRef.current) {
          applyMainSeriesData(mainSeriesRef.current, chartTypeRef.current, nextVisible);
        }

        if (volumeSeriesRef.current && !res.isIndex) {
          const volUp = getCssVar('--chart-vol-up', 'rgba(8, 153, 129, 0.28)');
          const volDown = getCssVar('--chart-vol-down', 'rgba(242, 54, 69, 0.28)');
          volumeSeriesRef.current.setData(
            nextVisible.map((c) => ({
              time: toChartTime(c.timestampUtc),
              value: c.volume,
              color: c.close >= c.open ? volUp : volDown,
            }))
          );
        }

        if (nextVisible.length > 0) {
          const last = nextVisible[nextVisible.length - 1];
          setLastOhlc({
            timeUtc: last.timestampUtc,
            open: last.open,
            high: last.high,
            low: last.low,
            close: last.close,
            volume: last.volume,
          });
        } else {
          setLastOhlc(null);
        }

        chartRef.current?.timeScale().fitContent();
        drawingPrimitiveRef.current?.setState({
          drawings: machineRef.current.getDrawings(),
          preview: null,
          selectedId: machineRef.current.getSelectedId(),
          hidden: drawingsHidden,
          candles: nextVisible,
        });
      } catch (err) {
        // Show NO prices at all on failure: clear stored chart data, OHLC snapshots, and drawings candles.
        setFullCandles([]);
        candlesRef.current = [];
        candlesMapRef.current.clear();
        setLastOhlc(null);
        setHoverOhlc(null);
        setDerivedFrom(null);
        setLastBarIncomplete(false);
        if (mainSeriesRef.current) {
          applyMainSeriesData(mainSeriesRef.current, chartTypeRef.current, []);
        }
        if (volumeSeriesRef.current) {
          volumeSeriesRef.current.setData([]);
        }
        drawingPrimitiveRef.current?.setState({
          drawings: machineRef.current.getDrawings(),
          preview: null,
          selectedId: machineRef.current.getSelectedId(),
          hidden: drawingsHidden,
          candles: [],
        });
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [instrument.token, instrument.exchange, timeframe, fromDate, toDate, applyMainSeriesData]
  );

  useEffect(() => {
    loadCandles(false);
  }, [loadCandles]);

  // Apply live forming candle updates ONLY when market is open and NOT replaying
  useEffect(() => {
    if (!allowLiveUpdates || !liveForming || !mainSeriesRef.current || error) return;
    if (
      liveForming.token !== instrument.token ||
      liveForming.exchange !== instrument.exchange ||
      liveForming.timeframe !== timeframe
    ) {
      return;
    }

    const t = toChartTime(liveForming.timestampUtc);
    candlesMapRef.current.set(liveForming.timestampUtc, liveForming);
    const series = mainSeriesRef.current;
    if (chartType === 'line') {
      (series as ISeriesApi<'Line'>).update({ time: t, value: liveForming.close });
    } else {
      (series as ISeriesApi<'Candlestick'> | ISeriesApi<'Bar'>).update({
        time: t,
        open: liveForming.open,
        high: liveForming.high,
        low: liveForming.low,
        close: liveForming.close,
      });
    }
    const lastColor =
      liveForming.close >= liveForming.open
        ? getCssVar('--chart-up', '#089981')
        : getCssVar('--chart-down', '#f23645');
    if (chartType === 'line') {
      (series as ISeriesApi<'Line'>).applyOptions({ color: lastColor, priceLineColor: lastColor });
    } else {
      series.applyOptions({ priceLineColor: lastColor });
    }

    if (volumeSeriesRef.current && !isIndex) {
      volumeSeriesRef.current.update({
        time: t,
        value: liveForming.volume,
        color:
          liveForming.close >= liveForming.open
            ? getCssVar('--chart-vol-up', 'rgba(8, 153, 129, 0.28)')
            : getCssVar('--chart-vol-down', 'rgba(242, 54, 69, 0.28)'),
      });
    }
  }, [allowLiveUpdates, liveForming, error, instrument.token, instrument.exchange, timeframe, isIndex, chartType]);

  // Apply newly closed candles ONLY when market is open and NOT replaying
  useEffect(() => {
    if (!allowLiveUpdates || !lastClosedCandle || !liveEnabled || !mainSeriesRef.current || error) return;
    if (
      lastClosedCandle.token !== instrument.token ||
      lastClosedCandle.exchange !== instrument.exchange ||
      lastClosedCandle.timeframe !== timeframe
    ) {
      return;
    }
    setFullCandles((prev) => {
      const idx = prev.findIndex((c) => c.timestampUtc === lastClosedCandle.timestampUtc);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = lastClosedCandle;
        return next;
      }
      return [...prev, lastClosedCandle];
    });
    candlesMapRef.current.set(lastClosedCandle.timestampUtc, lastClosedCandle);
    const existingIdx = candlesRef.current.findIndex(
      (c) => c.timestampUtc === lastClosedCandle.timestampUtc
    );
    if (existingIdx >= 0) {
      candlesRef.current[existingIdx] = lastClosedCandle;
    } else {
      candlesRef.current = [...candlesRef.current, lastClosedCandle];
    }
    setLastOhlc({
      timeUtc: lastClosedCandle.timestampUtc,
      open: lastClosedCandle.open,
      high: lastClosedCandle.high,
      low: lastClosedCandle.low,
      close: lastClosedCandle.close,
      volume: lastClosedCandle.volume,
    });
  }, [allowLiveUpdates, lastClosedCandle, error, instrument.token, instrument.exchange, timeframe, liveEnabled]);

  // Keep ref in sync for chart click subscription
  const fullCandlesRef = useRef<Candle[]>(fullCandles);
  fullCandlesRef.current = fullCandles;

  // Replay playback timer
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const intervalMs = Math.max(40, Math.round(1000 / replaySpeed));
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => {
        const maxIdx = fullCandlesRef.current.length - 1;
        if (prev >= maxIdx) {
          setReplayPlaying(false);
          return maxIdx;
        }
        const next = prev + 1;
        replayTimestampRef.current = fullCandlesRef.current[next]?.timestampUtc ?? null;
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeed]);

  // Visible candles fed strictly to Lightweight Charts & SMC engine (prevents price scale peeking at hidden replay bars!)
  const visibleCandles = useMemo(() => {
    if (!replayActive) return fullCandles;
    if (fullCandles.length === 0) return [];
    const end = Math.max(0, Math.min(replayIndex, fullCandles.length - 1));
    return fullCandles.slice(0, end + 1);
  }, [replayActive, fullCandles, replayIndex]);

  // Push visible slice to chart whenever replay steps forward/backward
  useEffect(() => {
    if (!replayActive) return;
    candlesRef.current = visibleCandles;
    const map = new Map<number, Candle>();
    for (const c of visibleCandles) map.set(c.timestampUtc, c);
    candlesMapRef.current = map;

    if (mainSeriesRef.current) {
      applyMainSeriesData(mainSeriesRef.current, chartTypeRef.current, visibleCandles);
    }
    if (volumeSeriesRef.current && !isIndex) {
      const volUp = getCssVar('--chart-vol-up', 'rgba(8, 153, 129, 0.28)');
      const volDown = getCssVar('--chart-vol-down', 'rgba(242, 54, 69, 0.28)');
      volumeSeriesRef.current.setData(
        visibleCandles.map((c) => ({
          time: toChartTime(c.timestampUtc),
          value: c.volume,
          color: c.close >= c.open ? volUp : volDown,
        }))
      );
    }
    if (visibleCandles.length > 0) {
      const last = visibleCandles[visibleCandles.length - 1];
      setLastOhlc({
        timeUtc: last.timestampUtc,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
        volume: last.volume,
      });
    }
    drawingPrimitiveRef.current?.setState({
      drawings: machineRef.current.getDrawings(),
      preview: null,
      selectedId: machineRef.current.getSelectedId(),
      hidden: drawingsHidden,
      candles: visibleCandles,
    });
  }, [replayActive, visibleCandles, isIndex, applyMainSeriesData, drawingsHidden]);

  // Compute SMC analysis incrementally on visibleCandles only (zero lookahead during replay!)
  const smcAnalysis = useMemo(() => {
    if (visibleCandles.length === 0 || error) {
      return {
        detections: [] as SmcDetection[],
        sessionMarkers: [],
        bosState: 'UNDEFINED' as const,
        structureTrend: 'Mixed/Undefined' as const,
        skippedPartialSessionDate: null,
        analyzedCandleCount: 0,
        elapsedMs: 0,
      };
    }
    return analyzeSmcCandles(visibleCandles, {
      ...smcConfig,
      timeframe,
    });
  }, [visibleCandles, smcConfig, timeframe, error]);

  // Push SMC overlays into chart primitive
  useEffect(() => {
    const primitive = smcPrimitiveRef.current;
    if (!primitive) return;
    const closes = new Map<number, number>();
    for (const c of visibleCandles) closes.set(c.timestampUtc, c.close);
    primitive.setData({
      detections: smcAnalysis.detections,
      sessionMarkers: smcAnalysis.sessionMarkers,
      visibility: smcVisibility,
      candleClosesByTime: closes,
    });
  }, [smcAnalysis, smcVisibility, visibleCandles]);

  const handleExitReplay = useCallback(() => {
    setReplaySelectingStart(false);
    setReplayActive(false);
    setReplayPlaying(false);
    replayTimestampRef.current = null;
    candlesRef.current = fullCandles;
    const map = new Map<number, Candle>();
    for (const c of fullCandles) map.set(c.timestampUtc, c);
    candlesMapRef.current = map;
    if (mainSeriesRef.current) {
      applyMainSeriesData(mainSeriesRef.current, chartTypeRef.current, fullCandles);
    }
    if (volumeSeriesRef.current && !isIndex) {
      const volUp = getCssVar('--chart-vol-up', 'rgba(8, 153, 129, 0.28)');
      const volDown = getCssVar('--chart-vol-down', 'rgba(242, 54, 69, 0.28)');
      volumeSeriesRef.current.setData(
        fullCandles.map((c) => ({
          time: toChartTime(c.timestampUtc),
          value: c.volume,
          color: c.close >= c.open ? volUp : volDown,
        }))
      );
    }
    if (fullCandles.length > 0) {
      const last = fullCandles[fullCandles.length - 1];
      setLastOhlc({
        timeUtc: last.timestampUtc,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
        volume: last.volume,
      });
    }
  }, [fullCandles, isIndex, applyMainSeriesData]);

  const handleReplayJumpDateTime = useCallback(
    (localDateTime: string) => {
      const m = localDateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
      if (!m || fullCandles.length === 0) return;
      const targetUtc = istDateTimeToUtcMs(m[1], Number(m[2]), Number(m[3]), 0);
      let idx = fullCandles.findIndex((c) => c.timestampUtc >= targetUtc);
      if (idx < 0) idx = fullCandles.length - 1;
      setReplayIndex(idx);
      replayTimestampRef.current = fullCandles[idx].timestampUtc;
      setReplaySelectingStart(false);
      setReplayActive(true);
      setReplayPlaying(false);
    },
    [fullCandles]
  );

  const handleReplayJumpNextSession = useCallback(() => {
    if (fullCandles.length === 0) return;
    const curDate = formatISTDate(fullCandles[replayIndex]?.timestampUtc ?? fullCandles[0].timestampUtc);
    let nextIdx = -1;
    for (let i = replayIndex + 1; i < fullCandles.length; i += 1) {
      if (formatISTDate(fullCandles[i].timestampUtc) !== curDate) {
        nextIdx = i;
        break;
      }
    }
    if (nextIdx >= 0) {
      setReplayIndex(nextIdx);
      replayTimestampRef.current = fullCandles[nextIdx].timestampUtc;
      setReplayPlaying(false);
    }
  }, [fullCandles, replayIndex]);

  const handleZoomToEvent = useCallback((formingTime: number, confirmedTime: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const startSec = Math.floor(Math.min(formingTime, confirmedTime) / 1000);
    const endSec = Math.floor(Math.max(formingTime, confirmedTime) / 1000);
    const padSec = Math.max(900, Math.round((endSec - startSec) * 2.5));
    try {
      chart.timeScale().setVisibleRange({
        from: (startSec - padSec) as UTCTimestamp,
        to: (endSec + padSec) as UTCTimestamp,
      });
    } catch {
      chart.timeScale().fitContent();
    }
  }, []);

  // Zoom time axis in/out around the latest candle
  const handleZoom = (factor: number) => {
    const chart = chartRef.current;
    const count = candlesRef.current.length;
    if (!chart || count === 0) return;
    const timeScale = chart.timeScale();
    const range = timeScale.getVisibleLogicalRange();
    if (!range) return;

    const currentSpan = Math.max(8, range.to - range.from);
    const nextSpan = Math.min(Math.max(10, currentSpan * factor), Math.max(count * 1.5, 50));
    // Anchor right edge close to current right edge / latest candle
    const rightAnchor = range.to;
    timeScale.setVisibleLogicalRange({
      from: rightAnchor - nextSpan,
      to: rightAnchor,
    });
  };

  const handleScreenshot = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const canvas = chart.takeScreenshot();
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${instrument.symbol}_${timeframe}_${formatISTDate(Date.now())}.png`;
    a.click();
  };

  const handleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleRangePreset = (preset: RangePreset) => {
    setActiveRange(preset);
    const { fromDate: nextFrom, toDate: nextTo } = computePresetRange(preset);
    setFromDate(nextFrom);
    setToDate(nextTo);
  };

  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedId) ?? null,
    [drawings, selectedId]
  );

  const activeOhlc = error ? null : hoverOhlc ?? lastOhlc;
  const changePts = activeOhlc ? activeOhlc.close - activeOhlc.open : 0;
  const changePct =
    activeOhlc && activeOhlc.open !== 0 ? (changePts / activeOhlc.open) * 100 : 0;
  const isUp = changePts >= 0;
  const badgeStatus = computeBadgeStatus({
    dataSource,
    feedStatus: health?.feedStatus ?? 'disconnected',
    marketOpen,
    lastTickUtc: health?.lastTickUtc ?? null,
    nowUtc: clockUtc,
  });
  const isQuickTf = QUICK_TIMEFRAMES.includes(timeframe);
  const styleBarTopOffset =
    liveForming || lastBarIncomplete || (!marketOpen && lastOhlc)
      ? 66
      : 38;
  const lastTickLabel = health?.lastTickUtc
    ? formatIST(health.lastTickUtc, { includeDate: false })
    : '—';
  const showLastCloseLabel =
    !marketOpen && !error && !replayActive && Boolean(lastOhlc);
  const currentReplayTs =
    replayActive && fullCandles[replayIndex]
      ? fullCandles[replayIndex].timestampUtc
      : null;
  const atLatestReplayCandle =
    replayActive && fullCandles.length > 0 && replayIndex >= fullCandles.length - 1;

  return (
    <div
      ref={rootRef}
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-page)' }}
    >
      {/* Slide-over navigation menu drawer */}
      <ChartMenuDrawer
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onNavigate={onNavigate}
      />

      {/* 1. Top Toolbar — exact order: Menu | Logo | Search | 1m 5m 15m 30m | TF Dropdown | Strategy | Chart Type | Undo Redo | Screenshot Fullscreen */}
      <div
        className="flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto px-2.5"
        style={{ backgroundColor: 'var(--bg-panel)' }}
      >
        {/* Menu button */}
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          title="Menu"
          aria-label="Open menu"
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
        >
          <Menu className="h-4 w-4" strokeWidth={1.9} />
        </button>

        {/* Small AlgoQuant logo (returns to landing screen) */}
        <div className="shrink-0 px-1">
          <AlgoQuantLogo size="sm" onClick={() => onNavigate('landing')} />
        </div>

        <div className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

        {/* Symbol search */}
        <div className="shrink-0">
          <InstrumentPicker value={instrument} onSelect={onSelectInstrument} />
        </div>

        <div className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

        {/* Quick timeframe buttons: 1m, 5m, 15m, 30m */}
        <div className="flex shrink-0 items-center gap-0.5">
          {QUICK_TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className="font-mono-tabular flex h-7 cursor-pointer items-center justify-center rounded px-2 text-xs font-semibold transition-all"
                style={{
                  background: active ? 'var(--green-gradient)' : 'transparent',
                  color: active ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                }}
                onMouseEnter={(e) => {
                  if (!active) {
                    e.currentTarget.style.background = 'var(--bg-elevated)';
                    e.currentTarget.style.color = 'var(--text-primary)';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!active) {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.color = 'var(--text-secondary)';
                  }
                }}
              >
                {tf}
              </button>
            );
          })}
        </div>

        {/* Grouped Timeframe Dropdown (all 19 timeframes) */}
        <div className="shrink-0">
          <TimeframeDropdown
            value={timeframe}
            onChange={setTimeframe}
            highlightTrigger={!isQuickTf}
          />
        </div>

        <div className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

        {/* Strategy button (right after timeframe drop-down) */}
        <div className="shrink-0">
          <StrategyPopover
            overlaysVisible={overlaysVisible}
            onToggleGlobalOverlays={setOverlaysVisible}
            overlayCounts={overlayCounts}
          />
        </div>

        {/* SMC Structure Analysis button & portal popover */}
        <div className="shrink-0">
          <SmcPanel
            visibility={smcVisibility}
            onChangeVisibility={setSmcVisibility}
            config={smcConfig}
            onChangeConfig={setSmcConfig}
            detectionCount={smcAnalysis.detections.length}
            skippedPartialSessionDate={smcAnalysis.skippedPartialSessionDate}
            onOpenVerification={() => setVerificationOpen(true)}
          />
        </div>

        {/* TradingView-style Replay button */}
        <button
          type="button"
          data-testid="replay-button"
          onClick={() => {
            if (replayActive || replaySelectingStart) {
              handleExitReplay();
            } else {
              setReplaySelectingStart(true);
            }
          }}
          className="flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded px-2 text-xs font-semibold transition-all"
          style={{
            background:
              replayActive || replaySelectingStart
                ? 'var(--green-gradient)'
                : 'transparent',
            color:
              replayActive || replaySelectingStart
                ? 'var(--text-on-accent)'
                : 'var(--text-primary)',
          }}
          title="Bar Replay (step candle by candle with zero lookahead)"
        >
          <Rewind className="h-3.5 w-3.5" strokeWidth={1.85} />
          <span>Replay</span>
        </button>

        {/* Paper Trade button opening floating order ticket over the chart */}
        <button
          type="button"
          onClick={() => setTradeTicketOpen((v) => !v)}
          className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-all"
          style={{
            background: tradeTicketOpen ? 'var(--green-gradient)' : 'var(--bg-elevated)',
            color: tradeTicketOpen ? 'var(--text-on-accent)' : 'var(--text-primary)',
          }}
        >
          <Wallet className="h-3.5 w-3.5" strokeWidth={1.85} />
          <span>Trade</span>
        </button>

        {/* Master Auto trading toggle */}
        <AutoTradingToggle
          compact
          enabled={Boolean(paperSummary?.autoTradingEnabled)}
          disabled={autoToggleBusy}
          onToggle={handleToggleAutoTrading}
        />

        <div className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

        {/* Chart type selector */}
        <div className="flex shrink-0 items-center gap-0.5">
          {(
            [
              { id: 'candles', label: 'Candles', icon: ChartCandlestick },
              { id: 'bars', label: 'Bars', icon: ChartColumn },
              { id: 'line', label: 'Line', icon: ChartLine },
            ] as const
          ).map((ct) => {
            const Icon = ct.icon;
            const active = chartType === ct.id;
            return (
              <button
                key={ct.id}
                type="button"
                title={ct.label}
                aria-label={ct.label}
                onClick={() => setChartType(ct.id)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors"
                style={{
                  background: active ? 'var(--green-gradient)' : 'transparent',
                  color: active ? 'var(--text-on-accent)' : 'var(--text-primary)',
                }}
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

        <div className="h-5 w-px shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

        {/* Undo / Redo */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-35"
          >
            <Undo2 className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-35"
          >
            <Redo2 className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Data source + Last tick time + Screenshot / Fullscreen */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div
            data-testid="toolbar-data-source"
            className="font-mono-tabular hidden items-center gap-2 rounded border px-2 py-0.5 text-[11px] lg:flex"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span
              className="font-semibold"
              style={{
                color: badgeStatus === 'LIVE' ? 'var(--tv-up)' : 'var(--text-muted)',
              }}
            >
              {dataSource}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">
              ·
            </span>
            <span className="text-[var(--text-muted)]" data-testid="toolbar-last-tick">
              Tick {lastTickLabel}
            </span>
          </div>

          <button
            type="button"
            title="Download chart screenshot (PNG)"
            aria-label="Screenshot"
            onClick={handleScreenshot}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <Camera className="h-4 w-4" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            aria-label="Fullscreen"
            onClick={handleFullscreen}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Maximize2 className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>

      {/* Thin green gradient accent line directly under top toolbar */}
      <div className="h-[2px] w-full shrink-0" style={{ background: 'var(--green-gradient)' }} />

      {paperSummary?.circuitBreaker?.status === 'LOCKED' &&
        paperSummary.circuitBreakerSettings && (
          <div className="shrink-0 px-3 pt-2" style={{ backgroundColor: 'var(--chart-bg)' }}>
            <LockedBanner
              state={paperSummary.circuitBreaker}
              settings={paperSummary.circuitBreakerSettings}
              onRequestOverride={() => setOverrideOpen(true)}
            />
          </div>
        )}

      {/* 2 & 3. Main Body: Left Drawing Toolbar + Chart Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <DrawingToolbar
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          magnetEnabled={magnetEnabled}
          onToggleMagnet={() => setMagnetEnabled((v) => !v)}
          locked={drawingsLocked}
          onToggleLock={() => setDrawingsLocked((v) => !v)}
          hidden={drawingsHidden}
          onToggleHide={() => setDrawingsHidden((v) => !v)}
          onRemoveAll={handleRemoveAll}
          drawingCount={drawings.length}
        />

        {/* Chart Pane */}
        <div
          className="relative min-w-0 flex-1 overflow-hidden"
          style={{
            backgroundColor: 'var(--chart-bg)',
            cursor:
              activeTool === 'eraser'
                ? 'not-allowed'
                : phase === 'dragging'
                  ? 'grabbing'
                  : activeTool !== 'cursor'
                    ? 'crosshair'
                    : 'default',
          }}
        >
          {/* Lightweight Charts Canvas — single capture-phase pointer state machine attached directly here */}
          <div ref={containerRef} className="h-full w-full" style={{ touchAction: 'none' }} />

          {/* Top-left TradingView Legend Line */}
          <div className="pointer-events-none absolute left-3 top-2.5 z-20 flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                {instrument.symbol}
              </span>
              <span className="font-mono-tabular text-[var(--text-muted)]">
                {formatTimeframeLabel(timeframe)}
              </span>
              <span className="text-[var(--text-muted)]">{instrument.exchange}</span>
              <span
                data-testid="chart-status-badge"
                className="font-mono-tabular rounded border px-1.5 text-[10px] font-semibold tracking-wide"
                style={{
                  backgroundColor:
                    badgeStatus === 'LIVE' ? 'var(--tv-up-soft)' : 'var(--bg-elevated)',
                  borderColor:
                    badgeStatus === 'LIVE' ? 'var(--tv-up)' : 'var(--border-strong)',
                  color:
                    badgeStatus === 'LIVE' ? 'var(--tv-up)' : 'var(--text-muted)',
                }}
              >
                {badgeStatus}
              </span>

              {/* SMC Structure Trend Legend Badge */}
              {visibleCandles.length > 0 && !error && (
                <span
                  data-testid="smc-trend-badge"
                  className="font-mono-tabular rounded border px-1.5 text-[10px] font-semibold tracking-wide"
                  style={{
                    backgroundColor:
                      smcAnalysis.structureTrend === 'Bullish'
                        ? 'var(--tv-up-soft)'
                        : smcAnalysis.structureTrend === 'Bearish'
                          ? 'rgba(242, 54, 69, 0.14)'
                          : 'var(--bg-elevated)',
                    borderColor:
                      smcAnalysis.structureTrend === 'Bullish'
                        ? 'var(--tv-up)'
                        : smcAnalysis.structureTrend === 'Bearish'
                          ? 'var(--tv-down)'
                          : 'var(--border-strong)',
                    color:
                      smcAnalysis.structureTrend === 'Bullish'
                        ? 'var(--tv-up)'
                        : smcAnalysis.structureTrend === 'Bearish'
                          ? 'var(--tv-down)'
                          : 'var(--text-muted)',
                  }}
                >
                  Structure: {smcAnalysis.structureTrend}
                </span>
              )}

              {activeOhlc && !error && (
                <div className="font-mono-tabular flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="text-[var(--text-muted)]">
                    O <span style={{ color: isUp ? 'var(--tv-up)' : 'var(--tv-down)' }}>{activeOhlc.open.toFixed(2)}</span>
                  </span>
                  <span className="text-[var(--text-muted)]">
                    H <span style={{ color: isUp ? 'var(--tv-up)' : 'var(--tv-down)' }}>{activeOhlc.high.toFixed(2)}</span>
                  </span>
                  <span className="text-[var(--text-muted)]">
                    L <span style={{ color: isUp ? 'var(--tv-up)' : 'var(--tv-down)' }}>{activeOhlc.low.toFixed(2)}</span>
                  </span>
                  <span className="text-[var(--text-muted)]">
                    C <span style={{ color: isUp ? 'var(--tv-up)' : 'var(--tv-down)' }}>{activeOhlc.close.toFixed(2)}</span>
                  </span>
                  <span
                    className="font-medium"
                    style={{ color: isUp ? 'var(--tv-up)' : 'var(--tv-down)' }}
                  >
                    {isUp ? '+' : ''}
                    {changePts.toFixed(2)} ({isUp ? '+' : ''}
                    {changePct.toFixed(2)}%)
                  </span>
                  {!isIndex && (
                    <span className="text-[var(--text-muted)]">
                      Vol <span className="text-[var(--text-primary)]">{formatNumberIN(Math.round(activeOhlc.volume))}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {showLastCloseLabel && lastOhlc && (
              <div
                data-testid="last-close-label"
                className="font-mono-tabular flex items-center gap-2 text-[11px] text-[var(--text-muted)]"
              >
                <span>
                  Last close{' '}
                  <strong className="text-[var(--text-primary)]">
                    {lastOhlc.close.toFixed(2)}
                  </strong>{' '}
                  · {formatIST(lastOhlc.timeUtc, { includeSeconds: false })}
                </span>
              </div>
            )}

            {liveForming ? (
              <div className="font-mono-tabular flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <span style={{ color: 'var(--accent-amber-text)' }}>
                  Forming {liveForming.timeframe} (incomplete)
                </span>
                <span>
                  LTP {liveForming.close.toFixed(2)} · {liveForming.tickCount} ticks
                </span>
              </div>
            ) : !error && (derivedFrom || lastBarIncomplete) ? (
              <div className="font-mono-tabular flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                {derivedFrom && (
                  <span>Aggregated from {formatTimeframeLabel(derivedFrom)}</span>
                )}
                {lastBarIncomplete && (
                  <span style={{ color: 'var(--accent-amber-text)' }}>
                    Last bar incomplete
                  </span>
                )}
              </div>
            ) : null}
          </div>

          {/* Floating Drawing Style Bar when a drawing is selected */}
          {selectedDrawing && phase !== 'dragging' && (
            <div className="absolute left-3 z-30" style={{ top: `${styleBarTopOffset}px` }}>
              <DrawingStyleBar
                drawing={selectedDrawing}
                onUpdate={(patch) => {
                  const snap = [...machineRef.current.getDrawings()];
                  const next = drawings.map((d) =>
                    d.id === selectedDrawing.id ? { ...d, ...patch } : d
                  );
                  machineRef.current.setDrawings(next);
                  setUndoStack((prev) => [...prev.slice(-79), snap]);
                  setRedoStack([]);
                  setDrawings(next);
                  drawingPrimitiveRef.current?.setState({
                    drawings: next,
                    preview: null,
                    selectedId,
                    hidden: drawingsHidden,
                    candles: candlesRef.current,
                  });
                }}
                onDelete={handleDeleteSelected}
              />
            </div>
          )}

          {/* Active tool placement hint */}
          {activeTool !== 'cursor' && (
            <div
              className="pointer-events-none absolute bottom-10 left-3 z-20 rounded border px-2.5 py-1 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {activeTool === 'eraser'
                ? 'Click any drawing to erase · Esc to exit'
                : `Placing ${activeTool.replace(/_/g, ' ')} (${getRequiredPointCount(activeTool)} clicks)${magnetEnabled ? ' · Magnet ON' : ''} · Esc to cancel`}
            </div>
          )}

          {/* Bottom-right Zoom "+" and "−" buttons just above the time scale */}
          <div className="absolute bottom-9 right-20 z-20 flex items-center gap-1">
            <button
              type="button"
              title="Zoom out"
              aria-label="Zoom out"
              onClick={() => handleZoom(1.3)}
              className="zoom-btn flex h-7 w-7 cursor-pointer items-center justify-center rounded-md shadow-md"
            >
              <Minus className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              title="Zoom in"
              aria-label="Zoom in"
              onClick={() => handleZoom(0.75)}
              className="zoom-btn flex h-7 w-7 cursor-pointer items-center justify-center rounded-md shadow-md"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>

          {/* SMC Detection Hover Tooltip */}
          {smcHoverTooltip && (
            <div
              data-testid="smc-tooltip"
              className="pointer-events-none absolute z-30 max-w-[280px] rounded-md border p-2.5 text-[11px] shadow-2xl"
              style={{
                left: `${Math.min(Math.max(12, smcHoverTooltip.x + 14), 600)}px`,
                top: `${Math.max(12, smcHoverTooltip.y - 12)}px`,
                backgroundColor: 'rgba(22, 22, 22, 0.96)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{smcHoverTooltip.detection.label}</span>
                <span
                  className="capitalize"
                  style={{
                    color:
                      smcHoverTooltip.detection.direction === 'bullish'
                        ? 'var(--tv-up)'
                        : smcHoverTooltip.detection.direction === 'bearish'
                          ? 'var(--tv-down)'
                          : 'var(--text-secondary)',
                  }}
                >
                  {smcHoverTooltip.detection.direction}
                </span>
              </div>
              <div className="font-mono-tabular mt-1 text-[var(--text-secondary)]">
                Price: {smcHoverTooltip.detection.price.toFixed(2)}
              </div>
              <div className="mt-1 leading-snug text-[var(--text-primary)]">
                {smcHoverTooltip.detection.why}
              </div>
              <div className="font-mono-tabular mt-1.5 space-y-0.5 border-t pt-1 text-[10px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>Forming: {formatDateTimeIST(smcHoverTooltip.detection.formingTime)}</div>
                <div>Confirmed: {formatDateTimeIST(smcHoverTooltip.detection.confirmedTime)}</div>
              </div>
            </div>
          )}

          {missingCredentials && (
            <div className="absolute inset-0 z-40 overflow-auto">
              <AngelSetupScreen
                health={health}
                onOpenConnectionTest={() => onNavigate('connection')}
                onRetry={() => loadCandles(true)}
              />
            </div>
          )}

          {error && !missingCredentials && (
            <div
              role="alert"
              data-testid="chart-error-state"
              className="absolute inset-0 z-30 flex items-center justify-center p-6"
              style={{ backgroundColor: 'rgba(15, 15, 15, 0.94)' }}
            >
              <div
                className="max-w-lg rounded-lg border p-6 text-center shadow-2xl"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--tv-down)',
                }}
              >
                <div
                  className="text-sm font-semibold"
                  style={{ color: 'var(--tv-down)' }}
                >
                  Unable to load real market data ({dataSource})
                </div>
                <p className="mt-2 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
                  {error}
                </p>
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  No prices or simulated candles are shown. Verify your Angel One SmartAPI
                  credentials and connection.
                </p>
                <div className="mt-4 flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => loadCandles(true)}
                    className="green-gradient-bg cursor-pointer rounded-md px-3.5 py-1.5 text-xs font-semibold transition-all hover:brightness-110"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('connection')}
                    className="cursor-pointer rounded-md border px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    Open Connection Test
                  </button>
                </div>
              </div>
            </div>
          )}

          {loading && !missingCredentials && (
            <div
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center text-xs text-[var(--text-muted)]"
              style={{ backgroundColor: 'rgba(15, 15, 15, 0.55)' }}
            >
              Loading candles...
            </div>
          )}
        </div>
      </div>

      {/* TradingView-style Replay Bar */}
      <ReplayBar
        selectingStart={replaySelectingStart}
        active={replayActive}
        playing={replayPlaying}
        speed={replaySpeed}
        currentIndex={replayIndex}
        totalCandles={fullCandles.length}
        currentTimestampUtc={currentReplayTs}
        atLatestCandle={atLatestReplayCandle}
        marketOpen={marketOpen}
        onTogglePlay={() => setReplayPlaying((v) => !v)}
        onStepBack={() => {
          setReplayPlaying(false);
          setReplayIndex((prev) => {
            const next = Math.max(0, prev - 1);
            replayTimestampRef.current = fullCandles[next]?.timestampUtc ?? null;
            return next;
          });
        }}
        onStepForward={() => {
          setReplayPlaying(false);
          setReplayIndex((prev) => {
            const next = Math.min(Math.max(0, fullCandles.length - 1), prev + 1);
            replayTimestampRef.current = fullCandles[next]?.timestampUtc ?? null;
            return next;
          });
        }}
        onChangeSpeed={setReplaySpeed}
        onJumpToDateTime={handleReplayJumpDateTime}
        onJumpNextSession={handleReplayJumpNextSession}
        onContinueLive={handleExitReplay}
        onExit={handleExitReplay}
      />

      {/* SMC Verification Drawer (Detections table, CSV compare, Export CSV) */}
      <SmcVerificationDrawer
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        candles={visibleCandles}
        detections={smcAnalysis.detections}
        symbol={instrument.symbol}
        timeframe={timeframe}
        onZoomToEvent={handleZoomToEvent}
      />

      {/* 5. Bottom Range Bar + Live IST Clock */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-4 border-t px-3"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-0.5 overflow-x-auto">
          {RANGE_PRESETS.map((preset) => {
            const active = preset === activeRange;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => handleRangePreset(preset)}
                className="font-mono-tabular cursor-pointer whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={{
                  background: active ? 'var(--green-gradient)' : 'transparent',
                  color: active ? 'var(--text-on-accent)' : 'var(--text-muted)',
                }}
                onMouseEnter={(e) => {
                  if (!active) {
                    e.currentTarget.style.backgroundColor = 'var(--bg-elevated)';
                    e.currentTarget.style.color = 'var(--text-primary)';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!active) {
                    e.currentTarget.style.backgroundColor = 'transparent';
                    e.currentTarget.style.color = 'var(--text-muted)';
                  }
                }}
              >
                {preset}
              </button>
            );
          })}
        </div>

        <div className="font-mono-tabular flex shrink-0 items-center gap-2.5 text-[11px] text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => setLiveEnabled((v) => !v)}
            title="Toggle live feed updates"
            className="flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-semibold transition-all"
            style={{
              background: liveEnabled ? 'var(--green-gradient)' : 'var(--bg-elevated)',
              color: liveEnabled ? 'var(--text-on-accent)' : 'var(--text-muted)',
            }}
          >
            <Radio className="h-3 w-3" />
            {liveEnabled ? 'Feed' : 'Paused'}
          </button>

          <button
            type="button"
            title="Refetch candles"
            aria-label="Refetch candles"
            disabled={loading}
            onClick={() => loadCandles(true)}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {liveTick && allowLiveUpdates && !error && (
            <span className="hidden sm:inline">
              LTP <strong className="text-[var(--text-primary)]">{liveTick.ltp.toFixed(2)}</strong>
            </span>
          )}
          <span className="text-[var(--text-primary)]">
            {formatIST(clockUtc, { includeDate: false })}
          </span>
        </div>
      </div>

      <FloatingOrderTicket
        open={tradeTicketOpen}
        onClose={() => setTradeTicketOpen(false)}
        instrument={instrument}
        lastPrice={liveTick?.ltp ?? lastOhlc?.close ?? null}
        circuitBreaker={paperSummary?.circuitBreaker ?? null}
        circuitBreakerSettings={paperSummary?.circuitBreakerSettings ?? null}
        onRequestOverride={() => setOverrideOpen(true)}
        onOrderPlaced={() => {
          void refreshPositionLines();
          void refreshPaperRiskState();
        }}
      />

      {paperSummary?.circuitBreaker && paperSummary.circuitBreakerSettings && (
        <OverrideRiskModal
          open={overrideOpen}
          onClose={() => setOverrideOpen(false)}
          state={paperSummary.circuitBreaker}
          settings={paperSummary.circuitBreakerSettings}
          todayPnl={paperSummary.todayPnl}
          onConfirmOverride={handleConfirmOverride}
        />
      )}
    </div>
  );
}
