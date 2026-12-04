import { describe, expect, it } from "vitest";
import { generatePairingCode, hashPassword, sha256Hex, verifyPassword } from "@worker/lib/crypto";

describe("crypto utilities", () => {
  it("PBKDF2 パスワードハッシュと検証が正しく動作する", async () => {
    const hash = await hashPassword("super-secret-pass");
    expect(hash.startsWith("pbkdf2$100000$")).toBe(true);
    expect(await verifyPassword("super-secret-pass", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("SHA-256 が決定的64文字HEXを返す", async () => {
    const digest = await sha256Hex("ht_live_test");
    expect(digest).toHaveLength(64);
    expect(digest).toBe(await sha256Hex("ht_live_test"));
  });

  it("6桁の数字ペアリングコードを生成する", () => {
    for (let i = 0; i < 20; i++) {
      expect(generatePairingCode()).toMatch(/^\d{6}$/);
    }
  });
});
