import { describe, expect, it } from 'vitest';
import {
  chunkDateRange,
  SAFE_CHUNK_DAYS,
  SMARTAPI_MAX_DAYS_PER_REQUEST,
} from '../src/shared/chunking.ts';
import { istDateTimeToUtcMs, MS_PER_DAY, MS_PER_MINUTE } from '../src/shared/time.ts';

describe('chunkDateRange', () => {
  it('returns a single chunk when range fits inside the timeframe limit', () => {
    const from = istDateTimeToUtcMs('2026-01-01', 9, 15);
    const to = istDateTimeToUtcMs('2026-01-05', 15, 30);
    const chunks = chunkDateRange(from, to, '5m');

    expect(chunks).toHaveLength(1);
    expect(chunks[0].fromUtc).toBe(from);
    expect(chunks[0].toUtc).toBe(to);
    expect(chunks[0].fromIst).toBe('2026-01-01 09:15');
    expect(chunks[0].toIst).toBe('2026-01-05 15:30');
  });

  it('splits a long 1m range into non-overlapping chunks respecting Angel One limits', () => {
    const from = istDateTimeToUtcMs('2026-01-01', 9, 15);
    const to = from + 80 * MS_PER_DAY;
    const chunks = chunkDateRange(from, to, '1m');

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks[0].fromUtc).toBe(from);
    expect(chunks[chunks.length - 1].toUtc).toBe(to);

    for (let i = 0; i < chunks.length; i++) {
      const spanDays = (chunks[i].toUtc - chunks[i].fromUtc) / MS_PER_DAY;
      expect(spanDays).toBeLessThanOrEqual(SAFE_CHUNK_DAYS['1m']);
      expect(spanDays).toBeLessThanOrEqual(SMARTAPI_MAX_DAYS_PER_REQUEST['1m']);
      if (i > 0) {
        expect(chunks[i].fromUtc).toBe(chunks[i - 1].toUtc + MS_PER_MINUTE);
      }
    }
  });

  it('splits a 450-day 5m range into chunks <= 100 days', () => {
    const from = istDateTimeToUtcMs('2025-01-01', 9, 15);
    const to = from + 450 * MS_PER_DAY;
    const chunks = chunkDateRange(from, to, '5m');

    expect(chunks).toHaveLength(5);
    for (const chunk of chunks) {
      expect((chunk.toUtc - chunk.fromUtc) / MS_PER_DAY).toBeLessThanOrEqual(100);
    }
  });

  it('supports 1d range exceeding 2000 days', () => {
    const from = istDateTimeToUtcMs('2018-01-01', 9, 15);
    const to = from + 2500 * MS_PER_DAY;
    const chunks = chunkDateRange(from, to, '1d');

    expect(chunks).toHaveLength(2);
    expect(chunks[0].toUtc - chunks[0].fromUtc).toBe(2000 * MS_PER_DAY);
    expect(chunks[1].toUtc).toBe(to);
  });

  it('throws if fromUtc > toUtc', () => {
    expect(() => chunkDateRange(2000, 1000, '5m')).toThrow();
  });
});
