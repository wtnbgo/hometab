import { describe, expect, it } from "vitest";
import {
  generatePairingCode,
  generatePkcePair,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from "@worker/lib/crypto";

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

  it("OAuth 2.0 PKCE (S256) の verifier / challenge ペアを RFC 7636 準拠で生成する", async () => {
    const { codeVerifier, codeChallenge } = await generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(codeVerifier.length).toBeLessThanOrEqual(128);
    expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(codeChallenge).not.toBe(codeVerifier);
  });
});
