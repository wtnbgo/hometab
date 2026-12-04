import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import {
  ClaimPairingCodeSchema,
  CreateCheckinSchema,
  CreatePairingCodeSchema,
  DEFAULT_KIOSK_SETTINGS,
  KioskSettingsSchema,
} from "@shared/schemas";
import { getLocalDateString } from "@shared/kiosk";
import type { CheckinRecord, DeviceSummary } from "@shared/types";
import type { AppBindings } from "../env";
import { checkins, devices, getDb, householdSettings, pairingCodes } from "../db";
import { generateId, generatePairingCode, generateToken, sha256Hex } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { broadcastEvent, checkRateLimit, disconnectSockets } from "../lib/realtime";
import { dispatchChatNotifications } from "../lib/integrations/chat";

export const deviceRoutes = new Hono<AppBindings>();

export function parseDeviceSettings(rawJson: string) {
  try {
    return KioskSettingsSchema.parse(JSON.parse(rawJson));
  } catch {
    return DEFAULT_KIOSK_SETTINGS;
  }
}

export function isDeviceOnline(lastSeenAt: string | null): boolean {
  if (!lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < 2 * 60 * 1000;
}

// 管理者: 6桁ペアリングコード発行（有効期限 10 分）
deviceRoutes.post("/pairing-codes", requireAuth({ adminOnly: true }), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = CreatePairingCodeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const principal = c.get("principal")!;
  const createdBy = principal.kind === "user" ? principal.user.id : null;
  const db = getDb(c.env.DB);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  // L-10: 使用済み・期限切れコードとの主キー衝突を回避するため最大5回リトライ
  let code = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generatePairingCode();
    try {
      await db.insert(pairingCodes).values({
        code: candidate,
        deviceName: parsed.data.deviceName,
        createdBy,
        expiresAt,
        createdAt: now.toISOString(),
      });
      code = candidate;
      break;
    } catch {
      // 主キー衝突時は再生成
    }
  }
  if (!code) {
    return c.json({ error: "CodeGenerationFailed", message: "ペアリングコードの発行に失敗しました" }, 500);
  }

  return c.json({ code, deviceName: parsed.data.deviceName, expiresAt }, 201);
});

// タブレット端末: 6桁コードでペアリング（H-6 IP別レート制限 + M-3 原子的1回限り消費）
deviceRoutes.post("/pair", async (c) => {
  const clientIp = c.req.header("cf-connecting-ip") ?? "unknown";
  const ipLimit = await checkRateLimit(c.env, `pair:ip:${clientIp}`, 5, 600);
  if (!ipLimit.allowed) {
    return c.json(
      { error: "TooManyRequests", message: "ペアリング試行回数が上限に達しました。しばらくお待ちください。" },
      429
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = ClaimPairingCodeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const nowIso = new Date().toISOString();

  // M-3: 原子的消費（並行送信でも1端末しか通過できない）
  const consumed = await c.env.DB.prepare(
    `UPDATE pairing_codes
       SET used_at = ?
     WHERE code = ?
       AND used_at IS NULL
       AND expires_at > ?
     RETURNING code, device_name`
  )
    .bind(nowIso, parsed.data.code, nowIso)
    .first<{ code: string; device_name: string }>();

  if (!consumed) {
    return c.json(
      { error: "InvalidPairingCode", message: "ペアリングコードが無効または期限切れです" },
      400
    );
  }

  const deviceId = generateId("dev");
  const rawToken = `ht_dev_${generateToken(32)}`;
  const tokenHash = await sha256Hex(rawToken);
  const db = getDb(c.env.DB);

  await db.insert(devices).values({
    id: deviceId,
    name: consumed.device_name,
    tokenHash,
    settingsJson: JSON.stringify(DEFAULT_KIOSK_SETTINGS),
    lastSeenAt: nowIso,
    lastInteractionAt: nowIso,
    createdAt: nowIso,
  });

  return c.json(
    {
      deviceId,
      deviceName: consumed.device_name,
      deviceToken: rawToken,
      settings: DEFAULT_KIOSK_SETTINGS,
    },
    201
  );
});

// 登録端末一覧
deviceRoutes.get("/", requireAuth({ allowUser: true, apiScope: "device:read" }), async (c) => {
  const db = getDb(c.env.DB);
  const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  const tz = household?.timezone ?? c.env.TIMEZONE ?? "Asia/Tokyo";
  const todayStr = getLocalDateString(new Date(), tz);

  const deviceRows = await db.select().from(devices).orderBy(desc(devices.createdAt)).all();
  const todayCheckins = await db.select().from(checkins).where(eq(checkins.checkinDate, todayStr)).all();
  const checkinMap = new Map<string, CheckinRecord>();
  for (const ch of todayCheckins) {
    checkinMap.set(ch.deviceId, {
      id: ch.id,
      deviceId: ch.deviceId,
      checkinDate: ch.checkinDate,
      kind: ch.kind === "manual" ? "manual" : "morning",
      note: ch.note,
      createdAt: ch.createdAt,
    });
  }

  const list: DeviceSummary[] = deviceRows.map((d) => ({
    id: d.id,
    name: d.name,
    settings: parseDeviceSettings(d.settingsJson),
    lastSeenAt: d.lastSeenAt,
    lastInteractionAt: d.lastInteractionAt,
    online: isDeviceOnline(d.lastSeenAt),
    todayCheckin: checkinMap.get(d.id) ?? null,
    createdAt: d.createdAt,
  }));

  return c.json({ devices: list });
});

// 管理者: キオスク詳細設定の更新
deviceRoutes.patch("/:id/settings", requireAuth({ adminOnly: true }), async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const db = getDb(c.env.DB);

  const dev = await db.select().from(devices).where(eq(devices.id, id)).get();
  if (!dev) {
    return c.json({ error: "NotFound", message: "端末が見つかりません" }, 404);
  }

  const merged = { ...parseDeviceSettings(dev.settingsJson), ...(body ?? {}) };
  const parsed = KioskSettingsSchema.safeParse(merged);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  await db
    .update(devices)
    .set({ settingsJson: JSON.stringify(parsed.data) })
    .where(eq(devices.id, id))
    .run();

  c.executionCtx.waitUntil(
    broadcastEvent(c.env, { type: "device:settings", deviceId: id, settings: parsed.data })
  );

  return c.json({ ok: true, settings: parsed.data });
});

// 管理者: 端末削除（H-7: 既存 WebSocket を即時切断）
deviceRoutes.delete("/:id", requireAuth({ adminOnly: true }), async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  await db.delete(devices).where(eq(devices.id, id)).run();
  c.executionCtx.waitUntil(disconnectSockets(c.env, { kind: "device", id }));
  return c.json({ ok: true });
});

// タブレット端末: Heartbeat
deviceRoutes.post("/heartbeat", requireAuth({ allowDevice: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "device") return c.json({ error: "Forbidden" }, 403);

  const body = (await c.req.json().catch(() => ({}))) as { interacted?: boolean };
  const nowIso = new Date().toISOString();
  const db = getDb(c.env.DB);

  await db
    .update(devices)
    .set(
      body.interacted
        ? { lastSeenAt: nowIso, lastInteractionAt: nowIso }
        : { lastSeenAt: nowIso }
    )
    .where(eq(devices.id, principal.device.id))
    .run();

  return c.json({ ok: true, serverTime: nowIso });
});

// タブレット端末: 自身のプライバシー設定（自動応答の一時停止）切替（M-11）
deviceRoutes.patch("/self/privacy", requireAuth({ allowDevice: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "device") return c.json({ error: "Forbidden" }, 403);

  const body = (await c.req.json().catch(() => ({}))) as { allowAutoAnswer?: boolean };
  if (typeof body.allowAutoAnswer !== "boolean") {
    return c.json({ error: "ValidationError" }, 400);
  }

  const db = getDb(c.env.DB);
  const dev = await db.select().from(devices).where(eq(devices.id, principal.device.id)).get();
  if (!dev) return c.json({ error: "NotFound" }, 404);

  const nextSettings = KioskSettingsSchema.parse({
    ...parseDeviceSettings(dev.settingsJson),
    allowAutoAnswer: body.allowAutoAnswer,
  });

  await db
    .update(devices)
    .set({ settingsJson: JSON.stringify(nextSettings) })
    .where(eq(devices.id, dev.id))
    .run();

  c.executionCtx.waitUntil(
    broadcastEvent(c.env, { type: "device:settings", deviceId: dev.id, settings: nextSettings })
  );

  return c.json({ ok: true, settings: nextSettings });
});

// タブレット端末: 「おはよう！」チェックイン
deviceRoutes.post("/checkin", requireAuth({ allowDevice: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "device") return c.json({ error: "Forbidden" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const parsed = CreateCheckinSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  const tz = household?.timezone ?? c.env.TIMEZONE ?? "Asia/Tokyo";
  const nowIso = new Date().toISOString();
  const todayStr = getLocalDateString(new Date(), tz);

  const existing = await db
    .select()
    .from(checkins)
    .where(and(eq(checkins.deviceId, principal.device.id), eq(checkins.checkinDate, todayStr)))
    .get();

  await db
    .update(devices)
    .set({ lastSeenAt: nowIso, lastInteractionAt: nowIso })
    .where(eq(devices.id, principal.device.id))
    .run();

  if (existing) {
    const rec: CheckinRecord = {
      id: existing.id,
      deviceId: existing.deviceId,
      checkinDate: existing.checkinDate,
      kind: existing.kind === "manual" ? "manual" : "morning",
      note: existing.note,
      createdAt: existing.createdAt,
    };
    return c.json({ ok: true, checkin: rec, alreadyCheckedIn: true });
  }

  const rec: CheckinRecord = {
    id: generateId("chk"),
    deviceId: principal.device.id,
    checkinDate: todayStr,
    kind: parsed.data.kind,
    note: parsed.data.note ?? null,
    createdAt: nowIso,
  };

  await db.insert(checkins).values({
    id: rec.id,
    deviceId: rec.deviceId,
    checkinDate: rec.checkinDate,
    kind: rec.kind,
    note: rec.note,
    createdAt: rec.createdAt,
  });

  c.executionCtx.waitUntil(
    Promise.all([
      broadcastEvent(c.env, { type: "checkin:new", checkin: rec }),
      dispatchChatNotifications(
        c.env,
        "checkin",
        `☀️ ${principal.device.name} から「おはよう！」が届きました`,
        `確認時刻: ${new Date(nowIso).toLocaleTimeString("ja-JP", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}`
      ),
    ])
  );

  return c.json({ ok: true, checkin: rec, alreadyCheckedIn: false }, 201);
});
