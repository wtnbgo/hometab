import { describe, expect, it } from "vitest";
import { parseIcal } from "@worker/lib/integrations/ical";
import { decryptJson, encryptJson } from "@worker/lib/secret-box";
import { verifyLineSignature, verifySlackSignature } from "@worker/lib/integrations/chat";
import { buildOpenApiSpec } from "@worker/openapi";

describe("iCalendar parser", () => {
  it("終日予定・時刻付き予定・折り返し行・エスケープ文字を正しく解析する", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:evt-1@example.com",
      "DTSTART;VALUE=DATE:20261210",
      "DTEND;VALUE=DATE:20261211",
      "SUMMARY:燃えるゴミの日",
      "DESCRIPTION:朝8時までに出す\\n袋は2重にする",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:evt-2@example.com",
      "DTSTART:20261212T013000Z",
      "DTEND:20261212T023000Z",
      "SUMMARY:内科の定期検診\\, お薬手帳",
      " を持参",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const events = parseIcal(ics);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      uid: "evt-1@example.com",
      title: "燃えるゴミの日",
      allDay: true,
      startAt: "2026-12-10T00:00:00+09:00",
    });
    expect(events[0].description).toContain("\n");
    expect(events[1]).toMatchObject({
      uid: "evt-2@example.com",
      title: "内科の定期検診, お薬手帳を持参",
      allDay: false,
      startAt: "2026-12-12T01:30:00Z",
    });
  });
});

describe("secret-box AES-256-GCM", () => {
  it("JSON設定を暗号化・復号でき、別シークレットでは復号できない", async () => {
    const secret = "test-app-secret-key-32-chars-minimum";
    const original = { webhookUrl: "https://discord.com/api/webhooks/123/abc", enabled: true };
    const encrypted = await encryptJson(original, secret);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("discord.com");

    const decrypted = await decryptJson<typeof original>(encrypted, secret);
    expect(decrypted).toEqual(original);

    const wrong = await decryptJson<typeof original>(encrypted, "another-secret");
    expect(wrong).toBeNull();
  });
});

describe("Webhook signature verification", () => {
  it("LINE HMAC-SHA256 署名を検証できる", async () => {
    const body = '{"events":[]}';
    const secret = "line-channel-secret";
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));

    expect(await verifyLineSignature(body, sig, secret)).toBe(true);
    expect(await verifyLineSignature(body, "invalid-sig", secret)).toBe(false);
  });

  it("Slack 署名の正当性とリプレイ防止を検証できる", async () => {
    const body = '{"type":"event_callback"}';
    const secret = "slack-signing-secret";
    const ts = String(Math.floor(Date.now() / 1000));
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v0:${ts}:${body}`));
    const hex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, "0")).join("");
    const sig = `v0=${hex}`;

    expect(await verifySlackSignature(body, ts, sig, secret)).toBe(true);
    // 古いタイムスタンプ（リプレイ攻撃）は拒否
    expect(await verifySlackSignature(body, "1000000000", sig, secret)).toBe(false);
  });
});

describe("OpenAPI spec", () => {
  it("主要エンドポイントと認証スキームを含む OpenAPI 3.1 仕様を生成する", () => {
    const spec = buildOpenApiSpec("https://example.workers.dev");
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/messages"]).toBeDefined();
    expect(spec.paths["/api/v1/calendar/events"]).toBeDefined();
    expect(spec.paths["/api/v1/calls"]).toBeDefined();
    expect(spec.paths["/api/v1/webhooks/line"]).toBeDefined();
  });
});
