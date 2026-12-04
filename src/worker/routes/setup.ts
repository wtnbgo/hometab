import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { SetupSchema } from "@shared/schemas";
import type { AppBindings } from "../env";
import { getDb, householdSettings } from "../db";
import {
  generateId,
  generateToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualStr,
} from "../lib/crypto";
import { setSessionCookie } from "../lib/auth";
import { checkRateLimit } from "../lib/realtime";
import { isLocalRequestUrl } from "../lib/security";

export const setupRoutes = new Hono<AppBindings>();

setupRoutes.get("/status", async (c) => {
  const db = getDb(c.env.DB);
  const household = await db
    .select()
    .from(householdSettings)
    .where(eq(householdSettings.id, "default"))
    .get();
  const isLocal = isLocalRequestUrl(c.req.url);
  const hasSetupToken = Boolean(c.env.SETUP_TOKEN?.trim());
  const isAuthenticated = Boolean(c.get("principal"));
  return c.json({
    initialized: Boolean(household),
    // 未認証アクセスでは家庭名（実名等を含み得る）を露出しない
    householdName: isAuthenticated ? (household?.householdName ?? null) : null,
    language: household?.language === "en" ? "en" : "ja",
    requiresSetupToken: !isLocal || hasSetupToken,
    setupBlocked: !household && !isLocal && !hasSetupToken,
  });
});

setupRoutes.post("/", async (c) => {
  const clientIp = c.req.header("cf-connecting-ip") ?? "unknown";
  const rl = await checkRateLimit(c.env, `setup:${clientIp}`, 10, 600);
  if (!rl.allowed) {
    return c.json({ error: "TooManyRequests", message: "しばらく時間をおいて再度お試しください" }, 429);
  }

  // H-1: 本番（localhost 以外）で SETUP_TOKEN 未設定なら fail-closed で拒否
  const isLocal = isLocalRequestUrl(c.req.url);
  const requiredToken = c.env.SETUP_TOKEN?.trim();
  if (!isLocal && !requiredToken) {
    return c.json(
      {
        error: "SetupDisabled",
        message: "本番環境では wrangler secret put SETUP_TOKEN を設定してからセットアップしてください",
      },
      503
    );
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(householdSettings)
    .where(eq(householdSettings.id, "default"))
    .get();

  if (existing) {
    return c.json({ error: "AlreadyInitialized", message: "初期セットアップは完了しています" }, 409);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = SetupSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  // H-1 / H-4: SETUP_TOKEN が設定されている場合は必須検証
  if (requiredToken) {
    const provided = parsed.data.setupToken?.trim() ?? "";
    if (!provided || !timingSafeEqualStr(requiredToken, provided)) {
      return c.json(
        { error: "InvalidSetupToken", message: "初期セットアップトークンが正しくありません" },
        403
      );
    }
  }

  const now = new Date().toISOString();
  const data = parsed.data;
  const userId = generateId("usr");
  const sessionId = generateId("ses");
  const passwordHash = await hashPassword(data.adminPassword);
  const rawSessionToken = generateToken(32);
  const tokenHash = await sha256Hex(rawSessionToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const emailLower = data.adminEmail.toLowerCase();

  // H-4: D1 batch による原子的初期化（並行リクエスト時は PRIMARY KEY 制約で片方が失敗）
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO household_settings (id, household_name, location_name, lat, lon, timezone, language, created_at, updated_at)
         VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        data.householdName,
        data.locationName,
        data.lat,
        data.lon,
        c.env.TIMEZONE ?? "Asia/Tokyo",
        data.language,
        now,
        now
      ),
      c.env.DB.prepare(
        `INSERT INTO users (id, email, name, role, password_hash, can_call, can_auto_answer, created_at)
         VALUES (?, ?, ?, 'admin', ?, 1, 0, ?)`
      ).bind(userId, emailLower, data.adminName, passwordHash, now),
      c.env.DB.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(sessionId, userId, tokenHash, expiresAt, now),
    ]);
  } catch {
    return c.json({ error: "AlreadyInitialized", message: "初期セットアップは既に完了しています" }, 409);
  }

  setSessionCookie(c, rawSessionToken);

  return c.json(
    {
      ok: true,
      user: {
        id: userId,
        email: emailLower,
        name: data.adminName,
        role: "admin",
      },
    },
    201
  );
});
