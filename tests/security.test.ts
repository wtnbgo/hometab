import { describe, expect, it } from "vitest";
import {
  DEFAULT_KIOSK_SETTINGS,
  LoginSchema,
  UpdateHouseholdSchema,
  UpdateProfileSchema,
} from "@shared/schemas";
import { getLocalStartOfDayUtcIso } from "@shared/kiosk";
import { timingSafeEqualStr, verifyPasswordConstantTime, hashPassword } from "@worker/lib/crypto";
import { assertValidAppSecret, encryptJson } from "@worker/lib/secret-box";
import {
  buildSignedMediaUrl,
  detectSafeAudioFormat,
  detectSafeImageFormat,
  isTrustedOrigin,
  readResponseBytesWithLimit,
  validateExternalUrl,
  verifySignedMediaQuery,
} from "@worker/lib/security";
import { renderApiDocsHtml } from "@worker/openapi";

describe("H-2: ファイルアップロード実バイト検証（HTML / SVG XSS 拒否）", () => {
  it("SVG と HTML を画像・音声として拒否する", () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const html = new TextEncoder().encode("<!doctype html><html><script>alert(1)</script></html>");

    expect(detectSafeImageFormat(svg)).toBeNull();
    expect(detectSafeImageFormat(html)).toBeNull();
    expect(detectSafeAudioFormat(html)).toBeNull();
  });

  it("正規の JPEG / PNG / WebM / WAV のマジックバイトを受理する", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

    expect(detectSafeImageFormat(jpeg.buffer)?.mime).toBe("image/jpeg");
    expect(detectSafeImageFormat(png.buffer)?.mime).toBe("image/png");
    expect(detectSafeAudioFormat(webm.buffer)?.mime).toBe("audio/webm");
    expect(detectSafeAudioFormat(wav.buffer)?.mime).toBe("audio/wav");
  });
});

describe("H-9: APP_SECRET 強度検証（既知の固定鍵を拒否）", () => {
  it("空文字・短い鍵・公開済みサンプル鍵を拒否する", async () => {
    expect(() => assertValidAppSecret("")).toThrow();
    expect(() => assertValidAppSecret("short-key")).toThrow();
    expect(() => assertValidAppSecret("dev-local-secret-please-change-in-production-32chars")).toThrow();
    expect(() => assertValidAppSecret("REPLACE_WITH_AT_LEAST_32_CHARS_RANDOM_HEX_SECRET")).toThrow();
    expect(() => assertValidAppSecret("REPLACE_WITH_ANYTHING_LONG_ENOUGH_32_CHARS")).toThrow();
    await expect(encryptJson({ a: 1 }, "")).rejects.toThrow();
  });
});

describe("M-2: メディア短命署名付き URL 検証", () => {
  const secret = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";

  it("対象ファイルと有効期限が一致するときのみ検証に成功する", async () => {
    const signedUrl = await buildSignedMediaUrl("photos/pho_123.jpg", secret, 600);
    const parsed = new URL(`https://example.workers.dev${signedUrl}`);
    const exp = parsed.searchParams.get("exp") ?? undefined;
    const sig = parsed.searchParams.get("sig") ?? undefined;

    expect(await verifySignedMediaQuery("photos/pho_123.jpg", exp, sig, secret)).toBe(true);
    // 別ファイルへの流用を拒否
    expect(await verifySignedMediaQuery("photos/pho_999.jpg", exp, sig, secret)).toBe(false);
    // 改ざん署名を拒否
    expect(await verifySignedMediaQuery("photos/pho_123.jpg", exp, "deadbeef", secret)).toBe(false);
    // 期限切れを拒否
    expect(await verifySignedMediaQuery("photos/pho_123.jpg", "1000000000", sig, secret)).toBe(false);
  });
});

describe("M-4: 外部 URL 検証（SSRF 対策）", () => {
  it("HTTP・プライベート IP・メタデータ IP・資格情報入り URL を拒否する", () => {
    expect(() => validateExternalUrl("http://example.com/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://127.0.0.1/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://192.168.1.10/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => validateExternalUrl("https://[::ffff:127.0.0.1]/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://[::ffff:7f00:1]/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://198.18.0.1/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://224.0.0.1/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://user:pass@example.com/cal.ics")).toThrow();
    expect(() => validateExternalUrl("https://evil.example/webhook", { allowedHosts: ["hooks.slack.com"] })).toThrow();
  });

  it("正規の HTTPS URL を許可する", () => {
    expect(validateExternalUrl("https://hooks.slack.com/services/T0/B0/XX", { allowedHosts: ["hooks.slack.com"] }).hostname).toBe("hooks.slack.com");
  });
});

describe("H-5: Origin 厳格検証（CORS / CSRF / WebSocket）", () => {
  it("同一オリジンと明示許可オリジンのみ許可し、攻撃者オリジンを拒否する", () => {
    expect(isTrustedOrigin("https://app.example.com", "https://app.example.com/api/v1/messages")).toBe(true);
    expect(isTrustedOrigin("https://evil.example.com", "https://app.example.com/api/v1/messages")).toBe(false);
    expect(
      isTrustedOrigin(
        "https://family.example.com",
        "https://app.example.com/api/v1/messages",
        "https://family.example.com"
      )
    ).toBe(true);
  });
});

describe("L-1 / M-8 / M-9 / M-11: 定時間比較・パスワード長上限・Docs無CDN・自動応答既定OFF", () => {
  it("定時間比較が正しく動作する", () => {
    expect(timingSafeEqualStr("secret-token-123", "secret-token-123")).toBe(true);
    expect(timingSafeEqualStr("secret-token-123", "secret-token-124")).toBe(false);
    expect(timingSafeEqualStr("short", "much-longer-string")).toBe(false);
  });

  it("ログイン入力のパスワード長上限 (128文字) とダミー KDF 検証が動作する", async () => {
    expect(LoginSchema.safeParse({ email: "a@example.com", password: "x".repeat(129) }).success).toBe(false);
    expect(await verifyPasswordConstantTime("any-pass", null)).toBe(false);
    const h = await hashPassword("correct-pass");
    expect(await verifyPasswordConstantTime("correct-pass", h)).toBe(true);
  });

  it("/api/docs HTML は外部 CDN スクリプトを含まない", () => {
    const html = renderApiDocsHtml("https://hometab.example.workers.dev");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("cdn.jsdelivr.net");
  });

  it("自動応答は既定 OFF で、夜間自動応答禁止は既定 ON である", () => {
    expect(DEFAULT_KIOSK_SETTINGS.allowAutoAnswer).toBe(false);
    expect(DEFAULT_KIOSK_SETTINGS.autoAnswerQuietDuringNight).toBe(true);
  });

  it("タイムゾーン検証が不正値を拒否し、JST 当日 8:30 の予定が落ちない UTC 当日開始時刻を算出する", () => {
    expect(UpdateHouseholdSchema.safeParse({ timezone: "JST" }).success).toBe(false);
    expect(UpdateHouseholdSchema.safeParse({ timezone: "Asia/Tokyo" }).success).toBe(true);

    // 2026-12-04 10:00 JST (= 2026-12-04T01:00:00Z) の当日 00:00 JST は 2026-12-03T15:00:00.000Z
    const startUtc = getLocalStartOfDayUtcIso(new Date("2026-12-04T01:00:00.000Z"), "Asia/Tokyo");
    expect(startUtc).toBe("2026-12-03T15:00:00.000Z");
    // JST 08:30 の通院 (= 2026-12-03T23:30:00.000Z) が当日以降として正しく含まれる
    expect("2026-12-03T23:30:00.000Z" >= startUtc).toBe(true);
  });

  it("表示名変更で制御文字を拒否する", () => {
    expect(UpdateProfileSchema.safeParse({ name: "太郎" }).success).toBe(true);
    expect(UpdateProfileSchema.safeParse({ name: "太郎\n@everyone" }).success).toBe(false);
    expect(UpdateProfileSchema.safeParse({ name: "bad\u0000name" }).success).toBe(false);
  });

  it("readResponseBytesWithLimit は本文ストリームの遅延をタイムアウトで中断する", async () => {
    const stalledStream = new ReadableStream({
      start() {
        // 意図的にデータを流さず停止
      },
    });
    const res = new Response(stalledStream);
    await expect(readResponseBytesWithLimit(res, 1024, 50)).rejects.toThrow("タイムアウト");
  });
});
