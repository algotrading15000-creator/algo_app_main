import { useEffect, useRef, useState } from 'react';
import type {
  Candle,
  FormingCandle,
  HealthStatus,
  LogEntry,
  Tick,
  WsServerMessage,
} from '../shared/types.ts';

export interface LiveStreamState {
  connected: boolean;
  health: HealthStatus | null;
  ticksByKey: Record<string, Tick>;
  formingByKey: Record<string, FormingCandle>;
  logs: LogEntry[];
  lastClosedCandle: Candle | null;
}

export function useLiveStream(): LiveStreamState {
  const [connected, setConnected] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [ticksByKey, setTicksByKey] = useState<Record<string, Tick>>({});
  const [formingByKey, setFormingByKey] = useState<Record<string, FormingCandle>>({});
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastClosedCandle, setLastClosedCandle] = useState<Candle | null>(null);

  const reconnectAttemptRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (unmountedRef.current) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/live`;

      ws = new WebSocket(url);

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setConnected(true);
      };

      ws.onmessage = (event) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'snapshot': {
            setHealth(msg.health);
            const nextTicks: Record<string, Tick> = {};
            for (const t of msg.ticks) {
              nextTicks[`${t.exchange}:${t.token}`] = t;
            }
            setTicksByKey(nextTicks);
            const nextForming: Record<string, FormingCandle> = {};
            for (const c of msg.formingCandles) {
              nextForming[`${c.exchange}:${c.token}:${c.timeframe}`] = c;
            }
            setFormingByKey(nextForming);
            setLogs(msg.logs);
            break;
          }
          case 'tick': {
            const key = `${msg.tick.exchange}:${msg.tick.token}`;
            setTicksByKey((prev) => ({ ...prev, [key]: msg.tick }));
            break;
          }
          case 'forming_candle': {
            const key = `${msg.candle.exchange}:${msg.candle.token}:${msg.candle.timeframe}`;
            setFormingByKey((prev) => ({ ...prev, [key]: msg.candle }));
            break;
          }
          case 'candle_closed': {
            const key = `${msg.candle.exchange}:${msg.candle.token}:${msg.candle.timeframe}`;
            setFormingByKey((prev) => {
              const next = { ...prev };
              delete next[key];
              return next;
            });
            setLastClosedCandle(msg.candle);
            break;
          }
          case 'health': {
            setHealth(msg.health);
            break;
          }
          case 'log': {
            setLogs((prev) => [msg.entry, ...prev].slice(0, 300));
            break;
          }
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (unmountedRef.current) return;
        const delay = Math.min(10000, 1000 * Math.pow(1.6, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        timerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      unmountedRef.current = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      ws?.close();
    };
  }, []);

  return { connected, health, ticksByKey, formingByKey, logs, lastClosedCandle };
}
