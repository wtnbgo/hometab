import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import type { CallLogItem, CallSessionInfo } from "@shared/types";
import type { AppBindings } from "../env";
import { callLogs, devices, getDb, users } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { generateIceServers } from "../lib/turn";
import { broadcastEvent, sendRealtimeToTarget } from "../lib/realtime";
import { sendWebPushToUser } from "../lib/webpush";
import { dispatchChatNotifications } from "../lib/integrations/chat";

export const callRoutes = new Hono<AppBindings>();

// 通話用の ICE サーバー情報（TURN/STUN）を取得（着信側が応答時に呼ぶ）
callRoutes.get("/ice-servers", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const iceServers = await generateIceServers(c.env);
  return c.json({ iceServers });
});

// 通話開始（登録済みメンバー・登録済みタブレット間のみ許可）
callRoutes.post("/", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  const body = (await c.req.json().catch(() => ({}))) as {
    targetDeviceId?: string;
    targetUserId?: string;
  };

  const db = getDb(c.env.DB);
  const nowIso = new Date().toISOString();
  const origin = new URL(c.req.url).origin;

  let callerKind: "user" | "device";
  let callerId: string;
  let callerName: string;
  let calleeKind: "user" | "device";
  let calleeId: string;
  let calleeName: string;
  let autoAnswer = false;

  if (principal.kind === "user") {
    // 家族 → 実家タブレット
    if (!principal.user.canCall) {
      return c.json({ error: "Forbidden", message: "ビデオ通話の権限がありません" }, 403);
    }
    const targetDevice = body.targetDeviceId
      ? await db.select().from(devices).where(eq(devices.id, body.targetDeviceId)).get()
      : await db.select().from(devices).orderBy(desc(devices.lastSeenAt)).get();

    if (!targetDevice) {
      return c.json({ error: "NotFound", message: "接続先の実家タブレットが見つかりません" }, 404);
    }

    callerKind = "user";
    callerId = principal.user.id;
    callerName = principal.user.name;
    calleeKind = "device";
    calleeId = targetDevice.id;
    calleeName = targetDevice.name;
    autoAnswer = principal.user.canAutoAnswer;
  } else if (principal.kind === "device") {
    // 実家タブレット → 登録済み家族
    if (!body.targetUserId) {
      return c.json({ error: "ValidationError", message: "発信先の家族 (targetUserId) を指定してください" }, 400);
    }
    const targetUser = await db.select().from(users).where(eq(users.id, body.targetUserId)).get();
    if (!targetUser || !targetUser.canCall) {
      return c.json({ error: "Forbidden", message: "登録済み・通話許可済みの相手以外とは通話できません" }, 403);
    }

    callerKind = "device";
    callerId = principal.device.id;
    callerName = principal.device.name;
    calleeKind = "user";
    calleeId = targetUser.id;
    calleeName = targetUser.name;
  } else {
    return c.json({ error: "Forbidden" }, 403);
  }

  const callId = generateId("cal");
  const iceServers = await generateIceServers(c.env);

  await db.insert(callLogs).values({
    id: callId,
    callerType: callerKind,
    callerId,
    calleeType: calleeKind,
    calleeId,
    status: "ringing",
    startedAt: nowIso,
    endedAt: null,
  });

  const session: CallSessionInfo = {
    callId,
    callerKind,
    callerId,
    callerName,
    calleeKind,
    calleeId,
    calleeName,
    autoAnswer,
    iceServers,
    startedAt: nowIso,
  };

  // 着信側へ WebSocket で即時通知
  c.executionCtx.waitUntil(sendRealtimeToTarget(c.env, { type: "call:ring", call: session }, calleeKind, calleeId));

  // 実家 → 家族への発信時は Web Push & Discord/LINE/Slack にも通知して着信を逃さない
  if (calleeKind === "user") {
    const joinUrl = `${origin}/family?call=${encodeURIComponent(callId)}`;
    c.executionCtx.waitUntil(
      Promise.all([
        sendWebPushToUser(c.env, calleeId, {
          title: `${callerName}からテレビ電話の着信`,
          body: "タップしてビデオ通話に出る",
          url: `/family?call=${encodeURIComponent(callId)}`,
        }),
        dispatchChatNotifications(
          c.env,
          "call",
          `📞 ${callerName}からテレビ電話の着信（${calleeName}さん宛）`,
          `こちらから応答できます: ${joinUrl}`
        ),
      ])
    );
  }

  return c.json({ ok: true, call: session }, 201);
});

// 進行中の通話情報を取得（通知タップで開いた家族が合流するとき用）
callRoutes.get("/:id", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const log = await db.select().from(callLogs).where(eq(callLogs.id, id)).get();
  if (!log) return c.json({ error: "NotFound" }, 404);

  const iceServers = await generateIceServers(c.env);
  let callerName = "実家タブレット";
  let calleeName = "家族";

  if (log.callerType === "device") {
    const d = await db.select().from(devices).where(eq(devices.id, log.callerId)).get();
    if (d) callerName = d.name;
  } else {
    const u = await db.select().from(users).where(eq(users.id, log.callerId)).get();
    if (u) callerName = u.name;
  }

  if (log.calleeType === "device") {
    const d = await db.select().from(devices).where(eq(devices.id, log.calleeId)).get();
    if (d) calleeName = d.name;
  } else {
    const u = await db.select().from(users).where(eq(users.id, log.calleeId)).get();
    if (u) calleeName = u.name;
  }

  const session: CallSessionInfo = {
    callId: log.id,
    callerKind: log.callerType === "device" ? "device" : "user",
    callerId: log.callerId,
    callerName,
    calleeKind: log.calleeType === "device" ? "device" : "user",
    calleeId: log.calleeId,
    calleeName,
    autoAnswer: false,
    iceServers,
    startedAt: log.startedAt,
  };

  return c.json({ call: session, status: log.status });
});

// 通話終了
callRoutes.post("/:id/end", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { status?: string };
  const db = getDb(c.env.DB);
  const nowIso = new Date().toISOString();

  await db
    .update(callLogs)
    .set({
      status: body.status || "ended",
      endedAt: nowIso,
    })
    .where(eq(callLogs.id, id))
    .run();

  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "call:hangup", callId: id }));
  return c.json({ ok: true });
});

// 通話履歴一覧
callRoutes.get("/", requireAuth({ allowUser: true }), async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db.select().from(callLogs).orderBy(desc(callLogs.startedAt)).limit(30).all();
  const list: CallLogItem[] = rows.map((r) => ({
    id: r.id,
    callerType: r.callerType,
    callerId: r.callerId,
    calleeType: r.calleeType,
    calleeId: r.calleeId,
    status: r.status,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
  }));
  return c.json({ calls: list });
});
