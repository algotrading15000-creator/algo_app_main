import type { DataSource, FeedStatus, LiveBadgeStatus } from './types.ts';

export const LIVE_TICK_MAX_AGE_MS = 60 * 1000;

/**
 * Pure badge status rule:
 * - LIVE: ONLY when ALL three hold:
 *     1. WebSocket is connected (feedStatus === 'connected')
 *     2. Market is open (trading day within 09:15–15:30 IST per holiday calendar)
 *     3. A real tick arrived within the last 60 seconds
 * - MARKET CLOSED: outside session hours, weekend, or holiday.
 * - NO FEED: session is open, and WS disconnected or no tick within 60s.
 */
export function computeBadgeStatus(params: {
  dataSource?: DataSource;
  feedStatus: FeedStatus;
  marketOpen: boolean;
  lastTickUtc: number | null;
  nowUtc: number;
}): LiveBadgeStatus {
  if (!params.marketOpen) {
    return 'MARKET CLOSED';
  }
  const hasRecentTick =
    params.lastTickUtc !== null &&
    params.nowUtc - params.lastTickUtc <= LIVE_TICK_MAX_AGE_MS;
  if (params.feedStatus === 'connected' && hasRecentTick) {
    return 'LIVE';
  }
  return 'NO FEED';
}
