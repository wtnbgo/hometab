import type { KioskSettings } from "./schemas";

/**
 * 指定時刻が「夜間おやすみ時間帯」かどうかを判定する。
 */
export function isNightTime(
  hour: number,
  settings: Pick<KioskSettings, "nightModeEnabled" | "nightStartHour" | "nightEndHour">
): boolean {
  if (!settings.nightModeEnabled) return false;
  const { nightStartHour: start, nightEndHour: end } = settings;
  if (start === end) return false;
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

/**
 * 指定時刻が「朝のおはようボタン表示時間帯」かどうかを判定する。
 */
export function isMorningCheckinWindow(
  hour: number,
  settings: Pick<KioskSettings, "morningCheckinEnabled" | "morningStartHour" | "morningEndHour">
): boolean {
  if (!settings.morningCheckinEnabled) return false;
  const { morningStartHour: start, morningEndHour: end } = settings;
  if (start === end) return false;
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

/**
 * 新着伝言の自動再生・自動読み上げを行ってよいタイミングかを判定する。
 */
export function shouldAutoAnnounce(
  hour: number,
  messageType: "audio" | "text",
  settings: KioskSettings
): boolean {
  if (settings.quietDuringNight && isNightTime(hour, settings)) {
    return false;
  }
  if (messageType === "audio") {
    return settings.autoPlayVoiceMessages;
  }
  return settings.autoReadTextMessages;
}

function safeTimeZone(timeZone?: string): string {
  if (!timeZone) return "Asia/Tokyo";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "Asia/Tokyo";
  }
}

/**
 * 指定タイムゾーンの YYYY-MM-DD を返す。
 */
export function getLocalDateString(date: Date = new Date(), timeZone = "Asia/Tokyo"): string {
  const tz = safeTimeZone(timeZone);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * 指定タイムゾーンの現在時 (0-23) を返す。
 */
export function getLocalHourInZone(date: Date = new Date(), timeZone = "Asia/Tokyo"): number {
  const tz = safeTimeZone(timeZone);
  const str = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    hour12: false,
  }).format(date);
  const h = Number(str);
  return Number.isFinite(h) ? h % 24 : date.getHours();
}

/**
 * 指定タイムゾーンの当日 00:00:00 を UTC ISO 文字列で返す（M-7: JST 当日9時前の予定落ち防止）。
 */
export function getLocalStartOfDayUtcIso(date: Date = new Date(), timeZone = "Asia/Tokyo"): string {
  const tz = safeTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const localAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second")
  );
  const offsetMs = localAsUtc - Math.floor(date.getTime() / 1000) * 1000;
  const localMidnightAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), 0, 0, 0);
  return new Date(localMidnightAsUtc - offsetMs).toISOString();
}
