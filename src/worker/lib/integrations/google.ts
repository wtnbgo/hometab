import { and, eq } from "drizzle-orm";
import { getLocalDateString } from "@shared/kiosk";
import type { Env } from "../../env";
import { calendarEvents, getDb, householdSettings, photos } from "../../db";
import { generateId } from "../crypto";
import {
  detectSafeImageFormat,
  fetchSafeExternal,
  readResponseBytesWithLimit,
} from "../security";
import { parseIcal } from "./ical";
import { getIntegration } from "./store";

const MAX_ICAL_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_DRIVE_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

async function exchangeRefreshToken(clientId: string, clientSecret: string, refreshToken: string): Promise<string> {
  const res = await fetchSafeExternal(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    },
    { allowedHosts: ["oauth2.googleapis.com"] },
    10_000
  );
  if (!res.ok) {
    throw new Error(`Google OAuth トークン更新に失敗しました (${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google access_token が取得できませんでした");
  return data.access_token;
}

export async function exchangeGoogleAuthCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  codeVerifier?: string | null
): Promise<{ refreshToken: string | null; accessToken: string }> {
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  if (codeVerifier) {
    params.set("code_verifier", codeVerifier);
  }
  const res = await fetchSafeExternal(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
    { allowedHosts: ["oauth2.googleapis.com"] },
    10_000
  );
  if (!res.ok) {
    throw new Error(`Google OAuth コード交換に失敗しました (${res.status})`);
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
  };
}

/**
 * Google カレンダー（OAuth2 Calendar API または 非公開 iCal URL）を D1 に同期する。
 */
export async function syncGoogleCalendar(env: Env): Promise<{ synced: number; mode: string }> {
  const { enabled, config } = await getIntegration(env, "google_calendar");
  if (!enabled) return { synced: 0, mode: "disabled" };

  const db = getDb(env.DB);
  const now = new Date();
  const nowIso = now.toISOString();
  const minTime = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const maxTime = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000).toISOString();

  // 方式1: OAuth2 Google Calendar API
  if (config.clientId && config.clientSecret && config.refreshToken) {
    const accessToken = await exchangeRefreshToken(config.clientId, config.clientSecret, config.refreshToken);
    const calId = encodeURIComponent(config.calendarId || "primary");
    const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`);
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("timeMin", minTime);
    url.searchParams.set("timeMax", maxTime);
    url.searchParams.set("maxResults", "50");

    const res = await fetchSafeExternal(
      url.toString(),
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { allowedHosts: ["www.googleapis.com"] },
      10_000
    );
    if (!res.ok) throw new Error(`Google Calendar API エラー (${res.status})`);
    const body = (await res.json()) as {
      items?: Array<{
        id: string;
        summary?: string;
        description?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      }>;
    };

    let synced = 0;
    for (const item of body.items ?? []) {
      const startAt = item.start?.dateTime || (item.start?.date ? `${item.start.date}T00:00:00+09:00` : null);
      if (!startAt) continue;
      const allDay = Boolean(item.start?.date && !item.start?.dateTime);
      const endAt = item.end?.dateTime || (item.end?.date ? `${item.end.date}T23:59:59+09:00` : null);

      const existing = await db
        .select()
        .from(calendarEvents)
        .where(and(eq(calendarEvents.externalProvider, "google"), eq(calendarEvents.externalId, item.id)))
        .get();

      if (existing) {
        await db
          .update(calendarEvents)
          .set({
            title: item.summary || "（タイトルなし）",
            description: item.description ?? null,
            startAt,
            endAt,
            allDay: allDay ? 1 : 0,
            updatedAt: nowIso,
          })
          .where(eq(calendarEvents.id, existing.id))
          .run();
      } else {
        await db.insert(calendarEvents).values({
          id: generateId("evt"),
          externalProvider: "google",
          externalId: item.id,
          title: item.summary || "（タイトルなし）",
          description: item.description ?? null,
          startAt,
          endAt,
          allDay: allDay ? 1 : 0,
          color: "#2563eb",
          createdBy: "Googleカレンダー",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      synced++;
    }
    return { synced, mode: "oauth2" };
  }

  // 方式2: 非公開 iCal (.ics) URL 読み取り（M-4 / M-6: HTTPS検証・リダイレクト禁止・2MB上限）
  if (config.icalUrl) {
    const res = await fetchSafeExternal(config.icalUrl, {}, {}, 10_000);
    if (!res.ok) throw new Error(`iCal URL の取得に失敗しました (${res.status})`);
    const rawBuf = await readResponseBytesWithLimit(res, MAX_ICAL_BYTES);
    const text = new TextDecoder().decode(rawBuf);
    const parsedEvents = parseIcal(text).filter((e) => e.startAt >= minTime && e.startAt <= maxTime);

    let synced = 0;
    for (const ev of parsedEvents.slice(0, 60)) {
      const existing = await db
        .select()
        .from(calendarEvents)
        .where(and(eq(calendarEvents.externalProvider, "ical"), eq(calendarEvents.externalId, ev.uid)))
        .get();

      if (existing) {
        await db
          .update(calendarEvents)
          .set({
            title: ev.title,
            description: ev.description,
            startAt: ev.startAt,
            endAt: ev.endAt,
            allDay: ev.allDay ? 1 : 0,
            updatedAt: nowIso,
          })
          .where(eq(calendarEvents.id, existing.id))
          .run();
      } else {
        await db.insert(calendarEvents).values({
          id: generateId("evt"),
          externalProvider: "ical",
          externalId: ev.uid,
          title: ev.title,
          description: ev.description,
          startAt: ev.startAt,
          endAt: ev.endAt,
          allDay: ev.allDay ? 1 : 0,
          color: "#2563eb",
          createdBy: "iCal同期",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      synced++;
    }
    return { synced, mode: "ical" };
  }

  return { synced: 0, mode: "unconfigured" };
}

/**
 * HomeTab で作成した予定を Google カレンダーへ双方向書き出しする（OAuth2 設定時）。
 */
export async function pushEventToGoogleCalendar(
  env: Env,
  input: { title: string; description?: string | null; startAt: string; endAt?: string | null; allDay: boolean }
): Promise<string | null> {
  try {
    const { enabled, config } = await getIntegration(env, "google_calendar");
    if (!enabled || !config.clientId || !config.clientSecret || !config.refreshToken) {
      return null;
    }

    const accessToken = await exchangeRefreshToken(config.clientId, config.clientSecret, config.refreshToken);
    const calId = encodeURIComponent(config.calendarId || "primary");

    const db = getDb(env.DB);
    const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
    const tz = household?.timezone ?? env.TIMEZONE ?? "Asia/Tokyo";
    // M-7: 終日予定は家庭タイムゾーンのローカル日付で書き出し（UTC の前日ずれ防止）
    const startDate = getLocalDateString(new Date(input.startAt), tz);
    const endIso =
      input.endAt || new Date(new Date(input.startAt).getTime() + 60 * 60 * 1000).toISOString();

    const body = {
      summary: input.title,
      description: input.description ?? undefined,
      start: input.allDay ? { date: startDate } : { dateTime: input.startAt },
      end: input.allDay ? { date: startDate } : { dateTime: endIso },
    };

    const res = await fetchSafeExternal(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      { allowedHosts: ["www.googleapis.com"] },
      10_000
    );

    if (!res.ok) return null;
    const created = (await res.json()) as { id?: string };
    return created.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Google ドライブ共有フォルダの画像を R2 へキャッシュ同期する（H-2/M-6: 実バイト検証 & ストリーム上限）。
 */
export async function syncGoogleDrivePhotos(env: Env): Promise<{ synced: number }> {
  const { enabled, config } = await getIntegration(env, "google_drive");
  if (!enabled || !config.clientId || !config.clientSecret || !config.refreshToken || !config.folderId) {
    return { synced: 0 };
  }

  const accessToken = await exchangeRefreshToken(config.clientId, config.clientSecret, config.refreshToken);
  const safeFolderId = config.folderId.replace(/[^a-zA-Z0-9_-]/g, "");
  const q = `'${safeFolderId}' in parents and mimeType contains 'image/' and trashed = false`;
  const listUrl = new URL("https://www.googleapis.com/drive/v3/files");
  listUrl.searchParams.set("q", q);
  listUrl.searchParams.set("fields", "files(id,name,mimeType,createdTime)");
  listUrl.searchParams.set("orderBy", "createdTime desc");
  listUrl.searchParams.set("pageSize", "20");

  const listRes = await fetchSafeExternal(
    listUrl.toString(),
    { headers: { Authorization: `Bearer ${accessToken}` } },
    { allowedHosts: ["www.googleapis.com"] },
    10_000
  );
  if (!listRes.ok) {
    throw new Error(`Google Drive API エラー (${listRes.status})`);
  }

  const data = (await listRes.json()) as {
    files?: Array<{ id: string; name: string; mimeType: string; createdTime?: string }>;
  };

  const db = getDb(env.DB);
  let synced = 0;

  for (const file of data.files ?? []) {
    const existing = await db
      .select()
      .from(photos)
      .where(and(eq(photos.source, "gdrive"), eq(photos.externalId, file.id)))
      .get();
    if (existing) continue;

    try {
      const dlRes = await fetchSafeExternal(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { allowedHosts: ["www.googleapis.com"] },
        15_000
      );
      if (!dlRes.ok) continue;

      const buf = await readResponseBytesWithLimit(dlRes, MAX_DRIVE_IMAGE_BYTES);
      const detected = detectSafeImageFormat(buf);
      if (!detected) continue;

      const photoId = generateId("pho");
      const r2Key = `photos/${photoId}.${detected.ext}`;
      await env.MEDIA_BUCKET.put(r2Key, buf, { httpMetadata: { contentType: detected.mime } });

      const caption = file.name.replace(/\.[^.]+$/, "").slice(0, 120);
      await db.insert(photos).values({
        id: photoId,
        source: "gdrive",
        externalId: file.id,
        r2Key,
        mimeType: detected.mime,
        caption,
        uploadedBy: "Googleドライブ",
        enabled: 1,
        createdAt: file.createdTime || new Date().toISOString(),
      });
      synced++;
    } catch {
      // skip oversized or invalid file
    }
  }

  return { synced };
}
