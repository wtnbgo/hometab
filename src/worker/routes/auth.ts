import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import { LoginSchema, RegisterInviteSchema } from "@shared/schemas";
import type { AppBindings } from "../env";
import { getDb, invites, sessions, users } from "../db";
import { generateId, generateToken, hashPassword, sha256Hex, verifyPassword } from "../lib/crypto";
import { clearSessionCookie, SESSION_COOKIE_NAME, setSessionCookie } from "../lib/auth";

export const authRoutes = new Hono<AppBindings>();

authRoutes.get("/me", async (c) => {
  const principal = c.get("principal");
  if (!principal) {
    return c.json({ authenticated: false, principal: null });
  }
  return c.json({ authenticated: true, principal });
});

authRoutes.post("/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const email = parsed.data.email.toLowerCase();
  const user = await db.select().from(users).where(eq(users.email, email)).get();
  if (!user) {
    return c.json({ error: "InvalidCredentials", message: "メールアドレスまたはパスワードが正しくありません" }, 401);
  }

  const valid = await verifyPassword(parsed.data.password, user.passwordHash);
  if (!valid) {
    return c.json({ error: "InvalidCredentials", message: "メールアドレスまたはパスワードが正しくありません" }, 401);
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
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const db = getDb(c.env.DB);
    const tokenHash = await sha256Hex(rawToken);
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
  }
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post("/register-invite", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = RegisterInviteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const now = new Date().toISOString();
  const invite = await db
    .select()
    .from(invites)
    .where(and(eq(invites.token, parsed.data.token), isNull(invites.usedAt), gt(invites.expiresAt, now)))
    .get();

  if (!invite) {
    return c.json({ error: "InvalidInvite", message: "招待リンクが無効または期限切れです" }, 400);
  }

  const email = parsed.data.email.toLowerCase();
  if (invite.email && invite.email.toLowerCase() !== email) {
    return c.json({ error: "EmailMismatch", message: "招待されたメールアドレスと一致しません" }, 400);
  }

  const existing = await db.select().from(users).where(eq(users.email, email)).get();
  if (existing) {
    return c.json({ error: "EmailExists", message: "このメールアドレスは既に登録されています" }, 409);
  }

  const userId = generateId("usr");
  const passwordHash = await hashPassword(parsed.data.password);

  await db.insert(users).values({
    id: userId,
    email,
    name: parsed.data.name,
    role: invite.role === "admin" ? "admin" : "family",
    passwordHash,
    canCall: 1,
    canAutoAnswer: 0,
    createdAt: now,
  });

  await db.update(invites).set({ usedAt: now }).where(eq(invites.id, invite.id)).run();

  const rawToken = generateToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.insert(sessions).values({
    id: generateId("ses"),
    userId,
    tokenHash,
    expiresAt,
    createdAt: now,
  });
  setSessionCookie(c, rawToken);

  return c.json({ ok: true, userId }, 201);
});
