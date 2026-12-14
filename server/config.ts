import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import type { DataSource, HolidayCalendar } from '../src/shared/types.ts';

const REQUIRED_ANGEL_ENV_KEYS = [
  'ANGEL_API_KEY',
  'ANGEL_CLIENT_CODE',
  'ANGEL_MPIN',
  'ANGEL_TOTP_SECRET',
] as const;

export interface ConfiguredDataSource {
  source: DataSource;
  raw: string;
  error: string | null;
}

/**
 * The app only supports real Angel One SmartAPI market data.
 * Mock/synthetic data sources have been completely removed.
 */
export function getConfiguredDataSource(): ConfiguredDataSource {
  return { source: 'ANGEL', raw: 'ANGEL', error: null };
}

export interface AngelCredentials {
  apiKey: string;
  clientCode: string;
  mpin: string;
  totpSecret: string;
  clientLocalIp: string;
  clientPublicIp: string;
  macAddress: string;
}

function isRealValue(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith('YOUR_')) return false;
  return true;
}

export function getEnvStatus(): {
  name: string;
  present: boolean;
}[] {
  return REQUIRED_ANGEL_ENV_KEYS.map((key) => ({
    name: key,
    present: isRealValue(process.env[key]),
  }));
}

export function areAngelEnvVarsPresent(): boolean {
  return getEnvStatus().every((item) => item.present);
}

function stripSurroundingQuotes(val: string): string {
  const trimmed = val.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Normalizes an ANGEL_TOTP_SECRET value:
 * - strips surrounding quotes & whitespace
 * - extracts `secret=` if an `otpauth://` URI was pasted
 * - strips hyphens and uppercases for Base32 compatibility
 * Never logs or returns the raw secret in error messages.
 */
export function normalizeTotpSecret(raw: string): string {
  let cleaned = stripSurroundingQuotes(raw);
  if (cleaned.toLowerCase().startsWith('otpauth://')) {
    try {
      const parsed = new URL(cleaned);
      const param = parsed.searchParams.get('secret');
      if (param) {
        cleaned = param;
      }
    } catch {
      // Leave cleaned as-is so downstream validation reports a clear format error
    }
  }
  return cleaned.replace(/[\s-]+/g, '').toUpperCase();
}

/**
 * Returns Angel One credentials from process.env ONLY on the server.
 * Throws a readable error naming missing keys (never their values).
 */
export function getAngelCredentials(): AngelCredentials {
  const missing = getEnvStatus()
    .filter((k) => !k.present)
    .map((k) => k.name);
  if (missing.length > 0) {
    throw new Error(
      `Missing required Angel One environment variables in .env: ${missing.join(', ')}`
    );
  }
  return {
    apiKey: stripSurroundingQuotes(process.env.ANGEL_API_KEY!),
    clientCode: stripSurroundingQuotes(process.env.ANGEL_CLIENT_CODE!).toUpperCase(),
    mpin: stripSurroundingQuotes(process.env.ANGEL_MPIN!),
    totpSecret: normalizeTotpSecret(process.env.ANGEL_TOTP_SECRET!),
    clientLocalIp: stripSurroundingQuotes(process.env.ANGEL_CLIENT_LOCAL_IP || '') || '127.0.0.1',
    // TODO: Verify whether Angel One enforces a registered static public IP header for your app key.
    clientPublicIp: stripSurroundingQuotes(process.env.ANGEL_CLIENT_PUBLIC_IP || '') || '127.0.0.1',
    // TODO: Provide actual network adapter MAC address via ANGEL_MAC_ADDRESS if required by SmartAPI.
    macAddress: stripSurroundingQuotes(process.env.ANGEL_MAC_ADDRESS || '') || '00:00:00:00:00:00',
  };
}

/** Resolve a data file path safely inside the project directory. */
function resolveDataFile(envValue: string | undefined, defaultRelative: string): string {
  const baseDir = path.resolve(process.cwd());
  const target = path.resolve(baseDir, envValue?.trim() || defaultRelative);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error(`Configured path escapes project directory: ${defaultRelative}`);
  }
  return target;
}

export function getAppPaths(): {
  sqlitePath: string;
  instrumentCachePath: string;
  holidaysPath: string;
  reportsDir: string;
  dataDir: string;
} {
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const reportsDir = resolveDataFile(process.env.REPORTS_DIR, 'data/reports');
  if (!fs.existsSync(reportsDir)) {
    fs.mkdirSync(reportsDir, { recursive: true });
  }
  return {
    dataDir,
    reportsDir,
    sqlitePath: resolveDataFile(process.env.SQLITE_PATH, 'data/market_data.sqlite'),
    instrumentCachePath: resolveDataFile(
      process.env.INSTRUMENT_CACHE_PATH,
      'data/OpenAPIScripMaster.json'
    ),
    holidaysPath: resolveDataFile(process.env.HOLIDAYS_PATH, 'data/nse-holidays.json'),
  };
}

export function getResendConfig(): {
  apiKey: string | null;
  fromEmail: string | null;
  apiKeyConfigured: boolean;
  fromEmailConfigured: boolean;
} {
  const apiKey = isRealValue(process.env.RESEND_API_KEY)
    ? process.env.RESEND_API_KEY!.trim()
    : null;
  const fromEmail = isRealValue(process.env.REPORT_FROM_EMAIL)
    ? process.env.REPORT_FROM_EMAIL!.trim()
    : null;
  return {
    apiKey,
    fromEmail,
    apiKeyConfigured: apiKey !== null,
    fromEmailConfigured: fromEmail !== null,
  };
}

export function getServerPort(): number {
  const parsed = Number(process.env.PORT ?? '3000');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3000;
}

/** List of active raw secret strings for log scrubbing. Never exposed outside server. */
export function getSecretValuesForScrubbing(): string[] {
  const values: string[] = [];
  for (const key of [...REQUIRED_ANGEL_ENV_KEYS, 'RESEND_API_KEY']) {
    const val = process.env[key]?.trim();
    if (val && val.length >= 4 && !val.startsWith('YOUR_')) {
      values.push(val);
    }
  }
  return values;
}

export function loadHolidayCalendar(): HolidayCalendar {
  const { holidaysPath } = getAppPaths();
  if (!fs.existsSync(holidaysPath)) {
    return {
      exchange: 'NSE',
      note: 'Holiday file not found; create data/nse-holidays.json to exclude market holidays.',
      holidays: [],
    };
  }
  const raw = fs.readFileSync(holidaysPath, 'utf-8');
  const parsed = JSON.parse(raw) as HolidayCalendar;
  return {
    exchange: parsed.exchange || 'NSE',
    note: parsed.note,
    holidays: Array.isArray(parsed.holidays) ? parsed.holidays : [],
  };
}

export function saveHolidayCalendar(calendar: HolidayCalendar): HolidayCalendar {
  const { holidaysPath } = getAppPaths();
  const normalized: HolidayCalendar = {
    exchange: 'NSE',
    note: calendar.note || 'Editable NSE trading holiday calendar.',
    holidays: [...calendar.holidays].sort((a, b) => a.date.localeCompare(b.date)),
  };
  fs.writeFileSync(holidaysPath, JSON.stringify(normalized, null, 2), 'utf-8');
  return normalized;
}

export function getHolidayDateSet(): Set<string> {
  try {
    const cal = loadHolidayCalendar();
    return new Set(cal.holidays.map((h) => h.date));
  } catch {
    return new Set<string>();
  }
}
