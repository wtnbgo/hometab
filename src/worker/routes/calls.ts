import { Hono } from "hono";
import { and, desc, eq, gt, or } from "drizzle-orm";
import { getLocalHourInZone, isNightTime } from "@shared/kiosk";
import type { CallLogItem, CallSessionInfo } from "@shared/types";
import type { AppBindings } from "../env";
import { callLogs, devices, getDb, householdSettings, users } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { generateIceServers } from "../lib/turn";
import {
  checkRateLimit,
  endActiveCall,
  registerActiveCall,
  sendRealtimeToTarget,
} from "../lib/realtime";
import { sendWebPushToUser } from "../lib/webpush";
import { dispatchChatNotifications } from "../lib/integrations/chat";
import { parseDeviceSettings } from "./devices";

export const callRoutes = new Hono<AppBindings>();

const VALID_END_STATUSES = new Set(["ended", "rejected", "missed"]);
const CALL_RING_MAX_AGE_MS = 3 * 60 * 1000;

async function hydrateCallSession(
  db: ReturnType<typeof getDb>,
  log: typeof callLogs.$inferSelect,
  iceServers: CallSessionInfo["iceServers"]
): Promise<CallSessionInfo> {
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

  return {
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
}

function isCallParticipant(
  principal: NonNullable<AppBindings["Variables"]["principal"]>,
  log: typeof callLogs.$inferSelect
): boolean {
  if (principal.kind === "user") {
    if (principal.user.role === "admin") return true;
    return (
      (log.callerType === "user" && log.callerId === principal.user.id) ||
      (log.calleeType === "user" && log.calleeId === principal.user.id)
    );
  }
  if (principal.kind === "device") {
    return (
      (log.callerType === "device" && log.callerId === principal.device.id) ||
      (log.calleeType === "device" && log.calleeId === principal.device.id)
    );
  }
  return false;
}

// M-6: ICE サーバー取得は通話権限ありのユーザーまたは端末のみ + レート制限
callRoutes.get("/ice-servers", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind === "user" && !principal.user.canCall) {
    return c.json({ error: "Forbidden", message: "ビデオ通話の権限がありません" }, 403);
  }
  const actorKey =
    principal.kind === "device"
      ? `dev:${principal.device.id}`
      : principal.kind === "user"
        ? `usr:${principal.user.id}`
        : "other";
  const rl = await checkRateLimit(c.env, `ice:${actorKey}`, 20, 600);
  if (!rl.allowed) {
    return c.json({ error: "TooManyRequests" }, 429);
  }

  const iceServers = await generateIceServers(c.env);
  return c.json({ iceServers });
});

// 通話開始（C-1 / H-1 / M-11: 許可検証 + RoomHub 状態登録 + 実家側自動応答設定の尊重）
callRoutes.post("/", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  const actorKey =
    principal.kind === "device"
      ? `dev:${principal.device.id}`
      : principal.kind === "user"
        ? `usr:${principal.user.id}`
        : "other";
  const rl = await checkRateLimit(c.env, `call:${actorKey}`, 20, 600);
  if (!rl.allowed) {
    return c.json({ error: "TooManyRequests", message: "発信回数の上限に達しました" }, 429);
  }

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
    if (!principal.user.canCall) {
      return c.json({ error: "Forbidden", message: "ビデオ通話の権限がありません" }, 403);
    }
    const targetDevice = body.targetDeviceId
      ? await db.select().from(devices).where(eq(devices.id, body.targetDeviceId)).get()
      : await db.select().from(devices).orderBy(desc(devices.lastSeenAt)).get();

    if (!targetDevice) {
      return c.json({ error: "NotFound", message: "接続先の実家タブレットが見つかりません" }, 404);
    }

    // M-11: 自動応答は「発信者の許可」かつ「端末側の自動応答許可」かつ「夜間静音ルール」すべてを満たす場合のみ
    const devSettings = parseDeviceSettings(targetDevice.settingsJson);
    const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
    const tz = household?.timezone ?? c.env.TIMEZONE ?? "Asia/Tokyo";
    const localHour = getLocalHourInZone(new Date(), tz);
    const blockedByNight = devSettings.autoAnswerQuietDuringNight && isNightTime(localHour, devSettings);

    callerKind = "user";
    callerId = principal.user.id;
    callerName = principal.user.name;
    calleeKind = "device";
    calleeId = targetDevice.id;
    calleeName = targetDevice.name;
    autoAnswer = Boolean(principal.user.canAutoAnswer && devSettings.allowAutoAnswer && !blockedByNight);
  } else if (principal.kind === "device") {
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

  // C-1 / H-1: RoomHub に当事者情報と未承認状態を登録してから ring 通知
  await registerActiveCall(c.env, {
    callId,
    callerKind,
    callerId,
    calleeKind,
    calleeId,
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

  c.executionCtx.waitUntil(sendRealtimeToTarget(c.env, { type: "call:ring", call: session }, calleeKind, calleeId));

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
          `応答URL: ${joinUrl}`
        ),
      ])
    );
  }

  return c.json({ ok: true, call: session }, 201);
});

// H-2: 自分宛ての呼び出し中着信（3分以内）を取得（アプリを閉じていた家族が Push 通知タップで合流するため）
callRoutes.get("/pending", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  const calleeType = principal.kind === "device" ? "device" : principal.kind === "user" ? "user" : null;
  const calleeId = principal.kind === "device" ? principal.device.id : principal.kind === "user" ? principal.user.id : null;
  if (!calleeType || !calleeId) return c.json({ call: null });

  const db = getDb(c.env.DB);
  const cutoffIso = new Date(Date.now() - CALL_RING_MAX_AGE_MS).toISOString();
  const pending = await db
    .select()
    .from(callLogs)
    .where(
      and(
        eq(callLogs.calleeType, calleeType),
        eq(callLogs.calleeId, calleeId),
        eq(callLogs.status, "ringing"),
        gt(callLogs.startedAt, cutoffIso)
      )
    )
    .orderBy(desc(callLogs.startedAt))
    .get();

  if (!pending) {
    return c.json({ call: null });
  }

  const iceServers = await generateIceServers(c.env);
  const session = await hydrateCallSession(db, pending, iceServers);
  return c.json({ call: session });
});

// H-1 / L-11: 進行中通話の取得（当事者または管理者のみ許可、3分超過の古い ringing は missed 扱い）
callRoutes.get("/:id", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const log = await db.select().from(callLogs).where(eq(callLogs.id, id)).get();
  if (!log) return c.json({ error: "NotFound" }, 404);

  if (!isCallParticipant(principal, log)) {
    return c.json({ error: "Forbidden", message: "この通話へのアクセス権限がありません" }, 403);
  }

  const isExpiredRinging =
    log.status === "ringing" && Date.now() - new Date(log.startedAt).getTime() > CALL_RING_MAX_AGE_MS;
  const effectiveStatus = isExpiredRinging ? "missed" : log.status;

  const iceServers = await generateIceServers(c.env);
  const session = await hydrateCallSession(db, log, iceServers);
  return c.json({ call: session, status: effectiveStatus });
});

// H-1: 通話終了（当事者または管理者のみ許可、列挙ステータスのみ受理、当事者のみへ通知）
callRoutes.post("/:id/end", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const log = await db.select().from(callLogs).where(eq(callLogs.id, id)).get();
  if (!log) return c.json({ error: "NotFound" }, 404);

  if (!isCallParticipant(principal, log)) {
    return c.json({ error: "Forbidden", message: "この通話を操作する権限がありません" }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as { status?: string };
  const nextStatus = body.status && VALID_END_STATUSES.has(body.status) ? body.status : "ended";

  if (!log.endedAt) {
    await db
      .update(callLogs)
      .set({
        status: nextStatus,
        endedAt: new Date().toISOString(),
      })
      .where(eq(callLogs.id, id))
      .run();
  }

  c.executionCtx.waitUntil(endActiveCall(c.env, id));
  return c.json({ ok: true });
});

// H-1 / L-11: 通話履歴一覧（SQL WHERE 句で当事者絞り込み）
callRoutes.get("/", requireAuth({ allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const db = getDb(c.env.DB);
  const rows =
    principal.user.role === "admin"
      ? await db.select().from(callLogs).orderBy(desc(callLogs.startedAt)).limit(30).all()
      : await db
          .select()
          .from(callLogs)
          .where(
            or(
              and(eq(callLogs.callerType, "user"), eq(callLogs.callerId, principal.user.id)),
              and(eq(callLogs.calleeType, "user"), eq(callLogs.calleeId, principal.user.id))
            )
          )
          .orderBy(desc(callLogs.startedAt))
          .limit(30)
          .all();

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
