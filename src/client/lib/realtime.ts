import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeEvent } from "@shared/types";
import { apiFetch, getStoredDeviceToken } from "./api";

export function useRealtime(
  enabled: boolean,
  mode: "device" | "user",
  onEvent: (event: RealtimeEvent) => void,
  onRevoked?: () => void
) {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onRevokedRef = useRef(onRevoked);
  onRevokedRef.current = onRevoked;
  const wsRef = useRef<WebSocket | null>(null);

  const send = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let disposed = false;

    const connect = async () => {
      if (disposed) return;
      if (mode === "device" && !getStoredDeviceToken()) return;

      // M-2: 短命ワンタイムチケットを取得してから WebSocket 接続（長期トークンを URL に出さない）
      let ticket: string;
      try {
        const res = await apiFetch<{ ticket: string }>("/api/v1/auth/ws-ticket", {
          method: "POST",
          useDeviceToken: mode === "device",
        });
        ticket = res.ticket;
      } catch {
        scheduleReconnect();
        return;
      }

      if (disposed) return;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws?ticket=${encodeURIComponent(ticket)}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 30_000);
      };

      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as RealtimeEvent;
          onEventRef.current(parsed);
        } catch {
          // ignore
        }
      };

      ws.onclose = (ev) => {
        setConnected(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (pingTimer) window.clearInterval(pingTimer);
        // H-7 / M-4: 4001 (Session/Device revoked) の場合は再接続せずコールバック通知
        if (ev.code === 4001) {
          onRevokedRef.current?.();
          return;
        }
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      reconnectTimer = window.setTimeout(() => void connect(), 4000);
    };

    void connect();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled, mode]);

  return { connected, send };
}
