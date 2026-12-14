import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  ChargeChangeHistoryEntry,
  ChargeConfig,
  ChargeVersionRecord,
  CircuitBreakerSettings,
  CircuitBreakerState,
  EmailSettings,
  EquitySnapshot,
  ExecutionSettings,
  LedgerEntry,
  LedgerEntryType,
  OrderRecord,
  PaperAccount,
  PaperSettingsBundle,
  PositionRecord,
  ReportLogEntry,
  RiskEventRecord,
  RiskEventType,
  RiskSettings,
  StrategySignalRecord,
  TradeRecord,
  TradeSegment,
} from '../../src/shared/paperTypes.ts';
import type { DataSource } from '../../src/shared/types.ts';
import { createDefaultChargeConfig, diffChargeConfigs } from '../../src/shared/charges.ts';
import { formatISTDate } from '../../src/shared/time.ts';
import { getResendConfig } from '../config.ts';

export const DEFAULT_RISK_SETTINGS: RiskSettings = {
  defaultStartingCapital: 100000,
  maxOpenPositions: 5,
  maxDailyLoss: 5000,
  futuresMarginPct: 15,
  killSwitchActive: false,
};

export const DEFAULT_EXECUTION_SETTINGS: ExecutionSettings = {
  slippagePoints: 0.5,
  fillDelayMs: 0,
  squareOffTimeIst: '15:20',
};

export const DEFAULT_EMAIL_SETTINGS: Omit<
  EmailSettings,
  'resendApiKeyConfigured' | 'fromEmailConfigured'
> = {
  enabled: false,
  recipients: [],
  sendTimeIst: '15:45',
  lastSendStatus: 'never',
  lastSendError: null,
  lastSentAtUtc: null,
};

export const DEFAULT_CIRCUIT_BREAKER_SETTINGS: CircuitBreakerSettings = {
  enabled: true,
  maxConsecutiveLosses: 2,
  maxDailyLossesEnabled: false,
  maxDailyLosses: 4,
  autoResetNextTradingDay: true,
  overrideCooldownMinutes: 15,
  maxOverridesPerDay: 1,
  postOverrideLossLimit: 1,
};

export function createDefaultCircuitBreakerState(todayIst: string): CircuitBreakerState {
  return {
    status: 'OPEN',
    lockedAtUtc: null,
    lockReason: null,
    lockDateIst: null,
    currentLossStreak: 0,
    postOverrideLossStreak: 0,
    overrideActive: false,
    dailyLossCount: 0,
    dailyLossAmount: 0,
    overridesUsedToday: 0,
    statsDateIst: todayIst,
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export class PaperStore {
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
      CREATE TABLE IF NOT EXISTS paper_accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        starting_capital REAL NOT NULL,
        status TEXT NOT NULL,
        created_at_utc INTEGER NOT NULL,
        archived_at_utc INTEGER
      );

      CREATE TABLE IF NOT EXISTS paper_ledger (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        timestamp_utc INTEGER NOT NULL,
        entry_type TEXT NOT NULL,
        amount REAL NOT NULL,
        balance_after REAL NOT NULL,
        ref_id TEXT,
        description TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_ledger_account ON paper_ledger (account_id, timestamp_utc);

      CREATE TABLE IF NOT EXISTS paper_orders (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        symbol TEXT NOT NULL,
        instrument_type TEXT NOT NULL,
        segment TEXT NOT NULL,
        side TEXT NOT NULL,
        order_type TEXT NOT NULL,
        quantity_lots INTEGER NOT NULL,
        lot_size INTEGER NOT NULL,
        quantity_units INTEGER NOT NULL,
        limit_price REAL,
        trigger_price REAL,
        stop_loss_price REAL,
        target_price REAL,
        status TEXT NOT NULL,
        reject_reason TEXT,
        fill_price REAL,
        fill_time_utc INTEGER,
        slippage_applied REAL NOT NULL DEFAULT 0,
        created_at_utc INTEGER NOT NULL,
        updated_at_utc INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_orders_account ON paper_orders (account_id, created_at_utc);

      CREATE TABLE IF NOT EXISTS paper_positions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        symbol TEXT NOT NULL,
        instrument_type TEXT NOT NULL,
        segment TEXT NOT NULL,
        side TEXT NOT NULL,
        quantity_lots INTEGER NOT NULL,
        lot_size INTEGER NOT NULL,
        quantity_units INTEGER NOT NULL,
        avg_entry_price REAL NOT NULL,
        stop_loss_price REAL,
        target_price REAL,
        margin_used REAL NOT NULL,
        realized_pnl REAL NOT NULL DEFAULT 0,
        opened_at_utc INTEGER NOT NULL,
        updated_at_utc INTEGER NOT NULL,
        is_open INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_paper_positions_account ON paper_positions (account_id, is_open);

      CREATE TABLE IF NOT EXISTS paper_trades (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        position_id TEXT,
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        symbol TEXT NOT NULL,
        instrument_type TEXT NOT NULL,
        segment TEXT NOT NULL,
        side TEXT NOT NULL,
        action TEXT NOT NULL,
        quantity_lots INTEGER NOT NULL,
        lot_size INTEGER NOT NULL,
        quantity_units INTEGER NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL,
        price REAL NOT NULL,
        gross_pnl REAL NOT NULL,
        brokerage REAL NOT NULL,
        stt_ctt REAL NOT NULL,
        exchange_tx_charge REAL NOT NULL,
        sebi_turnover_fee REAL NOT NULL,
        stamp_duty REAL NOT NULL,
        gst REAL NOT NULL,
        other_charges REAL NOT NULL,
        total_charges REAL NOT NULL,
        net_pnl REAL NOT NULL,
        executed_at_utc INTEGER NOT NULL,
        data_source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_trades_account ON paper_trades (account_id, executed_at_utc);

      CREATE TABLE IF NOT EXISTS paper_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at_utc INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS paper_risk_events (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        date_ist TEXT NOT NULL,
        event_type TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at_utc INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_risk_date ON paper_risk_events (date_ist, created_at_utc);

      CREATE TABLE IF NOT EXISTS paper_data_source_log (
        date_ist TEXT PRIMARY KEY,
        used_mock INTEGER NOT NULL DEFAULT 0,
        updated_at_utc INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS paper_equity_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL,
        date_ist TEXT NOT NULL,
        timestamp_utc INTEGER NOT NULL,
        equity REAL NOT NULL,
        cash REAL NOT NULL,
        unrealized_pnl REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_eq_date ON paper_equity_snapshots (account_id, date_ist, timestamp_utc);

      CREATE TABLE IF NOT EXISTS report_log (
        date_ist TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        generated_at_utc INTEGER NOT NULL,
        sent_at_utc INTEGER,
        send_status TEXT NOT NULL,
        send_error TEXT,
        recipients_json TEXT NOT NULL DEFAULT '[]',
        mode TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS charge_config_versions (
        version INTEGER PRIMARY KEY AUTOINCREMENT,
        effective_from_utc INTEGER NOT NULL,
        changed_by TEXT NOT NULL,
        summary TEXT NOT NULL,
        config_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS charge_change_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version INTEGER NOT NULL,
        changed_at_utc INTEGER NOT NULL,
        changed_by TEXT NOT NULL,
        segment TEXT NOT NULL,
        field TEXT NOT NULL,
        old_value TEXT NOT NULL,
        new_value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategy_signals (
        id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        exchange TEXT NOT NULL,
        symbol TEXT NOT NULL,
        instrument_type TEXT NOT NULL,
        segment TEXT NOT NULL,
        side TEXT NOT NULL,
        quantity_lots INTEGER NOT NULL,
        strategy_name TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        order_id TEXT,
        message TEXT NOT NULL,
        created_at_utc INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_strategy_signals_ts ON strategy_signals (created_at_utc);
    `);

    // Additive safe column migrations for existing databases
    this.ensureColumn('paper_positions', 'open_charges', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('paper_orders', 'reduce_only', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('paper_orders', 'origin', "TEXT NOT NULL DEFAULT 'MANUAL'");
    this.ensureColumn('paper_trades', 'charge_version', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('paper_trades', 'round_trip_net_pnl', 'REAL');
    this.ensureColumn('paper_risk_events', 'pnl_at_event', 'REAL');
    this.ensureColumn('paper_risk_events', 'streak_count', 'INTEGER');

    // Seed initial charge version 1 if empty
    const verCount = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM charge_config_versions`)
      .get() as { cnt: number };
    if (verCount.cnt === 0) {
      const existing = this.getSetting<ChargeConfig>('charge_config', createDefaultChargeConfig());
      this.db
        .prepare(
          `INSERT INTO charge_config_versions (effective_from_utc, changed_by, summary, config_json)
           VALUES (?, ?, ?, ?)`
        )
        .run(0, 'System', 'Initial default charge configuration (UNVERIFIED)', JSON.stringify(existing));
    }
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  close(): void {
    this.db.close();
  }

  // --- Accounts ---

  getActiveAccount(nowUtc = Date.now()): PaperAccount {
    const row = this.db
      .prepare(`SELECT * FROM paper_accounts WHERE status = 'active' ORDER BY created_at_utc DESC LIMIT 1`)
      .get() as Record<string, unknown> | undefined;

    if (row) {
      return {
        id: String(row.id),
        name: String(row.name),
        startingCapital: Number(row.starting_capital),
        status: row.status as 'active' | 'archived',
        createdAtUtc: Number(row.created_at_utc),
        archivedAtUtc: row.archived_at_utc === null ? null : Number(row.archived_at_utc),
      };
    }

    const risk = this.getRiskSettings();
    return this.createAccount(risk.defaultStartingCapital, nowUtc);
  }

  createAccount(startingCapital: number, nowUtc = Date.now(), name = 'Paper Account'): PaperAccount {
    const id = makeId('acc');
    const cleanCapital = Math.max(1000, Math.round(startingCapital * 100) / 100);
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO paper_accounts (id, name, starting_capital, status, created_at_utc, archived_at_utc)
           VALUES (?, ?, ?, 'active', ?, NULL)`
        )
        .run(id, name, cleanCapital, nowUtc);

      this.appendLedgerEntry({
        accountId: id,
        timestampUtc: nowUtc,
        entryType: 'CAPITAL',
        amount: cleanCapital,
        refId: id,
        description: 'Starting paper trading capital',
      });
    });
    tx();

    return {
      id,
      name,
      startingCapital: cleanCapital,
      status: 'active',
      createdAtUtc: nowUtc,
      archivedAtUtc: null,
    };
  }

  resetAccount(startingCapital: number, nowUtc = Date.now()): {
    archivedAccountId: string;
    newAccount: PaperAccount;
  } {
    const current = this.getActiveAccount(nowUtc);
    let newAccount!: PaperAccount;
    const tx = this.db.transaction(() => {
      this.db
        .prepare(`UPDATE paper_accounts SET status = 'archived', archived_at_utc = ? WHERE id = ?`)
        .run(nowUtc, current.id);

      // Clear kill switch flag on fresh reset
      const risk = this.getRiskSettings();
      this.saveRiskSettings({ ...risk, defaultStartingCapital: startingCapital, killSwitchActive: false });

      newAccount = this.createAccount(startingCapital, nowUtc, 'Paper Account');
    });
    tx();
    return { archivedAccountId: current.id, newAccount };
  }

  // --- Ledger ---

  appendLedgerEntry(params: {
    accountId: string;
    timestampUtc: number;
    entryType: LedgerEntryType;
    amount: number;
    refId: string | null;
    description: string;
  }): LedgerEntry {
    const lastRow = this.db
      .prepare(
        `SELECT balance_after FROM paper_ledger WHERE account_id = ? ORDER BY rowid DESC LIMIT 1`
      )
      .get(params.accountId) as { balance_after: number } | undefined;

    const prevBalance = lastRow ? Number(lastRow.balance_after) : 0;
    const amount = Math.round((params.amount + Number.EPSILON) * 100) / 100;
    const balanceAfter = Math.round((prevBalance + amount + Number.EPSILON) * 100) / 100;
    const id = makeId('ldg');

    this.db
      .prepare(
        `INSERT INTO paper_ledger (id, account_id, timestamp_utc, entry_type, amount, balance_after, ref_id, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.accountId,
        params.timestampUtc,
        params.entryType,
        amount,
        balanceAfter,
        params.refId,
        params.description
      );

    return {
      id,
      accountId: params.accountId,
      timestampUtc: params.timestampUtc,
      entryType: params.entryType,
      amount,
      balanceAfter,
      refId: params.refId,
      description: params.description,
    };
  }

  getLedgerEntries(accountId: string): LedgerEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM paper_ledger WHERE account_id = ? ORDER BY rowid ASC`)
      .all(accountId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      timestampUtc: Number(r.timestamp_utc),
      entryType: r.entry_type as LedgerEntryType,
      amount: Number(r.amount),
      balanceAfter: Number(r.balance_after),
      refId: r.ref_id === null ? null : String(r.ref_id),
      description: String(r.description),
    }));
  }

  // --- Orders ---

  saveOrder(order: OrderRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO paper_orders (
          id, account_id, token, exchange, symbol, instrument_type, segment, side, order_type,
          quantity_lots, lot_size, quantity_units, limit_price, trigger_price, stop_loss_price, target_price,
          status, reject_reason, fill_price, fill_time_utc, slippage_applied, reduce_only, origin, created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        order.accountId,
        order.token,
        order.exchange,
        order.symbol,
        order.instrumentType,
        order.segment,
        order.side,
        order.orderType,
        order.quantityLots,
        order.lotSize,
        order.quantityUnits,
        order.limitPrice,
        order.triggerPrice,
        order.stopLossPrice,
        order.targetPrice,
        order.status,
        order.rejectReason,
        order.fillPrice,
        order.fillTimeUtc,
        order.slippageApplied,
        order.reduceOnly ? 1 : 0,
        order.origin ?? 'MANUAL',
        order.createdAtUtc,
        order.updatedAtUtc
      );
  }

  getOrders(accountId: string): OrderRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM paper_orders WHERE account_id = ? ORDER BY created_at_utc DESC, rowid DESC`)
      .all(accountId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      token: String(r.token),
      exchange: r.exchange as OrderRecord['exchange'],
      symbol: String(r.symbol),
      instrumentType: r.instrument_type as OrderRecord['instrumentType'],
      segment: r.segment as OrderRecord['segment'],
      side: r.side as OrderRecord['side'],
      orderType: r.order_type as OrderRecord['orderType'],
      quantityLots: Number(r.quantity_lots),
      lotSize: Number(r.lot_size),
      quantityUnits: Number(r.quantity_units),
      limitPrice: r.limit_price === null ? null : Number(r.limit_price),
      triggerPrice: r.trigger_price === null ? null : Number(r.trigger_price),
      stopLossPrice: r.stop_loss_price === null ? null : Number(r.stop_loss_price),
      targetPrice: r.target_price === null ? null : Number(r.target_price),
      status: r.status as OrderRecord['status'],
      rejectReason: r.reject_reason === null ? null : String(r.reject_reason),
      fillPrice: r.fill_price === null ? null : Number(r.fill_price),
      fillTimeUtc: r.fill_time_utc === null ? null : Number(r.fill_time_utc),
      slippageApplied: Number(r.slippage_applied),
      reduceOnly: Boolean(r.reduce_only),
      origin: (r.origin === 'AUTO' ? 'AUTO' : 'MANUAL') as 'MANUAL' | 'AUTO',
      createdAtUtc: Number(r.created_at_utc),
      updatedAtUtc: Number(r.updated_at_utc),
    }));
  }

  getOrderById(orderId: string): OrderRecord | null {
    const r = this.db
      .prepare(`SELECT * FROM paper_orders WHERE id = ?`)
      .get(orderId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return this.getOrders(String(r.account_id)).find((o) => o.id === orderId) ?? null;
  }

  // --- Positions ---

  savePosition(pos: Omit<PositionRecord, 'currentPrice' | 'unrealizedPnl'>): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO paper_positions (
          id, account_id, token, exchange, symbol, instrument_type, segment, side,
          quantity_lots, lot_size, quantity_units, avg_entry_price, stop_loss_price, target_price,
          margin_used, open_charges, realized_pnl, opened_at_utc, updated_at_utc, is_open
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        pos.id,
        pos.accountId,
        pos.token,
        pos.exchange,
        pos.symbol,
        pos.instrumentType,
        pos.segment,
        pos.side,
        pos.quantityLots,
        pos.lotSize,
        pos.quantityUnits,
        pos.avgEntryPrice,
        pos.stopLossPrice,
        pos.targetPrice,
        pos.marginUsed,
        pos.openCharges ?? 0,
        pos.realizedPnl,
        pos.openedAtUtc,
        pos.updatedAtUtc,
        pos.isOpen ? 1 : 0
      );
  }

  getOpenPositions(accountId: string): Omit<PositionRecord, 'currentPrice' | 'unrealizedPnl'>[] {
    const rows = this.db
      .prepare(`SELECT * FROM paper_positions WHERE account_id = ? AND is_open = 1 ORDER BY opened_at_utc ASC`)
      .all(accountId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      token: String(r.token),
      exchange: r.exchange as PositionRecord['exchange'],
      symbol: String(r.symbol),
      instrumentType: r.instrument_type as PositionRecord['instrumentType'],
      segment: r.segment as PositionRecord['segment'],
      side: r.side as PositionRecord['side'],
      quantityLots: Number(r.quantity_lots),
      lotSize: Number(r.lot_size),
      quantityUnits: Number(r.quantity_units),
      avgEntryPrice: Number(r.avg_entry_price),
      stopLossPrice: r.stop_loss_price === null ? null : Number(r.stop_loss_price),
      targetPrice: r.target_price === null ? null : Number(r.target_price),
      marginUsed: Number(r.margin_used),
      openCharges: Number(r.open_charges ?? 0),
      realizedPnl: Number(r.realized_pnl),
      openedAtUtc: Number(r.opened_at_utc),
      updatedAtUtc: Number(r.updated_at_utc),
      isOpen: Boolean(r.is_open),
    }));
  }

  // --- Trades ---

  saveTrade(t: TradeRecord): void {
    this.db
      .prepare(
        `INSERT INTO paper_trades (
          id, account_id, order_id, position_id, token, exchange, symbol, instrument_type, segment,
          side, action, quantity_lots, lot_size, quantity_units, entry_price, exit_price, price,
          gross_pnl, brokerage, stt_ctt, exchange_tx_charge, sebi_turnover_fee, stamp_duty,
          gst, other_charges, total_charges, net_pnl, charge_version, round_trip_net_pnl, executed_at_utc, data_source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        t.id,
        t.accountId,
        t.orderId,
        t.positionId,
        t.token,
        t.exchange,
        t.symbol,
        t.instrumentType,
        t.segment,
        t.side,
        t.action,
        t.quantityLots,
        t.lotSize,
        t.quantityUnits,
        t.entryPrice,
        t.exitPrice,
        t.price,
        t.grossPnl,
        t.brokerage,
        t.sttCtt,
        t.exchangeTxCharge,
        t.sebiTurnoverFee,
        t.stampDuty,
        t.gst,
        t.otherCharges,
        t.totalCharges,
        t.netPnl,
        t.chargeVersion ?? 1,
        t.roundTripNetPnl ?? null,
        t.executedAtUtc,
        t.dataSource
      );
  }

  getTrades(accountId: string, rangeUtc?: { fromUtc: number; toUtc: number }): TradeRecord[] {
    const rows = rangeUtc
      ? (this.db
          .prepare(
            `SELECT * FROM paper_trades WHERE account_id = ? AND executed_at_utc >= ? AND executed_at_utc <= ? ORDER BY executed_at_utc DESC, rowid DESC`
          )
          .all(accountId, rangeUtc.fromUtc, rangeUtc.toUtc) as Record<string, unknown>[])
      : (this.db
          .prepare(`SELECT * FROM paper_trades WHERE account_id = ? ORDER BY executed_at_utc DESC, rowid DESC`)
          .all(accountId) as Record<string, unknown>[]);

    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      orderId: String(r.order_id),
      positionId: r.position_id === null ? null : String(r.position_id),
      token: String(r.token),
      exchange: r.exchange as TradeRecord['exchange'],
      symbol: String(r.symbol),
      instrumentType: r.instrument_type as TradeRecord['instrumentType'],
      segment: r.segment as TradeRecord['segment'],
      side: r.side as TradeRecord['side'],
      action: r.action as TradeRecord['action'],
      quantityLots: Number(r.quantity_lots),
      lotSize: Number(r.lot_size),
      quantityUnits: Number(r.quantity_units),
      entryPrice: Number(r.entry_price),
      exitPrice: r.exit_price === null ? null : Number(r.exit_price),
      price: Number(r.price),
      grossPnl: Number(r.gross_pnl),
      brokerage: Number(r.brokerage),
      sttCtt: Number(r.stt_ctt),
      exchangeTxCharge: Number(r.exchange_tx_charge),
      sebiTurnoverFee: Number(r.sebi_turnover_fee),
      stampDuty: Number(r.stamp_duty),
      gst: Number(r.gst),
      otherCharges: Number(r.other_charges),
      totalCharges: Number(r.total_charges),
      netPnl: Number(r.net_pnl),
      chargeVersion: Number(r.charge_version ?? 1),
      roundTripNetPnl:
        r.round_trip_net_pnl === null || r.round_trip_net_pnl === undefined
          ? null
          : Number(r.round_trip_net_pnl),
      executedAtUtc: Number(r.executed_at_utc),
      dataSource: r.data_source as DataSource,
    }));
  }

  // --- Settings ---

  private getSetting<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare(`SELECT value_json FROM paper_settings WHERE key = ?`)
      .get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  private saveSetting<T>(key: string, value: T, nowUtc = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO paper_settings (key, value_json, updated_at_utc) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_utc = excluded.updated_at_utc`
      )
      .run(key, JSON.stringify(value), nowUtc);
  }

  getChargeConfig(): ChargeConfig {
    return this.getChargeVersionAt(Date.now()).config;
  }

  getLatestChargeVersionInfo(): ChargeVersionRecord {
    const row = this.db
      .prepare(`SELECT * FROM charge_config_versions ORDER BY version DESC LIMIT 1`)
      .get() as Record<string, unknown> | undefined;
    if (!row) {
      const cfg = createDefaultChargeConfig();
      return {
        version: 1,
        effectiveFromUtc: 0,
        changedBy: 'System',
        summary: 'Default',
        config: cfg,
      };
    }
    return {
      version: Number(row.version),
      effectiveFromUtc: Number(row.effective_from_utc),
      changedBy: String(row.changed_by),
      summary: String(row.summary),
      config: JSON.parse(String(row.config_json)) as ChargeConfig,
    };
  }

  /** Returns the charge config version effective at the given trade execution UTC timestamp. */
  getChargeVersionAt(timestampUtc: number): ChargeVersionRecord {
    const row = this.db
      .prepare(
        `SELECT * FROM charge_config_versions WHERE effective_from_utc <= ? ORDER BY effective_from_utc DESC, version DESC LIMIT 1`
      )
      .get(timestampUtc) as Record<string, unknown> | undefined;
    if (!row) return this.getLatestChargeVersionInfo();
    return {
      version: Number(row.version),
      effectiveFromUtc: Number(row.effective_from_utc),
      changedBy: String(row.changed_by),
      summary: String(row.summary),
      config: JSON.parse(String(row.config_json)) as ChargeConfig,
    };
  }

  /**
   * Saves a new versioned ChargeConfig with an effective-from timestamp and writes
   * field-level diffs to charge_change_history. Never recalculates past trades.
   */
  saveChargeConfig(
    config: ChargeConfig,
    changedBy = 'User',
    effectiveFromUtc = Date.now()
  ): ChargeConfig {
    const prev = this.getLatestChargeVersionInfo().config;
    const diffs = diffChargeConfigs(prev, config);
    const summary =
      diffs.length === 0
        ? 'No numeric changes (saved snapshot)'
        : `${diffs.length} field(s) updated`;

    const tx = this.db.transaction(() => {
      this.saveSetting('charge_config', config, effectiveFromUtc);
      const info = this.db
        .prepare(
          `INSERT INTO charge_config_versions (effective_from_utc, changed_by, summary, config_json)
           VALUES (?, ?, ?, ?)`
        )
        .run(effectiveFromUtc, changedBy, summary, JSON.stringify(config));
      const newVersion = Number(info.lastInsertRowid);

      const insertDiff = this.db.prepare(
        `INSERT INTO charge_change_history (version, changed_at_utc, changed_by, segment, field, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const d of diffs) {
        insertDiff.run(
          newVersion,
          effectiveFromUtc,
          changedBy,
          d.segment,
          d.field,
          d.oldValue,
          d.newValue
        );
      }
    });
    tx();
    return config;
  }

  listChargeVersions(limit = 50): ChargeVersionRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM charge_config_versions ORDER BY version DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      version: Number(r.version),
      effectiveFromUtc: Number(r.effective_from_utc),
      changedBy: String(r.changed_by),
      summary: String(r.summary),
      config: JSON.parse(String(r.config_json)) as ChargeConfig,
    }));
  }

  listChargeChangeHistory(limit = 200): ChargeChangeHistoryEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM charge_change_history ORDER BY id DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      version: Number(r.version),
      changedAtUtc: Number(r.changed_at_utc),
      changedBy: String(r.changed_by),
      segment: r.segment as TradeSegment | 'GLOBAL',
      field: String(r.field),
      oldValue: String(r.old_value),
      newValue: String(r.new_value),
    }));
  }

  getRiskSettings(): RiskSettings {
    const stored = this.getSetting<Partial<RiskSettings>>('risk_settings', {});
    return { ...DEFAULT_RISK_SETTINGS, ...stored };
  }

  saveRiskSettings(risk: RiskSettings): RiskSettings {
    this.saveSetting('risk_settings', risk);
    return risk;
  }

  getExecutionSettings(): ExecutionSettings {
    const stored = this.getSetting<Partial<ExecutionSettings>>('execution_settings', {});
    return { ...DEFAULT_EXECUTION_SETTINGS, ...stored };
  }

  saveExecutionSettings(exec: ExecutionSettings): ExecutionSettings {
    this.saveSetting('execution_settings', exec);
    return exec;
  }

  getCircuitBreakerSettings(): CircuitBreakerSettings {
    const stored = this.getSetting<Partial<CircuitBreakerSettings>>(
      'circuit_breaker_settings',
      {}
    );
    return { ...DEFAULT_CIRCUIT_BREAKER_SETTINGS, ...stored };
  }

  saveCircuitBreakerSettings(settings: CircuitBreakerSettings): CircuitBreakerSettings {
    this.saveSetting('circuit_breaker_settings', settings);
    return settings;
  }

  getCircuitBreakerState(todayIst = formatISTDate(Date.now())): CircuitBreakerState {
    const defaults = createDefaultCircuitBreakerState(todayIst);
    const stored = this.getSetting<Partial<CircuitBreakerState>>('circuit_breaker_state', {});
    return { ...defaults, ...stored };
  }

  saveCircuitBreakerState(state: CircuitBreakerState): CircuitBreakerState {
    this.saveSetting('circuit_breaker_state', state);
    return state;
  }

  getAutoTradingEnabled(): boolean {
    const stored = this.getSetting<{ enabled: boolean }>('auto_trading', { enabled: false });
    return Boolean(stored.enabled);
  }

  saveAutoTradingEnabled(enabled: boolean): boolean {
    this.saveSetting('auto_trading', { enabled: Boolean(enabled) });
    return Boolean(enabled);
  }

  saveStrategySignal(sig: StrategySignalRecord): void {
    this.db
      .prepare(
        `INSERT INTO strategy_signals (
          id, token, exchange, symbol, instrument_type, segment, side, quantity_lots,
          strategy_name, reason, status, order_id, message, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sig.id,
        sig.token,
        sig.exchange,
        sig.symbol,
        sig.instrumentType,
        sig.segment,
        sig.side,
        sig.quantityLots,
        sig.strategyName,
        sig.reason,
        sig.status,
        sig.orderId,
        sig.message,
        sig.createdAtUtc
      );
  }

  getStrategySignals(limit = 100): StrategySignalRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM strategy_signals ORDER BY created_at_utc DESC, rowid DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      token: String(r.token),
      exchange: r.exchange as StrategySignalRecord['exchange'],
      symbol: String(r.symbol),
      instrumentType: r.instrument_type as StrategySignalRecord['instrumentType'],
      segment: r.segment as StrategySignalRecord['segment'],
      side: r.side as StrategySignalRecord['side'],
      quantityLots: Number(r.quantity_lots),
      strategyName: String(r.strategy_name),
      reason: String(r.reason),
      status: r.status as StrategySignalRecord['status'],
      orderId: r.order_id === null ? null : String(r.order_id),
      message: String(r.message),
      createdAtUtc: Number(r.created_at_utc),
    }));
  }

  getEmailSettings(): EmailSettings {
    const stored = this.getSetting<
      Partial<Omit<EmailSettings, 'resendApiKeyConfigured' | 'fromEmailConfigured'>>
    >('email_settings', {});
    const resend = getResendConfig();
    return {
      ...DEFAULT_EMAIL_SETTINGS,
      ...stored,
      resendApiKeyConfigured: resend.apiKeyConfigured,
      fromEmailConfigured: resend.fromEmailConfigured,
    };
  }

  saveEmailSettings(
    patch: Partial<
      Pick<EmailSettings, 'enabled' | 'recipients' | 'sendTimeIst' | 'lastSendStatus' | 'lastSendError' | 'lastSentAtUtc'>
    >
  ): EmailSettings {
    const current = this.getSetting<
      Omit<EmailSettings, 'resendApiKeyConfigured' | 'fromEmailConfigured'>
    >('email_settings', DEFAULT_EMAIL_SETTINGS);
    const next = { ...DEFAULT_EMAIL_SETTINGS, ...current, ...patch };
    this.saveSetting('email_settings', next);
    return this.getEmailSettings();
  }

  getAllSettings(): PaperSettingsBundle {
    const latestCharge = this.getLatestChargeVersionInfo();
    return {
      charges: latestCharge.config,
      chargeVersion: latestCharge.version,
      chargeEffectiveFromUtc: latestCharge.effectiveFromUtc,
      risk: this.getRiskSettings(),
      execution: this.getExecutionSettings(),
      email: this.getEmailSettings(),
      circuitBreaker: this.getCircuitBreakerSettings(),
      autoTradingEnabled: this.getAutoTradingEnabled(),
    };
  }

  // --- Risk events (immutable append-only audit log) ---

  recordRiskEvent(params: {
    accountId: string;
    dateIst: string;
    eventType: RiskEventType;
    message: string;
    pnlAtEvent?: number | null;
    streakCount?: number | null;
    createdAtUtc?: number;
  }): RiskEventRecord {
    const entry: RiskEventRecord = {
      id: makeId('rsk'),
      accountId: params.accountId,
      dateIst: params.dateIst,
      eventType: params.eventType,
      message: params.message,
      pnlAtEvent: params.pnlAtEvent ?? null,
      streakCount: params.streakCount ?? null,
      createdAtUtc: params.createdAtUtc ?? Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO paper_risk_events (id, account_id, date_ist, event_type, message, pnl_at_event, streak_count, created_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.accountId,
        entry.dateIst,
        entry.eventType,
        entry.message,
        entry.pnlAtEvent,
        entry.streakCount,
        entry.createdAtUtc
      );
    return entry;
  }

  getRiskEventsByDate(dateIst: string): RiskEventRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM paper_risk_events WHERE date_ist = ? ORDER BY created_at_utc ASC, rowid ASC`)
      .all(dateIst) as Record<string, unknown>[];
    return rows.map((r) => this.mapRiskEventRow(r));
  }

  getAllRiskEvents(limit = 200): RiskEventRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM paper_risk_events ORDER BY created_at_utc DESC, rowid DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapRiskEventRow(r));
  }

  private mapRiskEventRow(r: Record<string, unknown>): RiskEventRecord {
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      dateIst: String(r.date_ist),
      eventType: r.event_type as RiskEventType,
      message: String(r.message),
      pnlAtEvent: r.pnl_at_event === null || r.pnl_at_event === undefined ? null : Number(r.pnl_at_event),
      streakCount: r.streak_count === null || r.streak_count === undefined ? null : Number(r.streak_count),
      createdAtUtc: Number(r.created_at_utc),
    };
  }

  // --- Equity curve snapshots ---

  recordEquitySnapshot(params: {
    accountId: string;
    dateIst: string;
    timestampUtc: number;
    equity: number;
    cash: number;
    unrealizedPnl: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO paper_equity_snapshots (account_id, date_ist, timestamp_utc, equity, cash, unrealized_pnl)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.accountId,
        params.dateIst,
        params.timestampUtc,
        params.equity,
        params.cash,
        params.unrealizedPnl
      );
  }

  getEquitySnapshotsForDate(accountId: string, dateIst: string): EquitySnapshot[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM paper_equity_snapshots WHERE account_id = ? AND date_ist = ? ORDER BY timestamp_utc ASC`
      )
      .all(accountId, dateIst) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      accountId: String(r.account_id),
      dateIst: String(r.date_ist),
      timestampUtc: Number(r.timestamp_utc),
      equity: Number(r.equity),
      cash: Number(r.cash),
      unrealizedPnl: Number(r.unrealized_pnl),
    }));
  }

  // --- Report Log (guarantees at most 1 scheduled email send per date) ---

  getReportLog(dateIst: string): ReportLogEntry | null {
    const r = this.db
      .prepare(`SELECT * FROM report_log WHERE date_ist = ?`)
      .get(dateIst) as Record<string, unknown> | undefined;
    if (!r) return null;
    return this.mapReportRow(r);
  }

  listReportLogs(): ReportLogEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM report_log ORDER BY date_ist DESC`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapReportRow(r));
  }

  upsertReportLog(entry: ReportLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO report_log (
          date_ist, file_name, file_path, generated_at_utc, sent_at_utc,
          send_status, send_error, recipients_json, mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(date_ist) DO UPDATE SET
          file_name = excluded.file_name,
          file_path = excluded.file_path,
          generated_at_utc = excluded.generated_at_utc,
          sent_at_utc = COALESCE(excluded.sent_at_utc, sent_at_utc),
          send_status = excluded.send_status,
          send_error = excluded.send_error,
          recipients_json = excluded.recipients_json,
          mode = excluded.mode`
      )
      .run(
        entry.dateIst,
        entry.fileName,
        entry.filePath,
        entry.generatedAtUtc,
        entry.sentAtUtc,
        entry.sendStatus,
        entry.sendError,
        JSON.stringify(entry.recipients),
        entry.mode
      );
  }

  private mapReportRow(r: Record<string, unknown>): ReportLogEntry {
    let recipients: string[] = [];
    try {
      recipients = JSON.parse(String(r.recipients_json ?? '[]')) as string[];
    } catch {
      recipients = [];
    }
    const filePath = String(r.file_path);
    return {
      dateIst: String(r.date_ist),
      fileName: String(r.file_name),
      filePath,
      generatedAtUtc: Number(r.generated_at_utc),
      sentAtUtc: r.sent_at_utc === null ? null : Number(r.sent_at_utc),
      sendStatus: r.send_status as ReportLogEntry['sendStatus'],
      sendError: r.send_error === null ? null : String(r.send_error),
      recipients,
      mode: r.mode as ReportLogEntry['mode'],
      fileExists: fs.existsSync(filePath),
    };
  }
}
