import { describe, expect, it } from 'vitest';
import { CandleBuilder } from '../src/shared/candleBuilder.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';
import type { Candle, Tick } from '../src/shared/types.ts';

function makeTick(
  dateStr: string,
  h: number,
  m: number,
  s: number,
  ltp: number,
  volumeToday?: number
): Tick {
  return {
    token: '99926000',
    exchange: 'NSE',
    ltp,
    volumeToday,
    timestampUtc: istDateTimeToUtcMs(dateStr, h, m, s),
    mode: 'LIVE',
  };
}

describe('CandleBuilder', () => {
  it('ignores pre-market ticks before 09:15 IST and does not emit early', () => {
    const closed: Candle[] = [];
    const builder = new CandleBuilder({
      onCandleClose: (c) => closed.push(c),
    });

    builder.processTick(makeTick('2026-01-12', 9, 14, 59, 24000));
    expect(builder.getFormingCandle('99926000', '1m')).toBeNull();
    expect(builder.getFormingCandle('99926000', '5m')).toBeNull();
    expect(closed).toHaveLength(0);
  });

  it('builds forming 1m and 5m candles separately and emits only when closed', () => {
    const closed: Candle[] = [];
    const builder = new CandleBuilder({
      onCandleClose: (c) => closed.push(c),
    });

    // Inside 09:15 candle
    builder.processTick(makeTick('2026-01-12', 9, 15, 5, 24000, 100));
    builder.processTick(makeTick('2026-01-12', 9, 15, 30, 24020, 150));
    builder.processTick(makeTick('2026-01-12', 9, 15, 50, 23990, 220));

    // Nothing should be emitted yet
    expect(closed).toHaveLength(0);

    const f1 = builder.getFormingCandle('99926000', '1m');
    expect(f1).not.toBeNull();
    expect(f1?.isComplete).toBe(false);
    expect(f1?.open).toBe(24000);
    expect(f1?.high).toBe(24020);
    expect(f1?.low).toBe(23990);
    expect(f1?.close).toBe(23990);
    expect(f1?.volume).toBe(120); // 220 - 100

    // Tick at 09:16:02 closes the 09:15 1m bar, keeps 09:15 5m forming
    builder.processTick(makeTick('2026-01-12', 9, 16, 2, 24005, 260));
    expect(closed).toHaveLength(1);
    expect(closed[0].timeframe).toBe('1m');
    expect(closed[0].timestampUtc).toBe(istDateTimeToUtcMs('2026-01-12', 9, 15, 0));
    expect(closed[0].high).toBe(24020);
    expect(closed[0].low).toBe(23990);
    expect(closed[0].close).toBe(23990);

    const f5 = builder.getFormingCandle('99926000', '5m');
    expect(f5?.isComplete).toBe(false);
    expect(f5?.open).toBe(24000);
    expect(f5?.close).toBe(24005);

    // Tick at 09:20:00 closes both 09:16 1m and 09:15 5m
    builder.processTick(makeTick('2026-01-12', 9, 20, 0, 24050, 400));
    expect(closed).toHaveLength(3);
    const closed5m = closed.find((c) => c.timeframe === '5m');
    expect(closed5m?.timestampUtc).toBe(istDateTimeToUtcMs('2026-01-12', 9, 15, 0));
    expect(closed5m?.open).toBe(24000);
    expect(closed5m?.high).toBe(24020);
    expect(closed5m?.low).toBe(23990);
    expect(closed5m?.close).toBe(24005);
  });

  it('closes final session candles at 15:30:00 IST and ignores post-market ticks', () => {
    const closed: Candle[] = [];
    const builder = new CandleBuilder({
      onCandleClose: (c) => closed.push(c),
    });

    builder.processTick(makeTick('2026-01-12', 15, 29, 10, 24100));
    builder.processTick(makeTick('2026-01-12', 15, 29, 55, 24110));
    expect(closed).toHaveLength(0);

    // Tick right at 15:30:00 closes forming 1m (15:29) and 5m (15:25)
    builder.processTick(makeTick('2026-01-12', 15, 30, 0, 24150));
    expect(closed).toHaveLength(2);
    expect(closed[0].close).toBe(24110); // post-close tick price must NOT contaminate closing bar
    expect(builder.getFormingCandle('99926000', '1m')).toBeNull();
    expect(builder.getFormingCandle('99926000', '5m')).toBeNull();

    // Post-market tick ignored
    builder.processTick(makeTick('2026-01-12', 15, 45, 0, 24500));
    expect(closed).toHaveLength(2);
    expect(builder.getFormingCandle('99926000', '1m')).toBeNull();
  });

  it('flushes expired candles when session ends without further ticks', () => {
    const closed: Candle[] = [];
    const builder = new CandleBuilder({
      onCandleClose: (c) => closed.push(c),
    });

    builder.processTick(makeTick('2026-01-12', 15, 29, 10, 24120));
    const flushed = builder.flushExpired(istDateTimeToUtcMs('2026-01-12', 15, 30, 1));
    expect(flushed).toHaveLength(2);
    expect(builder.getAllFormingCandles()).toHaveLength(0);
  });

  it('ignores out-of-order ticks from an already-closed bucket and skips empty buckets', () => {
    const closed: Candle[] = [];
    const builder = new CandleBuilder({
      onCandleClose: (c) => closed.push(c),
    });

    builder.processTick(makeTick('2026-01-12', 9, 15, 10, 100));
    builder.processTick(makeTick('2026-01-12', 9, 18, 10, 110)); // 3-minute jump
    // Only the 09:15 bar closes; no phantom bars emitted for 09:16 or 09:17
    const closed1m = closed.filter((c) => c.timeframe === '1m');
    expect(closed1m).toHaveLength(1);
    expect(closed1m[0].timestampUtc).toBe(istDateTimeToUtcMs('2026-01-12', 9, 15, 0));

    // Late tick belonging to 09:16 should be ignored while 09:18 is forming
    builder.processTick(makeTick('2026-01-12', 9, 16, 40, 999));
    expect(builder.getFormingCandle('99926000', '1m')?.open).toBe(110);
  });
});
