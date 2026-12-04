import { describe, expect, it } from "vitest";
import { DEFAULT_KIOSK_SETTINGS } from "@shared/schemas";
import { isMorningCheckinWindow, isNightTime, shouldAutoAnnounce } from "@shared/kiosk";
import { buildWeatherAdvice, describeWeatherCode } from "@shared/weather";

describe("kiosk rules", () => {
  it("夜間おやすみ時間帯（日をまたぐ 22時〜6時）を正しく判定する", () => {
    expect(isNightTime(22, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isNightTime(23, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isNightTime(0, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isNightTime(5, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isNightTime(6, DEFAULT_KIOSK_SETTINGS)).toBe(false);
    expect(isNightTime(14, DEFAULT_KIOSK_SETTINGS)).toBe(false);
  });

  it("夜間減光 OFF の場合は常に false を返す", () => {
    expect(isNightTime(23, { ...DEFAULT_KIOSK_SETTINGS, nightModeEnabled: false })).toBe(false);
  });

  it("朝のおはようボタン表示時間帯を正しく判定する", () => {
    expect(isMorningCheckinWindow(4, DEFAULT_KIOSK_SETTINGS)).toBe(false);
    expect(isMorningCheckinWindow(5, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isMorningCheckinWindow(9, DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(isMorningCheckinWindow(12, DEFAULT_KIOSK_SETTINGS)).toBe(false);
  });

  it("新着伝言の自動再生・自動読み上げは夜間静音設定を尊重する", () => {
    expect(shouldAutoAnnounce(10, "audio", DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(shouldAutoAnnounce(10, "text", DEFAULT_KIOSK_SETTINGS)).toBe(true);
    expect(shouldAutoAnnounce(23, "audio", DEFAULT_KIOSK_SETTINGS)).toBe(false);
    expect(shouldAutoAnnounce(2, "text", DEFAULT_KIOSK_SETTINGS)).toBe(false);

    const allowNight = { ...DEFAULT_KIOSK_SETTINGS, quietDuringNight: false };
    expect(shouldAutoAnnounce(23, "audio", allowNight)).toBe(true);

    const muteText = { ...DEFAULT_KIOSK_SETTINGS, autoReadTextMessages: false };
    expect(shouldAutoAnnounce(10, "text", muteText)).toBe(false);
    expect(shouldAutoAnnounce(10, "audio", muteText)).toBe(true);
  });
});

describe("weather helpers", () => {
  it("WMO天気コードを日本語と絵文字に変換する", () => {
    expect(describeWeatherCode(0).label).toBe("快晴");
    expect(describeWeatherCode(61).needsUmbrella).toBe(true);
  });

  it("雨の日に傘アドバイスを生成する", () => {
    const advice = buildWeatherAdvice(20, 14, 70, 61);
    expect(advice).toContain("傘");
  });
});
