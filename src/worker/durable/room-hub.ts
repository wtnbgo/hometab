import { DurableObject } from "cloudflare:workers";
import type { RealtimeEvent } from "@shared/types";
import type { Env } from "../env";

export interface SocketMeta {
  kind: "device" | "user";
  id: string;
  name: string;
  sessionId?: string;
}

export interface ActiveCallRecord {
  callId: string;
  callerKind: "device" | "user";
  callerId: string;
  calleeKind: "device" | "user";
  calleeId: string;
  accepted: boolean;
  createdAt: number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const MAX_WS_MESSAGE_BYTES = 64 * 1024;
const CALL_RING_TTL_MS = 3 * 60 * 1000;
const CALL_ACTIVE_TTL_MS = 4 * 60 * 60 * 1000;

/**
 * RoomHub Durable Object (SQLite-backed)
 * - WebSocket Hibernation 復帰後も通話状態・ワンタイムチケットを維持するため DO SQLite に永続化
 * - 通話状態機械 & 当事者限定 WebRTC シグナリング（C-1 / H-1 対策）
 * - ログアウト/削除時の即時 WebSocket 切断（H-7 対策）
 * - 短命ワンタイム WebSocket チケット発行・消費（M-2 対策）
 * - レートリミット（H-6 対策）
 */
export class RoomHub extends DurableObject<Env> {
  private rateLimits = new Map<string, RateLimitBucket>();
  private socketRate = new WeakMap<WebSocket, { count: number; resetAt: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS do_active_calls (
        call_id TEXT PRIMARY KEY,
        caller_kind TEXT NOT NULL,
        caller_id TEXT NOT NULL,
        callee_kind TEXT NOT NULL,
        callee_id TEXT NOT NULL,
        accepted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS do_ws_tickets (
        ticket TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        name TEXT NOT NULL,
        session_id TEXT,
        expires_at INTEGER NOT NULL
      );
    `);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1. 全接続へブロードキャスト
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const payload = (await request.json()) as RealtimeEvent;
      this.broadcast(payload);
      return new Response("ok");
    }

    // 2. 対象ピア限定送信
    if (url.pathname === "/send" && request.method === "POST") {
      const body = (await request.json()) as {
        event: RealtimeEvent;
        targetKind?: "device" | "user";
        targetId?: string;
      };
      this.sendToTarget(body.event, body.targetKind, body.targetId);
      return new Response("ok");
    }

    // 3. 通話セッション登録（必ず REST API で許可検証後に呼ばれる）
    if (url.pathname === "/calls/register" && request.method === "POST") {
      this.pruneCalls();
      const body = (await request.json()) as Omit<ActiveCallRecord, "accepted" | "createdAt">;
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO do_active_calls
         (call_id, caller_kind, caller_id, callee_kind, callee_id, accepted, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
        body.callId,
        body.callerKind,
        body.callerId,
        body.calleeKind,
        body.calleeId,
        Date.now()
      );
      return new Response("ok");
    }

    // 4. 通話セッション終了（当事者のみへ hangup 送信）
    if (url.pathname === "/calls/end" && request.method === "POST") {
      const body = (await request.json()) as { callId: string };
      const call = this.getActiveCall(body.callId);
      this.deleteActiveCall(body.callId);
      if (call) {
        const ev: RealtimeEvent = { type: "call:hangup", callId: call.callId };
        this.sendToTarget(ev, call.callerKind, call.callerId);
        this.sendToTarget(ev, call.calleeKind, call.calleeId);
      }
      return new Response("ok");
    }

    // 5. セッション失効・ユーザー削除・端末削除時の即時切断（H-7）
    if (url.pathname === "/disconnect" && request.method === "POST") {
      const body = (await request.json()) as {
        kind: "device" | "user";
        id: string;
        sessionId?: string;
      };
      let closed = 0;
      for (const ws of this.ctx.getWebSockets()) {
        const meta = ws.deserializeAttachment() as SocketMeta | null;
        if (!meta || meta.kind !== body.kind || meta.id !== body.id) continue;
        if (body.sessionId && meta.sessionId !== body.sessionId) continue;
        try {
          ws.close(4001, "Session revoked");
          closed++;
        } catch {
          // ignore
        }
      }
      return Response.json({ closed });
    }

    // 6. 短命ワンタイム WebSocket チケット発行（M-2）
    if (url.pathname === "/tickets/issue" && request.method === "POST") {
      this.pruneTickets();
      const body = (await request.json()) as SocketMeta;
      const ticketBytes = new Uint8Array(24);
      crypto.getRandomValues(ticketBytes);
      const ticket = Array.from(ticketBytes, (b) => b.toString(16).padStart(2, "0")).join("");
      this.ctx.storage.sql.exec(
        `INSERT INTO do_ws_tickets (ticket, kind, actor_id, name, session_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ticket,
        body.kind,
        body.id,
        body.name,
        body.sessionId ?? null,
        Date.now() + 30_000
      );
      return Response.json({ ticket, expiresInSec: 30 });
    }

    // 7. ワンタイム WebSocket チケット消費（1回限り）
    if (url.pathname === "/tickets/consume" && request.method === "POST") {
      this.pruneTickets();
      const body = (await request.json()) as { ticket?: string };
      if (!body.ticket) return Response.json({ ok: false }, { status: 400 });

      const rows = this.ctx.storage.sql
        .exec(
          `DELETE FROM do_ws_tickets WHERE ticket = ? AND expires_at > ?
           RETURNING kind, actor_id, name, session_id`,
          body.ticket,
          Date.now()
        )
        .toArray();

      const row = rows[0];
      if (!row) {
        return Response.json({ ok: false }, { status: 401 });
      }
      const meta: SocketMeta = {
        kind: row.kind === "device" ? "device" : "user",
        id: String(row.actor_id),
        name: String(row.name),
        sessionId: row.session_id ? String(row.session_id) : undefined,
      };
      return Response.json({ ok: true, meta });
    }

    // 8. レートリミット（H-6）
    if (url.pathname === "/ratelimit/check" && request.method === "POST") {
      const body = (await request.json()) as { key: string; limit: number; windowSec: number };
      const now = Date.now();
      const existing = this.rateLimits.get(body.key);
      if (!existing || existing.resetAt <= now) {
        this.rateLimits.set(body.key, { count: 1, resetAt: now + body.windowSec * 1000 });
        return Response.json({ allowed: true, remaining: Math.max(0, body.limit - 1) });
      }
      if (existing.count >= body.limit) {
        return Response.json({
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil((existing.resetAt - now) / 1000),
        });
      }
      existing.count += 1;
      return Response.json({ allowed: true, remaining: Math.max(0, body.limit - existing.count) });
    }

    // 9. WebSocket アップグレード
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const meta: SocketMeta = {
        kind: url.searchParams.get("kind") === "device" ? "device" : "user",
        id: url.searchParams.get("id") ?? "unknown",
        name: url.searchParams.get("name") ?? "",
        sessionId: url.searchParams.get("sessionId") ?? undefined,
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
    if (message.length > MAX_WS_MESSAGE_BYTES) {
      ws.close(1009, "Message too large");
      return;
    }

    const now = Date.now();
    const bucket = this.socketRate.get(ws);
    if (!bucket || bucket.resetAt <= now) {
      this.socketRate.set(ws, { count: 1, resetAt: now + 5000 });
    } else {
      bucket.count += 1;
      if (bucket.count > 40) return;
    }

    const sender = ws.deserializeAttachment() as SocketMeta | null;
    try {
      const parsed = JSON.parse(message) as Record<string, unknown>;
      const type = parsed.type;

      if (type === "ping") {
        ws.send(JSON.stringify({ type: "pong", ts: now }));
        return;
      }

      if (!sender || typeof parsed.callId !== "string") return;

      this.pruneCalls();
      const call = this.getActiveCall(parsed.callId);
      if (!call) return;

      const isCaller = sender.kind === call.callerKind && sender.id === call.callerId;
      const isCallee = sender.kind === call.calleeKind && sender.id === call.calleeId;
      if (!isCaller && !isCallee) {
        return;
      }

      const peerKind = isCaller ? call.calleeKind : call.callerKind;
      const peerId = isCaller ? call.calleeId : call.callerId;

      if (type === "call:accept") {
        if (!isCallee) return;
        this.ctx.storage.sql.exec(
          `UPDATE do_active_calls SET accepted = 1 WHERE call_id = ?`,
          call.callId
        );
        this.sendToTarget(
          {
            type: "call:accept",
            callId: call.callId,
            acceptorKind: sender.kind,
            acceptorId: sender.id,
          },
          call.callerKind,
          call.callerId,
          ws
        );
        return;
      }

      if (type === "call:reject") {
        this.deleteActiveCall(call.callId);
        this.sendToTarget(
          {
            type: "call:reject",
            callId: call.callId,
            reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 120) : undefined,
          },
          peerKind,
          peerId,
          ws
        );
        return;
      }

      if (type === "call:hangup") {
        this.deleteActiveCall(call.callId);
        this.sendToTarget({ type: "call:hangup", callId: call.callId }, peerKind, peerId, ws);
        return;
      }

      if (type === "call:signal" && parsed.signal) {
        if (!call.accepted) return;
        this.sendToTarget(
          {
            type: "call:signal",
            callId: call.callId,
            fromKind: sender.kind,
            fromId: sender.id,
            targetKind: peerKind,
            targetId: peerId,
            signal: parsed.signal as Extract<RealtimeEvent, { type: "call:signal" }>["signal"],
          },
          peerKind,
          peerId,
          ws
        );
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

  private getActiveCall(callId: string): ActiveCallRecord | null {
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT call_id, caller_kind, caller_id, callee_kind, callee_id, accepted, created_at
         FROM do_active_calls WHERE call_id = ?`,
        callId
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;
    return {
      callId: String(row.call_id),
      callerKind: row.caller_kind === "device" ? "device" : "user",
      callerId: String(row.caller_id),
      calleeKind: row.callee_kind === "device" ? "device" : "user",
      calleeId: String(row.callee_id),
      accepted: Number(row.accepted) === 1,
      createdAt: Number(row.created_at),
    };
  }

  private deleteActiveCall(callId: string) {
    this.ctx.storage.sql.exec(`DELETE FROM do_active_calls WHERE call_id = ?`, callId);
  }

  private pruneCalls() {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `DELETE FROM do_active_calls WHERE (accepted = 0 AND created_at < ?) OR (accepted = 1 AND created_at < ?)`,
      now - CALL_RING_TTL_MS,
      now - CALL_ACTIVE_TTL_MS
    );
  }

  private pruneTickets() {
    this.ctx.storage.sql.exec(`DELETE FROM do_ws_tickets WHERE expires_at <= ?`, Date.now());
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
