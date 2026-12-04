import { and, eq } from "drizzle-orm";
import { getLocalDateString } from "@shared/kiosk";
import type { Env } from "../../env";
import { calendarEvents, getDb, householdSettings, photos } from "../../db";
import { generateId } from "../crypto";
import {
  detectSafeImageFormat,
  fetchSafeExternal,
  readResponseBytesWithLimit,
  validateExternalUrl,
} from "../security";
import { parseIcal } from "./ical";
import { getIntegration, rotateIntegrationRefreshToken } from "./store";

const MAX_ICAL_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_ONEDRIVE_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

export const ONEDRIVE_DOWNLOAD_HOST_SUFFIXES = [
  "1drv.com",
  "1drv.ms",
  "sharepoint.com",
  "storage.live.com",
  "livefilestore.com",
  "onedrive.com",
  "onedrive.live.com",
  "svc.ms",
  "microsoftpersonalcontent.com",
  "graph.microsoft.com",
];

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN_RE = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

/**
 * Microsoft Entra テナント ID を厳格に正規化する（既定: "common" で個人/M365両対応）
 */
export function sanitizeTenantId(raw?: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "common";
  const lower = trimmed.toLowerCase();
  if (lower === "common" || lower === "organizations" || lower === "consumers") {
    return lower;
  }
  if (GUID_RE.test(trimmed) || DOMAIN_RE.test(trimmed)) {
    return trimmed;
  }
  throw new Error("Microsoft Tenant ID の形式が不正です");
}

/**
 * OneDrive のフォルダパス（例: "/Pictures/HomeTab"）を Graph API 用に正規化・エンコードする。
 * 空欄時はルート直下を示す空文字を返す。
 */
export function normalizeOneDriveFolderPath(raw?: string): string {
  const trimmed = (raw ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  const segments = trimmed.split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new Error("OneDrive フォルダパスに相対パス (.. / .) は指定できません");
    }
  }
  return segments.map((s) => encodeURIComponent(s)).join("/");
}

/**
 * OneDrive のダウンロード URL / サムネイル URL が安全な Microsoft 系 HTTPS ホストか検証する
 */
export function isAllowedOneDriveDownloadUrl(rawUrl: string): boolean {
  try {
    validateExternalUrl(rawUrl, { allowedHostSuffixes: ONEDRIVE_DOWNLOAD_HOST_SUFFIXES });
    return true;
  } catch {
    return false;
  }
}

/**
 * YYYY-MM-DD の翌日を YYYY-MM-DD で返す（Microsoft Graph の終日予定 end 指定に必要）
 */
export function addOneDayToDateString(dateYmd: string): string {
  const [y, m, d] = dateYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Microsoft Graph のイベント日時オブジェクトを ISO 文字列へ正規化する
 */
export function normalizeOutlookEventDate(
  dt: { dateTime?: string; timeZone?: string } | undefined,
  isAllDay: boolean,
  isEnd = false
): string | null {
  if (!dt?.dateTime) return null;
  if (isAllDay) {
    const datePart = dt.dateTime.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return null;
    return isEnd ? `${datePart}T23:59:59+09:00` : `${datePart}T00:00:00+09:00`;
  }
  // Prefer: outlook.timezone="UTC" 指定時はオフセットなし UTC 文字列（例: 2026-12-05T01:00:00.0000000）が返る
  const raw = dt.dateTime.trim();
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(`${raw}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function exchangeMicrosoftAuthCode(
  tenantId: string | undefined,
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  scope: string,
  codeVerifier?: string | null
): Promise<{ refreshToken: string | null; accessToken: string }> {
  const tenant = sanitizeTenantId(tenantId);
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    scope,
  });
  if (codeVerifier) {
    params.set("code_verifier", codeVerifier);
  }
  const res = await fetchSafeExternal(
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
    { allowedHosts: ["login.microsoftonline.com"] },
    10_000
  );
  if (!res.ok) {
    throw new Error(`Microsoft OAuth コード交換に失敗しました (${res.status})`);
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
  };
}

async function refreshMicrosoftAccessToken(
  env: Env,
  provider: "outlook_calendar" | "onedrive",
  tenantId: string | undefined,
  clientId: string,
  clientSecret: string,
  refreshToken: string,
  scope: string
): Promise<string> {
  const tenant = sanitizeTenantId(tenantId);
  const res = await fetchSafeExternal(
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
        scope,
      }),
    },
    { allowedHosts: ["login.microsoftonline.com"] },
    10_000
  );
  if (!res.ok) {
    throw new Error(`Microsoft OAuth トークン更新に失敗しました (${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string; refresh_token?: string };
  if (!data.access_token) throw new Error("Microsoft access_token が取得できませんでした");

  // F2/M-2: Microsoft OAuth のトークンローテーションは有効化・排他を触らず楽観ロックで安全保存
  if (data.refresh_token && data.refresh_token !== refreshToken) {
    await rotateIntegrationRefreshToken(env, provider, refreshToken, data.refresh_token).catch(
      () => undefined
    );
  }
  return data.access_token;
}

/**
 * Outlook カレンダー（Microsoft Graph OAuth2 または 公開/非公開 ICS URL）を D1 に同期する。
 */
export async function syncOutlookCalendar(env: Env): Promise<{ synced: number; mode: string }> {
  const { enabled, config } = await getIntegration(env, "outlook_calendar");
  if (!enabled) return { synced: 0, mode: "disabled" };

  const db = getDb(env.DB);
  const now = new Date();
  const nowIso = now.toISOString();
  const minTime = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const maxTime = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000).toISOString();

  // 方式1: Microsoft Graph Calendar API (OAuth2)
  if (config.clientId && config.clientSecret && config.refreshToken) {
    const accessToken = await refreshMicrosoftAccessToken(
      env,
      "outlook_calendar",
      config.tenantId,
      config.clientId,
      config.clientSecret,
      config.refreshToken,
      "offline_access Calendars.ReadWrite"
    );

    const calId = (config.calendarId ?? "").trim();
    const baseEndpoint = calId
      ? `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calId)}/calendarView`
      : "https://graph.microsoft.com/v1.0/me/calendarView";

    const url = new URL(baseEndpoint);
    url.searchParams.set("startDateTime", minTime);
    url.searchParams.set("endDateTime", maxTime);
    url.searchParams.set("$top", "50");
    url.searchParams.set("$orderby", "start/dateTime");
    url.searchParams.set(
      "$select",
      "id,subject,bodyPreview,start,end,isAllDay,isCancelled,isOrganizer,responseStatus"
    );

    const res = await fetchSafeExternal(
      url.toString(),
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Prefer: 'outlook.timezone="UTC"',
        },
      },
      { allowedHosts: ["graph.microsoft.com"] },
      10_000
    );
    if (!res.ok) throw new Error(`Microsoft Graph Calendar API エラー (${res.status})`);

    const body = (await res.json()) as {
      value?: Array<{
        id: string;
        subject?: string;
        bodyPreview?: string;
        isAllDay?: boolean;
        isCancelled?: boolean;
        isOrganizer?: boolean;
        responseStatus?: { response?: string };
        start?: { dateTime?: string; timeZone?: string };
        end?: { dateTime?: string; timeZone?: string };
      }>;
    };

    let synced = 0;
    for (const item of body.value ?? []) {
      if (item.isCancelled) continue;
      // L-3: 外部からの未承諾・辞退済み会議招待（スパム対策）はキオスクへ取り込まない
      const resp = item.responseStatus?.response?.toLowerCase();
      if (
        item.isOrganizer === false &&
        (resp === "declined" || resp === "notresponded" || resp === "none")
      ) {
        continue;
      }
      const allDay = Boolean(item.isAllDay);
      const startAt = normalizeOutlookEventDate(item.start, allDay, false);
      if (!startAt) continue;
      const endAt = normalizeOutlookEventDate(item.end, allDay, true);

      const existing = await db
        .select()
        .from(calendarEvents)
        .where(and(eq(calendarEvents.externalProvider, "outlook"), eq(calendarEvents.externalId, item.id)))
        .get();

      if (existing) {
        await db
          .update(calendarEvents)
          .set({
            title: item.subject || "（タイトルなし）",
            description: item.bodyPreview || null,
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
          externalProvider: "outlook",
          externalId: item.id,
          title: item.subject || "（タイトルなし）",
          description: item.bodyPreview || null,
          startAt,
          endAt,
          allDay: allDay ? 1 : 0,
          color: "#0284c7",
          createdBy: "Outlookカレンダー",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      synced++;
    }
    return { synced, mode: "oauth2" };
  }

  // 方式2: Outlook 公開/非公開 ICS (.ics) URL 読み取り
  if (config.icalUrl) {
    const res = await fetchSafeExternal(config.icalUrl, {}, {}, 10_000);
    if (!res.ok) throw new Error(`Outlook ICS URL の取得に失敗しました (${res.status})`);
    const rawBuf = await readResponseBytesWithLimit(res, MAX_ICAL_BYTES);
    const text = new TextDecoder().decode(rawBuf);
    const parsedEvents = parseIcal(text).filter((e) => e.startAt >= minTime && e.startAt <= maxTime);

    let synced = 0;
    for (const ev of parsedEvents.slice(0, 60)) {
      const existing = await db
        .select()
        .from(calendarEvents)
        .where(and(eq(calendarEvents.externalProvider, "outlook_ical"), eq(calendarEvents.externalId, ev.uid)))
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
          externalProvider: "outlook_ical",
          externalId: ev.uid,
          title: ev.title,
          description: ev.description,
          startAt: ev.startAt,
          endAt: ev.endAt,
          allDay: ev.allDay ? 1 : 0,
          color: "#0284c7",
          createdBy: "Outlook (iCal)",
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
 * HomeTab で作成した予定を Outlook カレンダーへ双方向書き出しする（OAuth2 設定時）。
 */
export async function pushEventToOutlookCalendar(
  env: Env,
  input: { title: string; description?: string | null; startAt: string; endAt?: string | null; allDay: boolean }
): Promise<string | null> {
  try {
    const { enabled, config } = await getIntegration(env, "outlook_calendar");
    if (!enabled || !config.clientId || !config.clientSecret || !config.refreshToken) {
      return null;
    }

    const accessToken = await refreshMicrosoftAccessToken(
      env,
      "outlook_calendar",
      config.tenantId,
      config.clientId,
      config.clientSecret,
      config.refreshToken,
      "offline_access Calendars.ReadWrite"
    );

    const db = getDb(env.DB);
    const household = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
    const tz = household?.timezone ?? env.TIMEZONE ?? "Asia/Tokyo";

    const calId = (config.calendarId ?? "").trim();
    const endpoint = calId
      ? `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calId)}/events`
      : "https://graph.microsoft.com/v1.0/me/events";

    let body: Record<string, unknown>;
    if (input.allDay) {
      const startDate = getLocalDateString(new Date(input.startAt), tz);
      const nextDate = addOneDayToDateString(startDate);
      body = {
        subject: input.title,
        isAllDay: true,
        start: { dateTime: `${startDate}T00:00:00`, timeZone: tz },
        end: { dateTime: `${nextDate}T00:00:00`, timeZone: tz },
      };
    } else {
      const endIso =
        input.endAt || new Date(new Date(input.startAt).getTime() + 60 * 60 * 1000).toISOString();
      body = {
        subject: input.title,
        isAllDay: false,
        start: { dateTime: input.startAt, timeZone: "UTC" },
        end: { dateTime: endIso, timeZone: "UTC" },
      };
    }

    if (input.description) {
      body.body = { contentType: "text", content: input.description };
    }

    const res = await fetchSafeExternal(
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      { allowedHosts: ["graph.microsoft.com"] },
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
 * OneDrive 指定フォルダの画像を R2 へキャッシュ同期する。
 * HEIC 等のブラウザ非対応フォーマットや大容量原本は OneDrive 自動生成の大型 JPEG サムネイルへフォールバック。
 */
export async function syncOneDrivePhotos(env: Env): Promise<{ synced: number }> {
  const { enabled, config } = await getIntegration(env, "onedrive");
  if (!enabled || !config.clientId || !config.clientSecret || !config.refreshToken) {
    return { synced: 0 };
  }

  const accessToken = await refreshMicrosoftAccessToken(
    env,
    "onedrive",
    config.tenantId,
    config.clientId,
    config.clientSecret,
    config.refreshToken,
    "offline_access Files.Read"
  );

  const encodedPath = normalizeOneDriveFolderPath(config.folderPath);
  const baseUrl = encodedPath
    ? `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}:/children`
    : "https://graph.microsoft.com/v1.0/me/drive/root/children";

  const listUrl = new URL(baseUrl);
  listUrl.searchParams.set("$top", "30");
  listUrl.searchParams.set(
    "$select",
    "id,name,file,image,createdDateTime,@microsoft.graph.downloadUrl"
  );
  listUrl.searchParams.set("$expand", "thumbnails($select=large)");

  const listRes = await fetchSafeExternal(
    listUrl.toString(),
    { headers: { Authorization: `Bearer ${accessToken}` } },
    { allowedHosts: ["graph.microsoft.com"] },
    10_000
  );
  if (!listRes.ok) {
    throw new Error(`OneDrive Graph API エラー (${listRes.status})`);
  }

  const data = (await listRes.json()) as {
    value?: Array<{
      id: string;
      name: string;
      file?: { mimeType?: string };
      image?: Record<string, unknown>;
      createdDateTime?: string;
      "@microsoft.graph.downloadUrl"?: string;
      thumbnails?: Array<{ large?: { url?: string } }>;
    }>;
  };

  const db = getDb(env.DB);
  let synced = 0;

  for (const item of data.value ?? []) {
    const mime = item.file?.mimeType?.toLowerCase() ?? "";
    const isImage = mime.startsWith("image/") || Boolean(item.image);
    if (!isImage) continue;

    const existing = await db
      .select()
      .from(photos)
      .where(and(eq(photos.source, "onedrive"), eq(photos.externalId, item.id)))
      .get();
    if (existing) continue;

    const thumbUrl = item.thumbnails?.[0]?.large?.url;
    const rawDownloadUrl = item["@microsoft.graph.downloadUrl"];
    const isHeic = mime.includes("heic") || mime.includes("heif") || /\.(heic|heif)$/i.test(item.name);

    // HEIC 等は OneDrive 自動変換済みの large JPEG サムネイルを優先、通常画像は原本→サムネイルの順で試行
    const candidateUrls = isHeic
      ? [thumbUrl, rawDownloadUrl].filter((u): u is string => Boolean(u))
      : [rawDownloadUrl, thumbUrl].filter((u): u is string => Boolean(u));

    let savedBuf: ArrayBuffer | null = null;
    let detected: ReturnType<typeof detectSafeImageFormat> = null;

    for (const dlUrl of candidateUrls) {
      if (!isAllowedOneDriveDownloadUrl(dlUrl)) continue;
      try {
        const dlRes = await fetchSafeExternal(
          dlUrl,
          {},
          { allowedHostSuffixes: ONEDRIVE_DOWNLOAD_HOST_SUFFIXES },
          15_000
        );
        if (!dlRes.ok) continue;
        const buf = await readResponseBytesWithLimit(dlRes, MAX_ONEDRIVE_IMAGE_BYTES);
        const fmt = detectSafeImageFormat(buf);
        if (fmt) {
          savedBuf = buf;
          detected = fmt;
          break;
        }
      } catch {
        // try fallback URL
      }
    }

    if (!savedBuf || !detected) continue;

    const photoId = generateId("pho");
    const r2Key = `photos/${photoId}.${detected.ext}`;
    await env.MEDIA_BUCKET.put(r2Key, savedBuf, { httpMetadata: { contentType: detected.mime } });

    const caption = item.name.replace(/\.[^.]+$/, "").slice(0, 120);
    await db.insert(photos).values({
      id: photoId,
      source: "onedrive",
      externalId: item.id,
      r2Key,
      mimeType: detected.mime,
      caption,
      uploadedBy: "OneDrive",
      enabled: 1,
      createdAt: item.createdDateTime || new Date().toISOString(),
    });
    synced++;
  }

  return { synced };
}
