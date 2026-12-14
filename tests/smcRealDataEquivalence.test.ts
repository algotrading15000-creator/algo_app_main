import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/shared/types.ts';
import { formatISTDate } from '../src/shared/time.ts';
import {
  DEFAULT_SMC_CONFIG,
  analyzeSmcCandles,
  createDefaultSmcEngine,
  filterStartingPartialSession,
  type SmcEngineConfig,
} from '../src/smc-core/index.ts';

function loadLast5NiftySessionsFromSqlite(): Candle[] {
  const sqlitePath = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/market_data.sqlite');
  if (!fs.existsSync(sqlitePath)) {
    return [];
  }
  const db = new Database(sqlitePath, { readonly: true });
  try {
    const hasTable = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='candles'`)
      .get();
    if (!hasTable) return [];

    const rows = db
      .prepare(
        `SELECT token, exchange, timeframe, timestamp_utc, open, high, low, close, volume
         FROM candles
         WHERE token = '99926000' AND exchange = 'NSE' AND timeframe = '5m'
         ORDER BY timestamp_utc ASC`
      )
      .all() as {
      token: string;
      exchange: 'NSE';
      timeframe: '5m';
      timestamp_utc: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }[];

    if (rows.length === 0) return [];
    const byDate = new Map<string, Candle[]>();
    for (const r of rows) {
      const dateKey = formatISTDate(r.timestamp_utc);
      if (!byDate.has(dateKey)) byDate.set(dateKey, []);
      byDate.get(dateKey)!.push({
        token: r.token,
        exchange: r.exchange,
        timeframe: r.timeframe,
        timestampUtc: r.timestamp_utc,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
      });
    }
    const last5Dates = Array.from(byDate.keys()).sort().slice(-5);
    return last5Dates.flatMap((d) => byDate.get(d)!);
  } finally {
    db.close();
  }
}

describe('SMC real-data equivalence (SQLite Nifty 50 5m)', () => {
  it('batch and incremental runs match with identical confirmedTime across last 5 stored sessions', (ctx) => {
    const realCandles = loadLast5NiftySessionsFromSqlite();
    if (realCandles.length === 0) {
      console.warn(
        '[SKIP] No real Nifty 50 5m candles found in data/market_data.sqlite. Connect Angel One and fetch history to run this test.'
      );
      ctx.skip();
      return;
    }

    const config: SmcEngineConfig = {
      timeframe: '5m',
      ...DEFAULT_SMC_CONFIG,
      swings: { ...DEFAULT_SMC_CONFIG.swings },
      bos: { ...DEFAULT_SMC_CONFIG.bos },
    };

    const batch = analyzeSmcCandles(realCandles, config);
    const { candles: filtered } = filterStartingPartialSession(realCandles, '5m');
    const engine = createDefaultSmcEngine(config);

    const seenIncremental = new Map<string, { confirmedTime: number; type: string; price: number }>();
    for (const bar of filtered) {
      const step = engine.update(bar);
      for (const det of step.detections) {
        seenIncremental.set(det.id, {
          confirmedTime: det.confirmedTime,
          type: det.type,
          price: det.price,
        });
      }
    }

    // Exact count and identity match; nothing disappears from incremental output
    const incList = [...engine.getDetections()];
    expect(incList.length).toBe(batch.detections.length);
    for (let i = 0; i < batch.detections.length; i += 1) {
      expect(incList[i].id).toBe(batch.detections[i].id);
      expect(incList[i].type).toBe(batch.detections[i].type);
      expect(incList[i].confirmedTime).toBe(batch.detections[i].confirmedTime);
      expect(incList[i].formingTime).toBe(batch.detections[i].formingTime);
      expect(incList[i].price).toBe(batch.detections[i].price);
      expect(seenIncremental.has(batch.detections[i].id)).toBe(true);
    }
  });
});
