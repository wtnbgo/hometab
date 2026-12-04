import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { LoginSchema, RegisterInviteSchema, UpdateProfileSchema } from "@shared/schemas";
import type { AppBindings } from "../env";
import { getDb, sessions, users } from "../db";
import {
  generateId,
  generateToken,
  hashPassword,
  sha256Hex,
  verifyPasswordConstantTime,
} from "../lib/crypto";
import {
  clearSessionCookie,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from "../lib/auth";
import { checkRateLimit, disconnectSockets, issueWsTicket } from "../lib/realtime";

export const authRoutes = new Hono<AppBindings>();

authRoutes.get("/me", async (c) => {
  const principal = c.get("principal");
  if (!principal) {
    return c.json({ authenticated: false, principal: null });
  }
  return c.json({ authenticated: true, principal });
});

// ログイン中ユーザー自身の表示名を変更
authRoutes.patch("/me", requireAuth({ allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", message: "お名前は1〜60文字で入力してください" }, 400);
  }

  const db = getDb(c.env.DB);
  await db
    .update(users)
    .set({ name: parsed.data.name })
    .where(eq(users.id, principal.user.id))
    .run();

  return c.json({ ok: true, name: parsed.data.name });
});

// M-2: WebSocket 接続用の短命ワンタイムチケット発行（30秒有効・1回限り消費）
authRoutes.post("/ws-ticket", requireAuth({ allowUser: true, allowDevice: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind === "device") {
    const res = await issueWsTicket(c.env, {
      kind: "device",
      id: principal.device.id,
      name: principal.device.name,
    });
    return c.json(res);
  }
  if (principal.kind === "user") {
    const res = await issueWsTicket(c.env, {
      kind: "user",
      id: principal.user.id,
      name: principal.user.name,
      sessionId: principal.user.sessionId,
    });
    return c.json(res);
  }
  return c.json({ error: "Forbidden" }, 403);
});

authRoutes.post("/login", async (c) => {
  const clientIp = c.req.header("cf-connecting-ip") ?? "unknown";
  const ipLimit = await checkRateLimit(c.env, `login:ip:${clientIp}`, 15, 600);
  if (!ipLimit.allowed) {
    return c.json(
      { error: "TooManyRequests", message: "ログイン試行が多すぎます。しばらくお待ちください。" },
      429
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  const acctLimit = await checkRateLimit(c.env, `login:acct:${email}`, 10, 600);
  if (!acctLimit.allowed) {
    return c.json(
      { error: "TooManyRequests", message: "ログイン試行が多すぎます。しばらくお待ちください。" },
      429
    );
  }

  const db = getDb(c.env.DB);
  const user = await db.select().from(users).where(eq(users.email, email)).get();

  // M-8: ユーザー不在でもダミー PBKDF2 を実行してタイミング差によるアカウント存在推定を緩和
  const valid = await verifyPasswordConstantTime(parsed.data.password, user?.passwordHash ?? null);
  if (!user || !valid) {
    return c.json(
      { error: "InvalidCredentials", message: "メールアドレスまたはパスワードが正しくありません" },
      401
    );
  }

  const now = new Date().toISOString();
  const rawToken = generateToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  await db.insert(sessions).values({
    id: generateId("ses"),
    userId: user.id,
    tokenHash,
    expiresAt,
    createdAt: now,
  });

  setSessionCookie(c, rawToken);

  return c.json({
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      canCall: Boolean(user.canCall),
      canAutoAnswer: Boolean(user.canAutoAnswer),
    },
  });
});

authRoutes.post("/logout", async (c) => {
  const principal = c.get("principal");
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const db = getDb(c.env.DB);
    const tokenHash = await sha256Hex(rawToken);
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
  }
  // H-7: 該当セッションに紐づく既存 WebSocket を即時切断
  if (principal?.kind === "user") {
    c.executionCtx.waitUntil(
      disconnectSockets(c.env, {
        kind: "user",
        id: principal.user.id,
        sessionId: principal.user.sessionId,
      })
    );
  }
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post("/register-invite", async (c) => {
  const clientIp = c.req.header("cf-connecting-ip") ?? "unknown";
  const rl = await checkRateLimit(c.env, `invite:${clientIp}`, 10, 600);
  if (!rl.allowed) {
    return c.json({ error: "TooManyRequests", message: "試行回数が上限に達しました" }, 429);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = RegisterInviteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const now = new Date().toISOString();
  const email = parsed.data.email.toLowerCase();
  const tokenHash = await sha256Hex(parsed.data.token);

  const existing = await db.select().from(users).where(eq(users.email, email)).get();
  if (existing) {
    return c.json({ error: "EmailExists", message: "このメールアドレスは既に登録されています" }, 409);
  }

  // M-3: 原子的消費（ハッシュ一致、未使用、未期限切れ、かつ指定メール一致を1クエリで更新）
  const consumed = await c.env.DB.prepare(
    `UPDATE invites
       SET used_at = ?
     WHERE token = ?
       AND used_at IS NULL
       AND expires_at > ?
       AND (email IS NULL OR lower(email) = ?)
     RETURNING id, role`
  )
    .bind(now, tokenHash, now, email)
    .first<{ id: string; role: string }>();

  if (!consumed) {
    return c.json(
      { error: "InvalidInvite", message: "招待リンクが無効、期限切れ、またはメールアドレスが一致しません" },
      400
    );
  }

  const userId = generateId("usr");
  const sessionId = generateId("ses");
  const passwordHash = await hashPassword(parsed.data.password);
  const rawToken = generateToken(32);
  const sessionTokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO users (id, email, name, role, password_hash, can_call, can_auto_answer, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, ?)`
    ).bind(userId, email, parsed.data.name, consumed.role === "admin" ? "admin" : "family", passwordHash, now),
    c.env.DB.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(sessionId, userId, sessionTokenHash, expiresAt, now),
  ]);

  setSessionCookie(c, rawToken);
  return c.json({ ok: true, userId }, 201);
});
