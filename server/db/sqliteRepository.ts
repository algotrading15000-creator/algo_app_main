import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  Candle,
  ExchangeSegment,
  Instrument,
  InstrumentType,
  Timeframe,
} from '../../src/shared/types.ts';
import type {
  InstrumentQueryOptions,
  MarketDataRepository,
  StrategyPrefRecord,
} from './repository.ts';
import type {
  DrawingPoint,
  DrawingRecord,
  DrawingStyle,
  DrawingType,
} from '../../src/shared/drawingTypes.ts';

interface DrawingRow {
  id: string;
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  type: DrawingType;
  points_json: string;
  style_json: string;
  text: string | null;
  created_at: number;
  updated_at: number;
}

interface InstrumentRow {
  token: string;
  symbol: string;
  name: string;
  exchange: ExchangeSegment;
  instrument_type: InstrumentType;
  lot_size: number;
  tick_size: number;
  expiry: string | null;
  strike: number | null;
  updated_at: number;
}

interface CandleRow {
  token: string;
  exchange: ExchangeSegment;
  timeframe: Timeframe;
  timestamp_utc: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export class SqliteMarketDataRepository implements MarketDataRepository {
  private readonly db: Database.Database;

  constructor(sqlitePath: string) {
    const dir = path.dirname(sqlitePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(sqlitePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS instruments (
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        symbol TEXT NOT NULL,
        name TEXT NOT NULL,
        instrument_type TEXT NOT NULL,
        lot_size INTEGER NOT NULL DEFAULT 1,
        tick_size REAL NOT NULL DEFAULT 0.05,
        expiry TEXT,
        strike REAL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (token, exchange)
      );

      CREATE INDEX IF NOT EXISTS idx_instruments_symbol ON instruments (symbol);
      CREATE INDEX IF NOT EXISTS idx_instruments_name ON instruments (name);
      CREATE INDEX IF NOT EXISTS idx_instruments_type ON instruments (instrument_type);

      CREATE TABLE IF NOT EXISTS candles (
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        timestamp_utc INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL DEFAULT 0,
        UNIQUE (token, timeframe, timestamp_utc)
      );

      CREATE INDEX IF NOT EXISTS idx_candles_lookup
        ON candles (token, exchange, timeframe, timestamp_utc);

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS drawings (
        id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        type TEXT NOT NULL,
        points_json TEXT NOT NULL,
        style_json TEXT NOT NULL,
        text TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_drawings_series
        ON drawings (token, exchange, timeframe);

      CREATE TABLE IF NOT EXISTS strategy_prefs (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        show_overlays INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  upsertInstruments(instruments: Instrument[]): number {
    if (instruments.length === 0) return 0;

    const stmt = this.db.prepare(`
      INSERT INTO instruments (
        token, exchange, symbol, name, instrument_type, lot_size, tick_size, expiry, strike, updated_at
      ) VALUES (
        @token, @exchange, @symbol, @name, @instrumentType, @lotSize, @tickSize, @expiry, @strike, @updatedAtUtc
      )
      ON CONFLICT (token, exchange) DO UPDATE SET
        symbol = excluded.symbol,
        name = excluded.name,
        instrument_type = excluded.instrument_type,
        lot_size = excluded.lot_size,
        tick_size = excluded.tick_size,
        expiry = excluded.expiry,
        strike = excluded.strike,
        updated_at = excluded.updated_at
    `);

    const tx = this.db.transaction((rows: Instrument[]) => {
      for (const row of rows) {
        stmt.run(row);
      }
    });
    tx(instruments);
    return instruments.length;
  }

  searchInstruments(options: InstrumentQueryOptions): Instrument[] {
    const conditions: string[] = [];
    const params: Record<string, string | number> = {};

    if (options.query && options.query.trim().length > 0) {
      const q = `%${options.query.trim().toUpperCase()}%`;
      conditions.push('(UPPER(symbol) LIKE @q OR UPPER(name) LIKE @q OR token LIKE @q)');
      params.q = q;
    }

    if (options.instrumentType) {
      conditions.push('instrument_type = @instrumentType');
      params.instrumentType = options.instrumentType;
    }

    if (options.exchange) {
      conditions.push('exchange = @exchange');
      params.exchange = options.exchange;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    params.limit = limit;

    // Sort indices first, then equities, then futures for snappy lookup.
    const sql = `
      SELECT token, exchange, symbol, name, instrument_type, lot_size, tick_size, expiry, strike, updated_at
      FROM instruments
      ${whereClause}
      ORDER BY
        CASE instrument_type WHEN 'INDEX' THEN 0 WHEN 'EQUITY' THEN 1 ELSE 2 END,
        symbol ASC
      LIMIT @limit
    `;

    const rows = this.db.prepare(sql).all(params) as InstrumentRow[];
    return rows.map((r) => this.mapInstrumentRow(r));
  }

  getInstrumentByToken(token: string, exchange?: ExchangeSegment): Instrument | null {
    const row = exchange
      ? (this.db
          .prepare(
            `SELECT token, exchange, symbol, name, instrument_type, lot_size, tick_size, expiry, strike, updated_at
             FROM instruments WHERE token = ? AND exchange = ? LIMIT 1`
          )
          .get(token, exchange) as InstrumentRow | undefined)
      : (this.db
          .prepare(
            `SELECT token, exchange, symbol, name, instrument_type, lot_size, tick_size, expiry, strike, updated_at
             FROM instruments WHERE token = ? LIMIT 1`
          )
          .get(token) as InstrumentRow | undefined);

    return row ? this.mapInstrumentRow(row) : null;
  }

  getInstrumentCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM instruments').get() as {
      cnt: number;
    };
    return row.cnt;
  }

  upsertCandles(candles: Candle[]): number {
    if (candles.length === 0) return 0;

    // Unique key (token, timeframe, timestamp_utc) prevents duplicates on re-fetch.
    const stmt = this.db.prepare(`
      INSERT INTO candles (
        token, exchange, timeframe, timestamp_utc, open, high, low, close, volume
      ) VALUES (
        @token, @exchange, @timeframe, @timestampUtc, @open, @high, @low, @close, @volume
      )
      ON CONFLICT (token, timeframe, timestamp_utc) DO UPDATE SET
        exchange = excluded.exchange,
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume
    `);

    const tx = this.db.transaction((rows: Candle[]) => {
      for (const row of rows) {
        stmt.run(row);
      }
    });
    tx(candles);
    return candles.length;
  }

  getCandles(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc?: number;
    toUtc?: number;
  }): Candle[] {
    const conditions = ['token = @token', 'exchange = @exchange', 'timeframe = @timeframe'];
    const bind: Record<string, string | number> = {
      token: params.token,
      exchange: params.exchange,
      timeframe: params.timeframe,
    };

    if (typeof params.fromUtc === 'number') {
      conditions.push('timestamp_utc >= @fromUtc');
      bind.fromUtc = params.fromUtc;
    }
    if (typeof params.toUtc === 'number') {
      conditions.push('timestamp_utc <= @toUtc');
      bind.toUtc = params.toUtc;
    }

    const sql = `
      SELECT token, exchange, timeframe, timestamp_utc, open, high, low, close, volume
      FROM candles
      WHERE ${conditions.join(' AND ')}
      ORDER BY timestamp_utc ASC
    `;

    const rows = this.db.prepare(sql).all(bind) as CandleRow[];
    return rows.map((r) => ({
      token: r.token,
      exchange: r.exchange,
      timeframe: r.timeframe,
      timestampUtc: r.timestamp_utc,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume,
    }));
  }

  getCandleBounds(
    token: string,
    exchange: ExchangeSegment,
    timeframe: Timeframe
  ): { minTs: number | null; maxTs: number | null; count: number } {
    const row = this.db
      .prepare(
        `SELECT MIN(timestamp_utc) as minTs, MAX(timestamp_utc) as maxTs, COUNT(*) as cnt
         FROM candles WHERE token = ? AND exchange = ? AND timeframe = ?`
      )
      .get(token, exchange, timeframe) as {
      minTs: number | null;
      maxTs: number | null;
      cnt: number;
    };
    return {
      minTs: row.minTs,
      maxTs: row.maxTs,
      count: row.cnt,
    };
  }

  getDrawings(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
  }): DrawingRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, token, exchange, timeframe, type, points_json, style_json, text, created_at, updated_at
         FROM drawings
         WHERE token = ? AND exchange = ? AND timeframe = ?
         ORDER BY created_at ASC`
      )
      .all(params.token, params.exchange, params.timeframe) as DrawingRow[];

    return rows.map((r) => ({
      id: r.id,
      token: r.token,
      exchange: r.exchange,
      timeframe: r.timeframe,
      type: r.type,
      points: JSON.parse(r.points_json) as DrawingPoint[],
      style: JSON.parse(r.style_json) as DrawingStyle,
      text: r.text ?? undefined,
      createdAtUtc: r.created_at,
      updatedAtUtc: r.updated_at,
    }));
  }

  replaceDrawingsForSeries(
    token: string,
    exchange: ExchangeSegment,
    timeframe: Timeframe,
    drawings: DrawingRecord[]
  ): number {
    const deleteStmt = this.db.prepare(
      'DELETE FROM drawings WHERE token = ? AND exchange = ? AND timeframe = ?'
    );
    const insertStmt = this.db.prepare(`
      INSERT INTO drawings (
        id, token, exchange, timeframe, type, points_json, style_json, text, created_at, updated_at
      ) VALUES (
        @id, @token, @exchange, @timeframe, @type, @pointsJson, @styleJson, @text, @createdAtUtc, @updatedAtUtc
      )
      ON CONFLICT (id) DO UPDATE SET
        token = excluded.token,
        exchange = excluded.exchange,
        timeframe = excluded.timeframe,
        type = excluded.type,
        points_json = excluded.points_json,
        style_json = excluded.style_json,
        text = excluded.text,
        updated_at = excluded.updated_at
    `);

    const tx = this.db.transaction((rows: DrawingRecord[]) => {
      deleteStmt.run(token, exchange, timeframe);
      for (const d of rows) {
        insertStmt.run({
          id: d.id,
          token,
          exchange,
          timeframe,
          type: d.type,
          pointsJson: JSON.stringify(d.points),
          styleJson: JSON.stringify(d.style),
          text: d.text ?? null,
          createdAtUtc: d.createdAtUtc,
          updatedAtUtc: d.updatedAtUtc,
        });
      }
    });
    tx(drawings);
    return drawings.length;
  }

  deleteDrawing(id: string): boolean {
    const info = this.db.prepare('DELETE FROM drawings WHERE id = ?').run(id);
    return info.changes > 0;
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, Date.now());
  }

  getStrategyPrefs(): StrategyPrefRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, enabled, show_overlays, updated_at FROM strategy_prefs ORDER BY id ASC'
      )
      .all() as { id: string; enabled: number; show_overlays: number; updated_at: number }[];
    return rows.map((r) => ({
      id: r.id,
      enabled: Boolean(r.enabled),
      showOverlays: Boolean(r.show_overlays),
      updatedAtUtc: r.updated_at,
    }));
  }

  upsertStrategyPref(pref: StrategyPrefRecord): StrategyPrefRecord {
    this.db
      .prepare(
        `INSERT INTO strategy_prefs (id, enabled, show_overlays, updated_at)
         VALUES (@id, @enabled, @showOverlays, @updatedAtUtc)
         ON CONFLICT (id) DO UPDATE SET
           enabled = excluded.enabled,
           show_overlays = excluded.show_overlays,
           updated_at = excluded.updated_at`
      )
      .run({
        id: pref.id,
        enabled: pref.enabled ? 1 : 0,
        showOverlays: pref.showOverlays ? 1 : 0,
        updatedAtUtc: pref.updatedAtUtc,
      });
    return pref;
  }

  close(): void {
    this.db.close();
  }

  private mapInstrumentRow(r: InstrumentRow): Instrument {
    return {
      token: r.token,
      symbol: r.symbol,
      name: r.name,
      exchange: r.exchange,
      instrumentType: r.instrument_type,
      lotSize: r.lot_size,
      tickSize: r.tick_size,
      expiry: r.expiry,
      strike: r.strike,
      updatedAtUtc: r.updated_at,
    };
  }
}
