import { describe, expect, it } from 'vitest';
import {
  formatChartCrosshairIST,
  formatChartTickIST,
  formatClockString12h,
  formatDateIST,
  formatDateKeyIST,
  formatDateTimeIST,
  formatINR,
  formatNumberIN,
  formatPercent,
  formatSignedINR,
  formatTimeIST,
} from '../src/shared/format.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';

describe('Global IST 12-hour & INR Formatter', () => {
  it('formats 12:00 AM (midnight IST) correctly', () => {
    const utc = istDateTimeToUtcMs('2026-12-12', 0, 0);
    expect(formatTimeIST(utc)).toBe('12:00 AM');
    expect(formatDateTimeIST(utc)).toBe('12 Dec 2026, 12:00 AM');
  });

  it('formats 12:00 PM (noon IST) correctly', () => {
    const utc = istDateTimeToUtcMs('2026-12-12', 12, 0);
    expect(formatTimeIST(utc)).toBe('12:00 PM');
    expect(formatDateTimeIST(utc)).toBe('12 Dec 2026, 12:00 PM');
  });

  it('formats 9:05 AM IST correctly (no leading zero on hour, padded minute)', () => {
    const utc = istDateTimeToUtcMs('2026-12-12', 9, 5);
    expect(formatTimeIST(utc)).toBe('9:05 AM');
    expect(formatDateTimeIST(utc)).toBe('12 Dec 2026, 9:05 AM');
  });

  it('formats 3:30 PM IST correctly', () => {
    const utc = istDateTimeToUtcMs('2026-12-12', 15, 30);
    expect(formatTimeIST(utc)).toBe('3:30 PM');
    expect(formatDateTimeIST(utc)).toBe('12 Dec 2026, 3:30 PM');
    expect(formatClockString12h('15:30')).toBe('3:30 PM');
    expect(formatClockString12h('09:15')).toBe('9:15 AM');
    expect(formatClockString12h('00:00')).toBe('12:00 AM');
    expect(formatClockString12h('12:00')).toBe('12:00 PM');
  });

  it('formats dates and date keys cleanly', () => {
    const utc = istDateTimeToUtcMs('2026-12-12', 15, 45);
    expect(formatDateIST(utc)).toBe('12 Dec 2026');
    expect(formatDateKeyIST('2026-12-12')).toBe('12 Dec 2026');
  });

  it('formats Lightweight Charts axis ticks and crosshair labels in 12-hour IST', () => {
    const sec = istDateTimeToUtcMs('2026-12-12', 15, 45) / 1000;
    expect(formatChartTickIST(sec, 3)).toBe('3:45 PM');
    expect(formatChartTickIST(sec, 2)).toBe('12 Dec');
    expect(formatChartTickIST(sec, 1)).toBe('Dec 2026');
    expect(formatChartTickIST(sec, 0)).toBe('2026');
    expect(formatChartCrosshairIST(sec)).toBe('12 Dec 2026, 3:45 PM');
  });

  it('formats INR money with Indian digit grouping and minus sign for negatives', () => {
    expect(formatINR(100000)).toBe('₹1,00,000.00');
    expect(formatINR(12345678.5)).toBe('₹1,23,45,678.50');
    expect(formatINR(-1234.5)).toBe('-₹1,234.50');
    expect(formatSignedINR(2500.25)).toBe('+₹2,500.25');
    expect(formatSignedINR(-2500.25)).toBe('-₹2,500.25');
    expect(formatNumberIN(1234567)).toBe('12,34,567');
    expect(formatPercent(1.25)).toBe('+1.25%');
    expect(formatPercent(-0.5)).toBe('-0.50%');
  });
});
