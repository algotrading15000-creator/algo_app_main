// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CandleQueryResponse, Instrument, Timeframe } from '../src/shared/types.ts';

const mockGetCandles = vi.fn<
  (params: {
    token: string;
    exchange: string;
    timeframe: Timeframe;
    fromUtc: number;
    toUtc: number;
    refresh?: boolean;
  }) => Promise<CandleQueryResponse>
>();
const mockGetStrategies = vi.fn();

vi.mock('../src/lib/api.ts', () => ({
  api: {
    getHealth: vi.fn().mockResolvedValue({
      dataSource: 'ANGEL',
      dataSourceError: null,
      badgeStatus: 'MARKET CLOSED',
      dataMode: 'LIVE',
      loginStatus: 'authenticated',
      feedStatus: 'connected',
      lastError: null,
      lastTickUtc: null,
      secondsSinceLastTick: null,
      marketOpen: false,
      staleTickWarning: false,
      reconnectCount: 0,
      subscriptions: [],
      instrumentCount: 19,
      lastInstrumentRefreshUtc: null,
      envConfigured: false,
      envStatus: [],
    }),
    searchInstruments: vi.fn().mockResolvedValue({
      items: [],
      totalCount: 0,
      lastRefreshUtc: null,
      mode: 'LIVE',
    }),
    getCandles: (params: Parameters<typeof mockGetCandles>[0]) => mockGetCandles(params),
    subscribeFeed: vi.fn().mockResolvedValue({ subscriptions: [] }),
    getDrawings: vi.fn().mockResolvedValue({ drawings: [] }),
    saveDrawings: vi.fn().mockResolvedValue({ saved: 0 }),
    getStrategies: () => mockGetStrategies(),
    getStrategyTemplateReadme: vi.fn().mockResolvedValue({ content: '# Template README' }),
    updateStrategyPref: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('lightweight-charts', () => {
  const noop = () => {};
  const makeSeries = () => ({
    setData: noop,
    update: noop,
    applyOptions: noop,
    attachPrimitive: noop,
    detachPrimitive: noop,
    priceToCoordinate: () => 100,
    coordinateToPrice: () => 24000,
  });
  const makeTimeScale = () => ({
    fitContent: noop,
    getVisibleLogicalRange: () => ({ from: 0, to: 10 }),
    setVisibleLogicalRange: noop,
    logicalToCoordinate: () => 100,
    coordinateToLogical: () => 5,
    timeToCoordinate: () => 100,
    subscribeVisibleLogicalRangeChange: noop,
    unsubscribeVisibleLogicalRangeChange: noop,
    applyOptions: noop,
  });
  return {
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Normal: 0 },
    LineStyle: { Solid: 0, Dashed: 2 },
    CandlestickSeries: 'CandlestickSeries',
    BarSeries: 'BarSeries',
    LineSeries: 'LineSeries',
    HistogramSeries: 'HistogramSeries',
    createChart: () => ({
      addSeries: makeSeries,
      removeSeries: noop,
      applyOptions: noop,
      timeScale: makeTimeScale,
      priceScale: () => ({ applyOptions: noop }),
      subscribeCrosshairMove: noop,
      unsubscribeCrosshairMove: noop,
      subscribeClick: noop,
      unsubscribeClick: noop,
      takeScreenshot: () => {
        const c = document.createElement('canvas');
        c.toDataURL = () => 'data:image/png;base64,';
        return c;
      },
      remove: noop,
    }),
  };
});

import { TimeframeDropdown } from '../src/components/chart/TimeframeDropdown.tsx';
import { StrategyPopover } from '../src/components/chart/StrategyPopover.tsx';
import { ChartScreen } from '../src/components/ChartScreen.tsx';

const TEST_INSTRUMENT: Instrument = {
  token: '99926000',
  exchange: 'NSE',
  symbol: 'Nifty 50',
  name: 'NIFTY 50',
  instrumentType: 'INDEX',
  lotSize: 1,
  tickSize: 0.05,
  expiry: null,
  strike: null,
  updatedAtUtc: 0,
};

const EXPECTED_GROUPS: Record<string, string[]> = {
  Minutes: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'],
  Hours: ['1h', '2h', '3h', '4h'],
  Days: ['1D', '2D', '3D', '5D', '10D', '15D', '30D'],
};

function makeCandleResponse(tf: Timeframe): CandleQueryResponse {
  return {
    token: TEST_INSTRUMENT.token,
    exchange: TEST_INSTRUMENT.exchange,
    timeframe: tf,
    mode: 'LIVE',
    isIndex: true,
    fromUtc: 1700000000000,
    toUtc: 1700100000000,
    fetchedFromProvider: false,
    chunksFetched: 0,
    formingCandle: null,
    candles: [
      {
        token: TEST_INSTRUMENT.token,
        exchange: TEST_INSTRUMENT.exchange,
        timeframe: tf,
        timestampUtc: 1700050000000,
        open: 24300,
        high: 24350,
        low: 24280,
        close: 24340,
        volume: 1000,
      },
    ],
  };
}

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function dispatchPointerDown(target: Element) {
  fireEvent.pointerDown(target);
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  mockGetCandles.mockReset();
  mockGetCandles.mockImplementation(async (params) => makeCandleResponse(params.timeframe));
  mockGetStrategies.mockReset();
  mockGetStrategies.mockResolvedValue({
    strategies: [],
    templateReadmePath: 'src/strategies/_template/README.md',
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TimeframeDropdown', () => {
  it('renders menu in a document.body fixed portal with all 19 items grouped as Minutes, Hours and Days', () => {
    const onChange = vi.fn();
    const { container } = render(
      <div className="h-11 overflow-x-auto">
        <TimeframeDropdown value="5m" onChange={onChange} />
      </div>
    );

    const trigger = screen.getByRole('button', { name: /timeframe 5m/i });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const listbox = screen.getByRole('listbox', { name: /timeframes/i });
    // Mounted in document.body, NOT inside the clipping overflow-x-auto wrapper
    expect(listbox.parentElement).toBe(document.body);
    expect(container.contains(listbox)).toBe(false);
    expect(listbox.style.position).toBe('fixed');
    expect(Number(listbox.style.zIndex)).toBeGreaterThanOrEqual(1000);

    // Check all 3 groups and exact 19 items
    const allOptions = within(listbox).getAllByRole('option');
    expect(allOptions).toHaveLength(19);

    for (const [groupName, labels] of Object.entries(EXPECTED_GROUPS)) {
      const group = within(listbox).getByRole('group', { name: groupName });
      const groupOptions = within(group).getAllByRole('option');
      expect(groupOptions.map((o) => o.textContent?.replace('✓', '').trim())).toEqual(labels);
    }

    // Selected item is highlighted
    const selectedOpt = within(listbox).getByRole('option', { name: /^5m\b/ });
    expect(selectedOpt).toHaveAttribute('aria-selected', 'true');
  });

  it('toggles closed on second click, closes on Escape, and closes only on pointerdown outside both trigger and menu', () => {
    const onChange = vi.fn();
    render(
      <div>
        <div data-testid="outside-area">outside</div>
        <TimeframeDropdown value="15m" onChange={onChange} />
      </div>
    );

    const trigger = screen.getByRole('button', { name: /timeframe 15m/i });

    // Open -> click again closes
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // Open -> pointerdown on trigger or inside menu keeps it open
    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    dispatchPointerDown(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    dispatchPointerDown(listbox);
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    // pointerdown outside closes
    dispatchPointerDown(screen.getByTestId('outside-area'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // Escape closes and restores focus to trigger
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it('supports ArrowDown, ArrowUp and Enter keyboard navigation', () => {
    const onChange = vi.fn();
    render(<TimeframeDropdown value="30m" onChange={onChange} />);

    const trigger = screen.getByRole('button', { name: /timeframe 30m/i });
    fireEvent.click(trigger);

    const listbox = screen.getByRole('listbox');
    expect(listbox).toHaveAttribute('aria-activedescendant', 'tf-option-30m');

    // ArrowDown moves 30m -> 45m
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(listbox).toHaveAttribute('aria-activedescendant', 'tf-option-45m');

    // ArrowDown moves 45m -> 1h
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(listbox).toHaveAttribute('aria-activedescendant', 'tf-option-1h');

    // ArrowUp moves 1h -> 45m
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(listbox).toHaveAttribute('aria-activedescendant', 'tf-option-45m');

    // Enter selects 45m and closes menu
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('45m');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('handles unknown timeframe values safely without crashing', () => {
    const onChange = vi.fn();
    render(
      <TimeframeDropdown
        value={'99z' as unknown as Timeframe}
        onChange={onChange}
      />
    );

    const trigger = screen.getByRole('button', { name: /timeframe 99z/i });
    expect(trigger).toHaveTextContent('99z');

    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(19);
    expect(options.every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
  });
});

describe('StrategyPopover portal', () => {
  it('renders dialog in document.body with fixed positioning and closes on outside pointerdown or Escape', async () => {
    const { container } = render(
      <div>
        <div data-testid="outside">outside</div>
        <div className="h-11 overflow-x-auto">
          <StrategyPopover
            overlaysVisible={true}
            onToggleGlobalOverlays={vi.fn()}
            overlayCounts={{ zones: 0, markers: 0, lines: 0 }}
          />
        </div>
      </div>
    );

    const trigger = screen.getByRole('button', { name: /strategy/i });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: /strategies/i });
    expect(dialog.parentElement).toBe(document.body);
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.style.position).toBe('fixed');
    expect(Number(dialog.style.zIndex)).toBeGreaterThanOrEqual(1000);

    await waitFor(() => {
      expect(mockGetStrategies).toHaveBeenCalledTimes(1);
    });

    // Inside pointerdown does not close
    dispatchPointerDown(dialog);
    expect(screen.getByRole('dialog', { name: /strategies/i })).toBeInTheDocument();

    // Outside pointerdown closes
    dispatchPointerDown(screen.getByTestId('outside'));
    expect(screen.queryByRole('dialog', { name: /strategies/i })).not.toBeInTheDocument();

    // Escape closes and restores focus
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: /strategies/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /strategies/i })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('ChartScreen timeframe controls', () => {
  it('opens dropdown above the toolbar, selects 45m to reload candles, and keeps quick buttons 1m, 5m, 15m, 30m working', async () => {
    render(
      <ChartScreen
        instrument={TEST_INSTRUMENT}
        onSelectInstrument={vi.fn()}
        onNavigate={vi.fn()}
        health={null}
        ticksByKey={{}}
        formingByKey={{}}
        lastClosedCandle={null}
      />
    );

    // Initial load defaults to 5m
    await waitFor(() => {
      expect(mockGetCandles).toHaveBeenCalledWith(
        expect.objectContaining({ token: '99926000', exchange: 'NSE', timeframe: '5m' })
      );
    });

    // Open timeframe drop-down from top toolbar
    const tfTrigger = screen.getByRole('button', { name: /timeframe 5m/i });
    fireEvent.click(tfTrigger);

    const listbox = screen.getByRole('listbox', { name: /timeframes/i });
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.style.position).toBe('fixed');

    // Verify all 19 options grouped as Minutes, Hours, Days
    expect(within(listbox).getAllByRole('option')).toHaveLength(19);
    for (const [groupName, labels] of Object.entries(EXPECTED_GROUPS)) {
      const group = within(listbox).getByRole('group', { name: groupName });
      expect(within(group).getAllByRole('option')).toHaveLength(labels.length);
    }

    // Select 45m and verify chart reloads with 45m
    fireEvent.click(within(listbox).getByRole('option', { name: '45m' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mockGetCandles).toHaveBeenLastCalledWith(
        expect.objectContaining({ token: '99926000', exchange: 'NSE', timeframe: '45m' })
      );
    });
    expect(screen.getByRole('button', { name: /timeframe 45m/i })).toBeInTheDocument();

    // Quick buttons 1m, 5m, 15m, 30m still work
    for (const tf of ['1m', '5m', '15m', '30m'] as Timeframe[]) {
      const quickBtn = screen.getByRole('button', { name: tf });
      fireEvent.click(quickBtn);
      await waitFor(() => {
        expect(mockGetCandles).toHaveBeenLastCalledWith(
          expect.objectContaining({ token: '99926000', exchange: 'NSE', timeframe: tf })
        );
      });
    }
  });
});
