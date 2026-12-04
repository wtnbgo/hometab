import { DurableObject } from "cloudflare:workers";
import type { RealtimeEvent } from "@shared/types";
import type { Env } from "../env";

interface SocketMeta {
  kind: "device" | "user";
  id: string;
  name: string;
}

interface TargetedBroadcastBody {
  event: RealtimeEvent;
  targetKind?: "device" | "user";
  targetId?: string;
}

/**
 * RoomHub Durable Object
 * - リアルタイムイベント配信（新着伝言、既読、おはよう確認、設定変更）
 * - WebRTC ビデオ通話シグナリング中継（call:ring / accept / reject / hangup / signal）
 */
export class RoomHub extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const payload = (await request.json()) as RealtimeEvent;
      this.broadcast(payload);
      return new Response("ok");
    }

    if (url.pathname === "/send" && request.method === "POST") {
      const body = (await request.json()) as TargetedBroadcastBody;
      this.sendToTarget(body.event, body.targetKind, body.targetId);
      return new Response("ok");
    }

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const meta: SocketMeta = {
        kind: url.searchParams.get("kind") === "device" ? "device" : "user",
        id: url.searchParams.get("id") ?? "unknown",
        name: url.searchParams.get("name") ?? "",
      };

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(meta);

      if (meta.kind === "device") {
        this.broadcast({
          type: "presence:update",
          deviceId: meta.id,
          online: true,
          lastSeenAt: new Date().toISOString(),
        });
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    const sender = ws.deserializeAttachment() as SocketMeta | null;
    try {
      const parsed = JSON.parse(message) as Record<string, unknown>;
      const type = parsed.type;

      if (type === "ping") {
        ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        return;
      }

      if (!sender) return;

      // WebRTC シグナリング・通話制御イベントの安全なリレー（送信元IDはサーバ側で上書き）
      if (type === "call:accept" && typeof parsed.callId === "string") {
        this.broadcastExcept(ws, {
          type: "call:accept",
          callId: parsed.callId,
          acceptorKind: sender.kind,
          acceptorId: sender.id,
        });
        return;
      }

      if (type === "call:reject" && typeof parsed.callId === "string") {
        this.broadcastExcept(ws, {
          type: "call:reject",
          callId: parsed.callId,
          reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
        });
        return;
      }

      if (type === "call:hangup" && typeof parsed.callId === "string") {
        this.broadcastExcept(ws, {
          type: "call:hangup",
          callId: parsed.callId,
        });
        return;
      }

      if (type === "call:signal" && typeof parsed.callId === "string" && parsed.signal) {
        const targetKind =
          parsed.targetKind === "device" || parsed.targetKind === "user" ? parsed.targetKind : undefined;
        const targetId = typeof parsed.targetId === "string" ? parsed.targetId : undefined;
        const relayEvent: RealtimeEvent = {
          type: "call:signal",
          callId: parsed.callId,
          fromKind: sender.kind,
          fromId: sender.id,
          targetKind,
          targetId,
          signal: parsed.signal as Extract<RealtimeEvent, { type: "call:signal" }>["signal"],
        };
        if (targetKind && targetId) {
          this.sendToTarget(relayEvent, targetKind, targetId, ws);
        } else {
          this.broadcastExcept(ws, relayEvent);
        }
      }
    } catch {
      // ignore invalid messages
    }
  }

  async webSocketClose(ws: WebSocket) {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    if (meta?.kind === "device") {
      const remaining = this.ctx.getWebSockets().filter((sock) => {
        if (sock === ws) return false;
        const m = sock.deserializeAttachment() as SocketMeta | null;
        return m?.kind === "device" && m.id === meta.id;
      });
      if (remaining.length === 0) {
        this.broadcast({
          type: "presence:update",
          deviceId: meta.id,
          online: false,
          lastSeenAt: new Date().toISOString(),
        });
      }
    }
  }

  private broadcast(event: RealtimeEvent) {
    const text = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // closed socket
      }
    }
  }

  private broadcastExcept(exclude: WebSocket, event: RealtimeEvent) {
    const text = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(text);
      } catch {
        // closed socket
      }
    }
  }

  private sendToTarget(
    event: RealtimeEvent,
    targetKind?: "device" | "user",
    targetId?: string,
    exclude?: WebSocket
  ) {
    const text = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (targetKind && meta?.kind !== targetKind) continue;
      if (targetId && meta?.id !== targetId) continue;
      try {
        ws.send(text);
      } catch {
        // closed socket
      }
    }
  }
}
