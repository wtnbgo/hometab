import type { KioskSettings } from "./schemas";

/**
 * 指定時刻が「夜間おやすみ時間帯」かどうかを判定する。
 * 例: start=22, end=6 の場合、22:00〜23:59 および 00:00〜05:59 が true。
 */
export function isNightTime(hour: number, settings: Pick<KioskSettings, "nightModeEnabled" | "nightStartHour" | "nightEndHour">): boolean {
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
  if (start <= end) {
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

/**
 * 指定タイムゾーン（デフォルト Asia/Tokyo）の YYYY-MM-DD を返す。
 */
export function getLocalDateString(date: Date = new Date(), timeZone = "Asia/Tokyo"): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}
