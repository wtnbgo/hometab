import { describe, expect, it } from "vitest";
import { DEFAULT_KIOSK_SETTINGS, SetupSchema, UpdateHouseholdSchema } from "@shared/schemas";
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

  it("英語モードの天気ラベルとアドバイスを生成する", () => {
    expect(describeWeatherCode(0, "en").label).toBe("Clear sky");
    expect(describeWeatherCode(61, "en").label).toBe("Rain");
    const enRain = buildWeatherAdvice(20, 14, 70, 61, "en");
    expect(enRain.toLowerCase()).toContain("umbrella");
    const enHot = buildWeatherAdvice(33, 25, 10, 0, "en");
    expect(enHot.toLowerCase()).toContain("hydrated");
  });
});

describe("i18n language schemas", () => {
  it("初期セットアップは未指定時に日本語 (ja) をデフォルトにする", () => {
    const parsed = SetupSchema.parse({
      householdName: "実家のHomeTab",
      locationName: "東京都",
      lat: 35.6895,
      lon: 139.6917,
      adminName: "太郎",
      adminEmail: "taro@example.com",
      adminPassword: "password123",
    });
    expect(parsed.language).toBe("ja");
  });

  it("初期セットアップおよび設定更新で英語 (en) を指定でき、不正値は拒否する", () => {
    const enSetup = SetupSchema.parse({
      householdName: "Family HomeTab",
      language: "en",
      locationName: "Tokyo",
      lat: 35.6895,
      lon: 139.6917,
      adminName: "Alex",
      adminEmail: "alex@example.com",
      adminPassword: "password123",
    });
    expect(enSetup.language).toBe("en");

    expect(UpdateHouseholdSchema.safeParse({ language: "en" }).success).toBe(true);
    expect(UpdateHouseholdSchema.safeParse({ language: "ja" }).success).toBe(true);
    expect(UpdateHouseholdSchema.safeParse({ language: "fr" }).success).toBe(false);
  });
});
