import { EventEmitter } from 'events';
import type { LogEntry, LogLevel } from '../src/shared/types.ts';
import { formatDateTimeIST } from '../src/shared/format.ts';
import { getSecretValuesForScrubbing } from './config.ts';

const MAX_LOG_ENTRIES = 500;

function scrubSecrets(text: string): string {
  let clean = text;
  const secrets = getSecretValuesForScrubbing();
  for (const s of secrets) {
    if (s.length >= 4 && clean.includes(s)) {
      clean = clean.split(s).join('[REDACTED]');
    }
  }
  // Redact bearer tokens / JWTs if any slip into error strings
  clean = clean.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  clean = clean.replace(
    /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    '[REDACTED_JWT]'
  );
  return clean;
}

function scrubMeta(
  meta?: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> | undefined {
  if (!meta) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/key|secret|token|mpin|password|totp|auth/i.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = scrubSecrets(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export class StructuredLogger extends EventEmitter {
  private entries: LogEntry[] = [];
  private nextId = 1;

  log(
    level: LogLevel,
    source: string,
    message: string,
    meta?: Record<string, string | number | boolean | null>
  ): LogEntry {
    const entry: LogEntry = {
      id: this.nextId++,
      timestampUtc: Date.now(),
      level,
      source,
      message: scrubSecrets(message),
      meta: scrubMeta(meta),
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_LOG_ENTRIES);
    }

    this.emit('entry', entry);

    const line = `[${formatDateTimeIST(entry.timestampUtc, { includeSeconds: true, includeZone: true })}] [${level.toUpperCase()}] [${source}] ${entry.message}`;
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else if (level !== 'debug') {
      console.log(line);
    }

    return entry;
  }

  info(source: string, message: string, meta?: Record<string, string | number | boolean | null>) {
    return this.log('info', source, message, meta);
  }
  warn(source: string, message: string, meta?: Record<string, string | number | boolean | null>) {
    return this.log('warn', source, message, meta);
  }
  error(source: string, message: string, meta?: Record<string, string | number | boolean | null>) {
    return this.log('error', source, message, meta);
  }
  debug(source: string, message: string, meta?: Record<string, string | number | boolean | null>) {
    return this.log('debug', source, message, meta);
  }

  getEntries(options: { level?: LogLevel; limit?: number } = {}): LogEntry[] {
    const { level, limit = 200 } = options;
    const filtered = level ? this.entries.filter((e) => e.level === level) : this.entries;
    return filtered.slice(-Math.min(limit, MAX_LOG_ENTRIES)).reverse();
  }
}

export const logger = new StructuredLogger();
