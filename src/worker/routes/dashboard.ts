import { Hono } from "hono";
import { and, asc, desc, eq, gte } from "drizzle-orm";
import { getLocalDateString, getLocalStartOfDayUtcIso } from "@shared/kiosk";
import type { CheckinRecord, DashboardPayload, DeviceSummary } from "@shared/types";
import type { AppBindings } from "../env";
import { calendarEvents, checkins, devices, getDb, householdSettings, messages, photos, users } from "../db";
import { requireAuth } from "../lib/auth";
import { fetchWeather } from "../lib/weather";
import { buildSignedMediaUrl } from "../lib/security";
import { isDeviceOnline, parseDeviceSettings } from "./devices";

export const dashboardRoutes = new Hono<AppBindings>();

dashboardRoutes.get("/", requireAuth({ allowDevice: true, allowUser: true, apiScope: "dashboard:read" }), async (c) => {
  const db = getDb(c.env.DB);
  const principal = c.get("principal")!;
  const now = new Date();
  const nowIso = now.toISOString();

  const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  if (!household) {
    return c.json({ error: "NotInitialized", message: "初期セットアップが完了していません" }, 503);
  }

  const tz = household.timezone || c.env.TIMEZONE || "Asia/Tokyo";
  const lang = household.language === "en" ? "en" : "ja";
  const todayStr = getLocalDateString(now, tz);

  // 端末情報の取得 & デバイスアクセス時は lastSeenAt を更新
  let deviceSummary: DeviceSummary | null = null;
  let targetDeviceRow = null;
  if (principal.kind === "device") {
    await db.update(devices).set({ lastSeenAt: nowIso }).where(eq(devices.id, principal.device.id)).run();
    targetDeviceRow = await db.select().from(devices).where(eq(devices.id, principal.device.id)).get();
  } else {
    targetDeviceRow = await db.select().from(devices).orderBy(desc(devices.lastSeenAt)).get();
  }

  if (targetDeviceRow) {
    const ch = await db
      .select()
      .from(checkins)
      .where(and(eq(checkins.deviceId, targetDeviceRow.id), eq(checkins.checkinDate, todayStr)))
      .get();

    const todayCheckin: CheckinRecord | null = ch
      ? {
          id: ch.id,
          deviceId: ch.deviceId,
          checkinDate: ch.checkinDate,
          kind: ch.kind === "manual" ? "manual" : "morning",
          note: ch.note,
          createdAt: ch.createdAt,
        }
      : null;

    deviceSummary = {
      id: targetDeviceRow.id,
      name: targetDeviceRow.name,
      settings: parseDeviceSettings(targetDeviceRow.settingsJson),
      lastSeenAt: targetDeviceRow.lastSeenAt,
      lastInteractionAt: targetDeviceRow.lastInteractionAt,
      online: isDeviceOnline(targetDeviceRow.lastSeenAt),
      todayCheckin,
      createdAt: targetDeviceRow.createdAt,
    };
  }

  // M-7: 家庭タイムゾーンの当日 00:00:00 (UTC ISO) 以降の予定を取得（JST 9時前の予定落ちを防止）
  const startOfToday = getLocalStartOfDayUtcIso(now, tz);

  const [weather, eventRows, messageRows, photoRows, contactRows] = await Promise.all([
    fetchWeather(household.locationName, household.lat, household.lon, tz, lang),
    db
      .select()
      .from(calendarEvents)
      .where(gte(calendarEvents.startAt, startOfToday))
      .orderBy(asc(calendarEvents.startAt))
      .limit(15)
      .all(),
    db.select().from(messages).orderBy(desc(messages.createdAt)).limit(20).all(),
    db
      .select()
      .from(photos)
      .where(eq(photos.enabled, 1))
      .orderBy(desc(photos.createdAt))
      .limit(40)
      .all(),
    db.select().from(users).where(eq(users.canCall, 1)).orderBy(asc(users.createdAt)).all(),
  ]);

  const signedMessages = await Promise.all(
    messageRows.map(async (m) => ({
      id: m.id,
      senderUserId: m.senderUserId,
      senderName: m.senderName,
      source: m.source as DashboardPayload["messages"][number]["source"],
      type: (m.type === "audio" ? "audio" : "text") as "audio" | "text",
      audioUrl: m.audioR2Key ? await buildSignedMediaUrl(m.audioR2Key, c.env.APP_SECRET) : null,
      audioMime: m.audioMime,
      audioDurationSec: m.audioDurationSec,
      transcriptText: m.transcriptText,
      transcriptStatus: m.transcriptStatus as DashboardPayload["messages"][number]["transcriptStatus"],
      readAt: m.readAt,
      readByDeviceId: m.readByDeviceId,
      createdAt: m.createdAt,
    }))
  );

  const signedPhotos = await Promise.all(
    photoRows.map(async (p) => ({
      id: p.id,
      source: p.source as DashboardPayload["photos"][number]["source"],
      url: await buildSignedMediaUrl(p.r2Key, c.env.APP_SECRET),
      caption: p.caption,
      uploadedBy: p.uploadedBy,
      enabled: Boolean(p.enabled),
      createdAt: p.createdAt,
    }))
  );

  const payload: DashboardPayload = {
    household: {
      id: household.id,
      householdName: household.householdName,
      locationName: household.locationName,
      lat: household.lat,
      lon: household.lon,
      timezone: tz,
      language: lang,
    },
    device: deviceSummary,
    weather,
    events: eventRows.map((e) => ({
      id: e.id,
      externalProvider: e.externalProvider,
      externalId: e.externalId,
      title: e.title,
      description: e.description,
      startAt: e.startAt,
      endAt: e.endAt,
      allDay: Boolean(e.allDay),
      color: e.color,
      createdBy: e.createdBy,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    })),
    messages: signedMessages,
    photos: signedPhotos,
    contacts: contactRows.map((u) => ({
      id: u.id,
      name: u.name,
      avatarUrl: u.avatarUrl,
      canCall: Boolean(u.canCall),
    })),
    serverTime: nowIso,
  };

  return c.json(payload);
});
