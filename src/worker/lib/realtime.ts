import type { RealtimeEvent } from "@shared/types";
import type { Env } from "../env";
import type { ActiveCallRecord, SocketMeta } from "../durable/room-hub";

function getHubStub(env: Env) {
  const id = env.ROOM_HUB.idFromName("default");
  return env.ROOM_HUB.get(id);
}

export async function broadcastEvent(env: Env, event: RealtimeEvent): Promise<void> {
  try {
    await getHubStub(env).fetch("https://room-hub/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch {
    // WebSocket通知失敗でメインAPIを落とさない
  }
}

export async function sendRealtimeToTarget(
  env: Env,
  event: RealtimeEvent,
  targetKind: "device" | "user",
  targetId: string
): Promise<void> {
  try {
    await getHubStub(env).fetch("https://room-hub/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, targetKind, targetId }),
    });
  } catch {
    // ignore
  }
}

export async function registerActiveCall(
  env: Env,
  call: Omit<ActiveCallRecord, "accepted" | "createdAt">
): Promise<void> {
  await getHubStub(env).fetch("https://room-hub/calls/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(call),
  });
}

export async function endActiveCall(env: Env, callId: string): Promise<void> {
  try {
    await getHubStub(env).fetch("https://room-hub/calls/end", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId }),
    });
  } catch {
    // ignore
  }
}

export async function disconnectSockets(
  env: Env,
  target: { kind: "device" | "user"; id: string; sessionId?: string }
): Promise<void> {
  try {
    await getHubStub(env).fetch("https://room-hub/disconnect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    });
  } catch {
    // ignore
  }
}

export async function issueWsTicket(env: Env, meta: SocketMeta): Promise<{ ticket: string; expiresInSec: number }> {
  const res = await getHubStub(env).fetch("https://room-hub/tickets/issue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(meta),
  });
  return (await res.json()) as { ticket: string; expiresInSec: number };
}

export async function consumeWsTicket(env: Env, ticket: string): Promise<SocketMeta | null> {
  const res = await getHubStub(env).fetch("https://room-hub/tickets/consume", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { ok: boolean; meta?: SocketMeta };
  return data.ok && data.meta ? data.meta : null;
}

export async function checkRateLimit(
  env: Env,
  key: string,
  limit: number,
  windowSec: number,
  failClosed = true
): Promise<{ allowed: boolean; retryAfterSec?: number }> {
  try {
    const res = await getHubStub(env).fetch("https://room-hub/ratelimit/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, limit, windowSec }),
    });
    if (!res.ok) {
      return { allowed: !failClosed, retryAfterSec: 60 };
    }
    return (await res.json()) as { allowed: boolean; retryAfterSec?: number };
  } catch {
    // M-1: セキュリティ用途（login / pair / invite / setup）は失敗時に拒否側へ倒す
    return { allowed: !failClosed, retryAfterSec: 60 };
  }
}
