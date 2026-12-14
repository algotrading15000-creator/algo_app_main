import fs from 'fs';
import path from 'path';
import WebSocket from 'ws';
import * as OTPAuth from 'otpauth';
import type {
  Candle,
  ExchangeSegment,
  FeedStatus,
  Instrument,
  InstrumentType,
  SubscriptionItem,
  Tick,
  Timeframe,
} from '../../src/shared/types.ts';
import {
  MS_PER_DAY,
  parseAngelTimestampToUtc,
  timeframeToSmartApiInterval,
} from '../../src/shared/time.ts';
import { chunkDateRange } from '../../src/shared/chunking.ts';
import { getBaseTimeframe } from '../../src/shared/aggregation.ts';
import { getAngelCredentials, getAppPaths } from '../config.ts';
import { logger } from '../logger.ts';
import { RateLimiter, withRetry } from '../rateLimiter.ts';
import type { HistoricalFetchResult, MarketDataProvider, ProviderProfile } from './types.ts';

const SMARTAPI_BASE_URL = 'https://apiconnect.angelone.in';
const SMARTAPI_WS_URL = 'wss://smartapisocket.angelone.in/smart-stream';
const SCRIP_MASTER_URL =
  'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json';

/** Angel One exchangeType integer values used in SmartWebSocket V2. */
const WS_EXCHANGE_TYPE: Record<ExchangeSegment, number> = {
  NSE: 1,
  NFO: 2,
};

const REVERSE_WS_EXCHANGE: Record<number, ExchangeSegment> = {
  1: 'NSE',
  2: 'NFO',
};

interface AngelSession {
  jwtToken: string;
  refreshToken: string;
  feedToken: string;
  obtainedAtUtc: number;
}

interface RawScripEntry {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: string;
  lotsize: string;
  instrumenttype: string;
  exch_seg: string;
  tick_size: string;
}

export class SmartApiError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly isAuthExpired: boolean;
  readonly isRateLimit: boolean;

  constructor(
    message: string,
    options: {
      code?: string;
      statusCode?: number;
      isAuthExpired?: boolean;
      isRateLimit?: boolean;
    } = {}
  ) {
    super(message);
    this.name = 'SmartApiError';
    this.code = options.code ?? 'UNKNOWN';
    this.statusCode = options.statusCode ?? 0;
    this.isAuthExpired = options.isAuthExpired ?? false;
    this.isRateLimit = options.isRateLimit ?? false;
  }
}

/** Translate Angel One error codes/HTTP statuses into plain, actionable messages. */
function mapSmartApiError(
  statusCode: number,
  errorCode: string | undefined,
  apiMessage: string | undefined,
  context: string
): SmartApiError {
  const code = (errorCode || '').toUpperCase();
  const msg = apiMessage || '';

  if (statusCode === 429 || code === 'AB1004' || /rate|exceed|too many/i.test(msg)) {
    return new SmartApiError(
      `Rate limit exceeded during ${context} (${code || statusCode}). Backing off before retry. ${msg}`,
      { code: code || 'HTTP_429', statusCode, isRateLimit: true }
    );
  }

  if (
    statusCode === 401 ||
    code === 'AG8001' ||
    code === 'AG8002' ||
    code === 'AB1010' ||
    /invalid token|token expired|session expired/i.test(msg)
  ) {
    return new SmartApiError(
      `Angel One session token expired or invalid during ${context} (${code || statusCode}). ${msg}`,
      { code: code || 'HTTP_401', statusCode, isAuthExpired: true }
    );
  }

  if (code === 'AB1007' || /invalid api key|x-privatekey/i.test(msg)) {
    return new SmartApiError(
      `API key problem during ${context}: verify ANGEL_API_KEY in .env matches an active Market Data app in SmartAPI portal (${code}). ${msg}`,
      { code, statusCode }
    );
  }

  if (/ip|whitelist|unauthorized ip|static ip/i.test(msg)) {
    return new SmartApiError(
      `IP restriction error during ${context}: verify your machine's public IP is registered in SmartAPI portal (${code || statusCode}). ${msg}`,
      { code: code || 'IP_RESTRICTED', statusCode }
    );
  }

  if (code === 'AB1050' || /totp/i.test(msg)) {
    return new SmartApiError(
      `TOTP validation failed during ${context} (${code}): verify ANGEL_CLIENT_CODE matches the account and ANGEL_TOTP_SECRET is the active Base32 secret from SmartAPI TOTP setup (not a 6-digit app code or stale secret), and ensure your clock is synced via NTP. ${msg}`,
      { code, statusCode }
    );
  }

  if (code === 'AB1006' || /mpin|password|client code|invalid credential/i.test(msg)) {
    return new SmartApiError(
      `Invalid Angel One credentials during ${context}: check ANGEL_CLIENT_CODE and ANGEL_MPIN in .env (${code}). ${msg}`,
      { code, statusCode }
    );
  }

  return new SmartApiError(
    `SmartAPI error during ${context} (${code || `HTTP ${statusCode}`}): ${msg || 'No details returned by broker.'}`,
    { code: code || `HTTP_${statusCode}`, statusCode }
  );
}

/**
 * Real Angel One SmartAPI REST + SmartWebSocket V2 provider.
 * All credentials are loaded strictly from process.env on the server.
 */
export class AngelSmartApiClient implements MarketDataProvider {
  readonly mode = 'LIVE' as const;
  private session: AngelSession | null = null;
  private loginInFlight: Promise<void> | null = null;

  // Angel One historical candle endpoint limit: ~3 requests per second.
  private readonly candleRateLimiter = new RateLimiter({
    maxRequestsPerWindow: 3,
    windowMs: 1000,
    minSpacingMs: 360,
  });

  private ws: WebSocket | null = null;
  private feedStatus: FeedStatus = 'disconnected';
  private intentionalDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private subscriptions = new Map<string, SubscriptionItem>();
  private wsHandlers: {
    onTick: (tick: Tick) => void;
    onStatusChange: (status: FeedStatus, error?: string | null) => void;
    onReconnect?: () => void;
  } | null = null;

  private generateTotp(secret: string, timestampMs?: number): string {
    if (/^\d{6}$/.test(secret)) {
      throw new SmartApiError(
        'ANGEL_TOTP_SECRET looks like a 6-digit one-time code instead of the Base32 secret key. Copy the Base32 secret key shown when enabling TOTP on Angel One SmartAPI.',
        { code: 'INVALID_TOTP_SECRET_FORMAT' }
      );
    }
    if (!/^[A-Z2-7]+=*$/.test(secret) || secret.replace(/=+$/, '').length < 8) {
      throw new SmartApiError(
        'ANGEL_TOTP_SECRET is not a valid Base32 secret key. Paste the raw Base32 key (or otpauth:// URI) from Angel One SmartAPI TOTP setup with no extra text.',
        { code: 'INVALID_TOTP_SECRET_FORMAT' }
      );
    }
    const totp = new OTPAuth.TOTP({
      issuer: 'AngelOne',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });
    return totp.generate(timestampMs !== undefined ? { timestamp: timestampMs } : undefined);
  }

  private baseHeaders(authToken?: string): Record<string, string> {
    const creds = getAngelCredentials();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-UserType': 'USER',
      'X-SourceID': 'WEB',
      'X-ClientLocalIP': creds.clientLocalIp,
      'X-ClientPublicIP': creds.clientPublicIp,
      'X-MACAddress': creds.macAddress,
      'X-PrivateKey': creds.apiKey,
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return headers;
  }

  async login(): Promise<void> {
    if (this.loginInFlight) {
      return this.loginInFlight;
    }
    this.loginInFlight = this.performLogin().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  private async performLogin(overrideTimestampMs?: number, isClockSkewRetry = false): Promise<void> {
    const creds = getAngelCredentials();
    const requestStartedMs = Date.now();
    const totp = this.generateTotp(creds.totpSecret, overrideTimestampMs);

    // TODO: Confirm whether your Angel One account requires `loginByMPIN` instead of `loginByPassword`
    // (Angel One accepts MPIN in the `password` field of `loginByPassword` for most accounts, but some
    // newer accounts migrated to a separate MPIN login route).
    const url = `${SMARTAPI_BASE_URL}/rest/auth/angelbroking/user/v1/loginByPassword`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: this.baseHeaders(),
        body: JSON.stringify({
          clientcode: creds.clientCode,
          password: creds.mpin,
          totp,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SmartApiError(
        `Network error connecting to Angel One login endpoint: ${msg}`,
        { code: 'NETWORK_ERROR' }
      );
    }

    const body = (await res.json().catch(() => null)) as {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
    } | null;

    if (!res.ok || !body?.status || !body.data?.jwtToken || !body.data?.feedToken) {
      // If Angel One reports AB1050 and our local clock differs from Angel One's Date header by >=15s,
      // retry once using Angel One's server timestamp.
      if (!isClockSkewRetry && body?.errorcode === 'AB1050') {
        const serverDateHeader = res.headers.get('date');
        const serverMs = serverDateHeader ? Date.parse(serverDateHeader) : NaN;
        if (Number.isFinite(serverMs) && Math.abs(serverMs - requestStartedMs) >= 15_000) {
          logger.warn(
            'angel-api',
            `Detected local clock skew of ${Math.round((requestStartedMs - serverMs) / 1000)}s vs Angel One server time; retrying TOTP login once with server time.`
          );
          return this.performLogin(serverMs, true);
        }
      }
      throw mapSmartApiError(res.status, body?.errorcode, body?.message, 'login');
    }

    this.session = {
      jwtToken: body.data.jwtToken,
      refreshToken: body.data.refreshToken ?? '',
      feedToken: body.data.feedToken,
      obtainedAtUtc: Date.now(),
    };

    logger.info('angel-api', 'Authenticated with Angel One SmartAPI');
  }

  private async authedRequest<T>(
    endpointPath: string,
    options: { method: 'GET' | 'POST'; body?: unknown; context: string },
    allowReLogin = true
  ): Promise<T> {
    if (!this.session) {
      await this.login();
    }

    const url = `${SMARTAPI_BASE_URL}${endpointPath}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: options.method,
        headers: this.baseHeaders(this.session!.jwtToken),
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SmartApiError(`Network error during ${options.context}: ${msg}`, {
        code: 'NETWORK_ERROR',
      });
    }

    const payload = (await res.json().catch(() => null)) as {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: T;
    } | null;

    if (!res.ok || !payload?.status) {
      const mapped = mapSmartApiError(
        res.status,
        payload?.errorcode,
        payload?.message,
        options.context
      );
      if (mapped.isAuthExpired && allowReLogin) {
        logger.warn('angel-api', `Token expired during ${options.context}; attempting automatic re-login`);
        this.session = null;
        await this.login();
        return this.authedRequest<T>(endpointPath, options, false);
      }
      throw mapped;
    }

    return payload.data as T;
  }

  async getProfile(): Promise<ProviderProfile> {
    const data = await this.authedRequest<{
      clientcode?: string;
      name?: string;
      exchanges?: string[];
    }>('/rest/secure/angelbroking/user/v1/getProfile', {
      method: 'GET',
      context: 'profile fetch',
    });

    return {
      clientCode: data?.clientcode ?? 'UNKNOWN',
      name: data?.name ?? 'Angel One User',
      exchanges: Array.isArray(data?.exchanges) ? data.exchanges : [],
    };
  }

  async loadInstruments(forceRefresh = false): Promise<Instrument[]> {
    const { instrumentCachePath } = getAppPaths();
    let rawJsonText: string | null = null;

    if (!forceRefresh && fs.existsSync(instrumentCachePath)) {
      const stat = fs.statSync(instrumentCachePath);
      const ageMs = Date.now() - stat.mtimeMs;
      if (ageMs < MS_PER_DAY) {
        rawJsonText = fs.readFileSync(instrumentCachePath, 'utf-8');
        logger.info('angel-api', 'Loaded instrument master from local daily cache');
      }
    }

    if (!rawJsonText) {
      logger.info('angel-api', 'Downloading Angel One OpenAPIScripMaster.json...');
      let res: Response;
      try {
        res = await fetch(SCRIP_MASTER_URL, {
          signal: AbortSignal.timeout(45000),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new SmartApiError(`Network error downloading instrument master: ${msg}`, {
          code: 'NETWORK_ERROR',
        });
      }
      if (!res.ok) {
        throw new SmartApiError(
          `Failed to download instrument master (HTTP ${res.status})`,
          { code: `HTTP_${res.status}`, statusCode: res.status }
        );
      }
      rawJsonText = await res.text();
      fs.mkdirSync(path.dirname(instrumentCachePath), { recursive: true });
      fs.writeFileSync(instrumentCachePath, rawJsonText, 'utf-8');
      logger.info('angel-api', 'Saved refreshed instrument master to local cache');
    }

    const parsed = JSON.parse(rawJsonText) as RawScripEntry[];
    const now = Date.now();
    const filtered: Instrument[] = [];

    for (const row of parsed) {
      const exch = row.exch_seg?.toUpperCase();
      const sym = row.symbol ?? '';
      const rawType = (row.instrumenttype ?? '').toUpperCase();

      let instrumentType: InstrumentType | null = null;
      let exchange: ExchangeSegment | null = null;

      // Support indices (Nifty 50, Nifty Bank, etc.), NSE equities (-EQ), and NFO index futures (FUTIDX).
      // TODO: Verify Angel One's exact `instrumenttype` string for NSE indices (historically "AMXIDX" with token 99926000 for Nifty 50 / 99926009 for Nifty Bank).
      if (exch === 'NSE' && rawType === 'AMXIDX') {
        exchange = 'NSE';
        instrumentType = 'INDEX';
      } else if (exch === 'NSE' && sym.endsWith('-EQ')) {
        exchange = 'NSE';
        instrumentType = 'EQUITY';
      } else if (exch === 'NFO' && rawType === 'FUTIDX') {
        exchange = 'NFO';
        instrumentType = 'FUTURES';
      }

      if (!exchange || !instrumentType) continue;

      const lotSize = Number.parseInt(row.lotsize, 10);
      const rawTick = Number.parseFloat(row.tick_size);
      // Angel One scrip master reports tick_size in paise (e.g., 5 = ₹0.05) on many rows.
      const tickSize = Number.isFinite(rawTick) && rawTick > 0
        ? rawTick >= 1 ? Number((rawTick / 100).toFixed(4)) : rawTick
        : 0.05;
      const strikeNum = Number.parseFloat(row.strike);

      filtered.push({
        token: String(row.token),
        symbol: sym,
        name: row.name || sym,
        exchange,
        instrumentType,
        lotSize: Number.isFinite(lotSize) && lotSize > 0 ? lotSize : 1,
        tickSize,
        expiry: row.expiry && row.expiry.trim().length > 0 ? row.expiry.trim() : null,
        strike: Number.isFinite(strikeNum) && strikeNum > 0 ? strikeNum / 100 : null,
        updatedAtUtc: now,
      });
    }

    logger.info(
      'angel-api',
      `Parsed ${filtered.length} supported instruments (indices, equities, index futures) from master file`
    );
    return filtered;
  }

  async fetchHistoricalCandles(params: {
    token: string;
    exchange: ExchangeSegment;
    timeframe: Timeframe;
    fromUtc: number;
    toUtc: number;
    isIndex?: boolean;
  }): Promise<HistoricalFetchResult> {
    const baseTf = getBaseTimeframe(params.timeframe);
    const chunks = chunkDateRange(params.fromUtc, params.toUtc, baseTf);
    const interval = timeframeToSmartApiInterval(baseTf);
    const allCandles: Candle[] = [];

    for (const chunk of chunks) {
      const chunkRows = await this.candleRateLimiter.schedule(() =>
        withRetry(
          async () => {
            const data = await this.authedRequest<Array<[string, number, number, number, number, number]>>(
              '/rest/secure/angelbroking/historical/v1/getCandleData',
              {
                method: 'POST',
                context: `historical fetch (${params.exchange}:${params.token} ${params.timeframe})`,
                body: {
                  exchange: params.exchange,
                  symboltoken: params.token,
                  interval,
                  fromdate: chunk.fromIst,
                  todate: chunk.toIst,
                },
              }
            );
            return Array.isArray(data) ? data : [];
          },
          {
            maxRetries: 3,
            baseDelayMs: 700,
            shouldRetry: (err) => {
              if (err instanceof SmartApiError) {
                return err.isRateLimit || err.code === 'NETWORK_ERROR' || err.statusCode >= 500;
              }
              return true;
            },
            onRetry: (err, attempt, delayMs) => {
              const reason = err instanceof Error ? err.message : String(err);
              logger.warn(
                'angel-api',
                `Retrying historical chunk (attempt ${attempt}, wait ${delayMs}ms): ${reason}`
              );
            },
          }
        )
      );

      for (const row of chunkRows) {
        if (!Array.isArray(row) || row.length < 5) continue;
        allCandles.push({
          token: params.token,
          exchange: params.exchange,
          timeframe: params.timeframe,
          timestampUtc: parseAngelTimestampToUtc(String(row[0])),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: params.isIndex ? 0 : Number(row[5] ?? 0),
        });
      }
    }

    return { candles: allCandles, chunksFetched: chunks.length };
  }

  async connectWebSocket(handlers: {
    onTick: (tick: Tick) => void;
    onStatusChange: (status: FeedStatus, error?: string | null) => void;
    onReconnect?: () => void;
  }): Promise<void> {
    this.wsHandlers = handlers;
    this.intentionalDisconnect = false;

    if (!this.session) {
      await this.login();
    }

    return this.openSocket();
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.session) {
        reject(new SmartApiError('No active Angel One session for WebSocket', { code: 'NO_SESSION' }));
        return;
      }

      const creds = getAngelCredentials();
      this.setFeedStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting', null);

      const ws = new WebSocket(SMARTAPI_WS_URL, {
        headers: {
          Authorization: this.session.jwtToken,
          'x-api-key': creds.apiKey,
          'x-client-code': creds.clientCode,
          'x-feed-token': this.session.feedToken,
        },
      });
      this.ws = ws;

      let settled = false;

      ws.once('open', () => {
        settled = true;
        const wasReconnect = this.reconnectAttempts > 0;
        this.reconnectAttempts = 0;
        this.setFeedStatus('connected', null);
        logger.info('angel-ws', 'SmartWebSocket V2 connected');

        this.startHeartbeat();
        if (this.subscriptions.size > 0) {
          this.sendSubscriptionPacket(1, Array.from(this.subscriptions.values()));
        }
        if (wasReconnect) {
          this.wsHandlers?.onReconnect?.();
        }
        resolve();
      });

      ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
        if (!isBinary) {
          const text = data.toString();
          if (text === 'pong') return;
          logger.debug('angel-ws', `Text frame received: ${text.slice(0, 160)}`);
          return;
        }
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data);
        const tick = this.parseBinaryLtpPacket(buf);
        if (tick) {
          this.wsHandlers?.onTick(tick);
        }
      });

      ws.on('error', (err) => {
        const msg = `SmartWebSocket V2 error: ${err.message}`;
        logger.error('angel-ws', msg);
        if (!settled) {
          settled = true;
          this.setFeedStatus('error', msg);
          reject(new SmartApiError(msg, { code: 'WS_ERROR' }));
        }
      });

      ws.on('close', (code, reason) => {
        this.stopHeartbeat();
        if (this.ws === ws) {
          this.ws = null;
        }
        const reasonStr = reason.toString() || `code ${code}`;
        if (this.intentionalDisconnect) {
          this.setFeedStatus('disconnected', null);
          logger.info('angel-ws', 'SmartWebSocket V2 closed cleanly');
          return;
        }

        logger.warn('angel-ws', `SmartWebSocket V2 disconnected (${reasonStr}); scheduling reconnect`);
        this.scheduleReconnect();
      });
    });
  }

  /**
   * Parse Angel One SmartWebSocket V2 binary Little-Endian LTP packet (mode 1).
   * Offsets verified against official `smartWebSocketV2.py`:
   *   0..1   subscription_mode (uint8)
   *   1..2   exchange_type     (uint8)  1=NSE_CM, 2=NSE_FO
   *   2..27  token             (25-byte null-padded ASCII)
   *   27..35 sequence_number   (int64 LE)
   *   35..43 exchange_ts       (int64 LE ms)
   *   43..51 last_traded_price (int64 LE, scaled by 100 for NSE/NFO)
   *
   * TODO: Verify Quote mode (mode 2) cumulative volume offset against a live SmartWebSocket V2
   * capture before switching live subscriptions from LTP (mode 1) to Quote (mode 2).
   */
  private parseBinaryLtpPacket(buf: Buffer): Tick | null {
    if (buf.length < 51) {
      return null;
    }
    const mode = buf.readUInt8(0);
    if (mode !== 1 && mode !== 2 && mode !== 3) {
      return null;
    }

    const exchangeCode = buf.readUInt8(1);
    const exchange = REVERSE_WS_EXCHANGE[exchangeCode];
    if (!exchange) return null;

    const rawToken = buf.subarray(2, 27).toString('utf8');
    const nullIdx = rawToken.indexOf('\0');
    const token = (nullIdx >= 0 ? rawToken.slice(0, nullIdx) : rawToken).trim();
    if (!token) return null;

    const seq = Number(buf.readBigInt64LE(27));
    const exchangeTs = Number(buf.readBigInt64LE(35));
    const rawLtp = Number(buf.readBigInt64LE(43));
    const ltp = Number((rawLtp / 100).toFixed(2));

    if (!Number.isFinite(ltp) || ltp <= 0) {
      return null;
    }

    return {
      token,
      exchange,
      ltp,
      timestampUtc: exchangeTs > 1_000_000_000_000 ? exchangeTs : Date.now(),
      sequenceNumber: seq,
      mode: 'LIVE',
    };
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send('ping');
      }
    }, 30000);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.intentionalDisconnect) return;
    const delayMs = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.setFeedStatus('reconnecting', `Reconnecting in ${Math.round(delayMs / 1000)}s`);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.intentionalDisconnect) return;
      try {
        await this.openSocket();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error('angel-ws', `Reconnect attempt ${this.reconnectAttempts} failed: ${msg}`);
        this.scheduleReconnect();
      }
    }, delayMs);
  }

  private sendSubscriptionPacket(action: 0 | 1, items: SubscriptionItem[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || items.length === 0) return;

    const grouped = new Map<number, string[]>();
    for (const item of items) {
      const exType = WS_EXCHANGE_TYPE[item.exchange];
      const list = grouped.get(exType) ?? [];
      list.push(item.token);
      grouped.set(exType, list);
    }

    const tokenList = Array.from(grouped.entries()).map(([exchangeType, tokens]) => ({
      exchangeType,
      tokens,
    }));

    // action: 1 = Subscribe, 0 = Unsubscribe. mode: 1 = LTP.
    const packet = {
      correlationID: `nse-desk-${Date.now()}`,
      action,
      params: {
        mode: 1,
        tokenList,
      },
    };
    this.ws.send(JSON.stringify(packet));
  }

  subscribe(items: SubscriptionItem[]): void {
    for (const item of items) {
      this.subscriptions.set(`${item.exchange}:${item.token}`, item);
    }
    this.sendSubscriptionPacket(1, items);
  }

  unsubscribe(items: SubscriptionItem[]): void {
    for (const item of items) {
      this.subscriptions.delete(`${item.exchange}:${item.token}`);
    }
    this.sendSubscriptionPacket(0, items);
  }

  disconnect(): void {
    this.intentionalDisconnect = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setFeedStatus('disconnected', null);
  }

  getFeedStatus(): FeedStatus {
    return this.feedStatus;
  }

  private setFeedStatus(status: FeedStatus, error?: string | null): void {
    this.feedStatus = status;
    this.wsHandlers?.onStatusChange(status, error);
  }
}
