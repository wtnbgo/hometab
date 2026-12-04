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
      CREATE TABLE IF NOT EXISTS do_rate_limits (
        bucket_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_do_rate_limits_reset ON do_rate_limits(reset_at);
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

    // 5. セッション失効・ユーザー削除・端末削除時の即時切断＋未使用チケット破棄（H-7 / F1）
    if (url.pathname === "/disconnect" && request.method === "POST") {
      const body = (await request.json()) as {
        kind: "device" | "user";
        id: string;
        sessionId?: string;
      };
      if (body.sessionId) {
        this.ctx.storage.sql.exec(
          `DELETE FROM do_ws_tickets WHERE kind = ? AND actor_id = ? AND session_id = ?`,
          body.kind,
          body.id,
          body.sessionId
        );
      } else {
        this.ctx.storage.sql.exec(
          `DELETE FROM do_ws_tickets WHERE kind = ? AND actor_id = ?`,
          body.kind,
          body.id
        );
      }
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

    // 8. レートリミット（M-1: DO SQLite 永続化 + 期限切れ掃除）
    if (url.pathname === "/ratelimit/check" && request.method === "POST") {
      const body = (await request.json()) as { key: string; limit: number; windowSec: number };
      const now = Date.now();
      this.ctx.storage.sql.exec(`DELETE FROM do_rate_limits WHERE reset_at <= ?`, now);

      const rows = this.ctx.storage.sql
        .exec(`SELECT count, reset_at FROM do_rate_limits WHERE bucket_key = ?`, body.key)
        .toArray();
      const existing = rows[0];

      if (!existing) {
        const resetAt = now + body.windowSec * 1000;
        this.ctx.storage.sql.exec(
          `INSERT INTO do_rate_limits (bucket_key, count, reset_at) VALUES (?, 1, ?)`,
          body.key,
          resetAt
        );
        return Response.json({ allowed: true, remaining: Math.max(0, body.limit - 1) });
      }

      const currentCount = Number(existing.count);
      const resetAt = Number(existing.reset_at);
      if (currentCount >= body.limit) {
        return Response.json({
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil((resetAt - now) / 1000)),
        });
      }

      const nextCount = currentCount + 1;
      this.ctx.storage.sql.exec(
        `UPDATE do_rate_limits SET count = ? WHERE bucket_key = ?`,
        nextCount,
        body.key
      );
      return Response.json({ allowed: true, remaining: Math.max(0, body.limit - nextCount) });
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
    if (!meta) return;

    const remaining = this.ctx.getWebSockets().filter((sock) => {
      if (sock === ws) return false;
      const m = sock.deserializeAttachment() as SocketMeta | null;
      return m?.kind === meta.kind && m.id === meta.id;
    });

    if (remaining.length === 0) {
      if (meta.kind === "device") {
        this.broadcast({
          type: "presence:update",
          deviceId: meta.id,
          online: false,
          lastSeenAt: new Date().toISOString(),
        });
      }

      // M-2: 切断された当事者に紐づく未終了通話があれば相手へ hangup を通知して後始末
      const rows = this.ctx.storage.sql
        .exec(
          `DELETE FROM do_active_calls
           WHERE (caller_kind = ? AND caller_id = ?) OR (callee_kind = ? AND callee_id = ?)
           RETURNING call_id, caller_kind, caller_id, callee_kind, callee_id`,
          meta.kind,
          meta.id,
          meta.kind,
          meta.id
        )
        .toArray();
      for (const row of rows) {
        const callId = String(row.call_id);
        const callerKind = row.caller_kind === "device" ? "device" : "user";
        const callerId = String(row.caller_id);
        const calleeKind = row.callee_kind === "device" ? "device" : "user";
        const calleeId = String(row.callee_id);
        const ev: RealtimeEvent = { type: "call:hangup", callId };
        this.sendToTarget(ev, callerKind, callerId, ws);
        this.sendToTarget(ev, calleeKind, calleeId, ws);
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
    // M-2: 期限切れ通話削除時に双方当事者へ hangup を通知してチャイム鳴りっぱなしを防止
    const expired = this.ctx.storage.sql
      .exec(
        `DELETE FROM do_active_calls
         WHERE (accepted = 0 AND created_at < ?) OR (accepted = 1 AND created_at < ?)
         RETURNING call_id, caller_kind, caller_id, callee_kind, callee_id`,
        now - CALL_RING_TTL_MS,
        now - CALL_ACTIVE_TTL_MS
      )
      .toArray();
    for (const row of expired) {
      const ev: RealtimeEvent = { type: "call:hangup", callId: String(row.call_id) };
      this.sendToTarget(ev, row.caller_kind === "device" ? "device" : "user", String(row.caller_id));
      this.sendToTarget(ev, row.callee_kind === "device" ? "device" : "user", String(row.callee_id));
    }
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
