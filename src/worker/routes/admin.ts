import { Hono } from "hono";
import { asc, desc, eq } from "drizzle-orm";
import { CreateApiKeySchema, UpdateHouseholdSchema } from "@shared/schemas";
import type { ApiKeySummary, UserSummary } from "@shared/types";
import type { AppBindings } from "../env";
import { apiKeys, getDb, householdSettings, invites, users } from "../db";
import { generateId, generateToken, sha256Hex } from "../lib/crypto";
import { requireAuth } from "../lib/auth";

export const adminRoutes = new Hono<AppBindings>();

adminRoutes.use("*", requireAuth({ adminOnly: true }));

// 家庭設定の取得・更新
adminRoutes.get("/household", async (c) => {
  const db = getDb(c.env.DB);
  const row = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  if (!row) return c.json({ error: "NotInitialized" }, 404);
  return c.json({ household: row });
});

adminRoutes.patch("/household", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateHouseholdSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const existing = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  if (!existing) return c.json({ error: "NotInitialized" }, 404);

  const nowIso = new Date().toISOString();
  await db
    .update(householdSettings)
    .set({
      householdName: parsed.data.householdName ?? existing.householdName,
      locationName: parsed.data.locationName ?? existing.locationName,
      lat: parsed.data.lat ?? existing.lat,
      lon: parsed.data.lon ?? existing.lon,
      timezone: parsed.data.timezone ?? existing.timezone,
      updatedAt: nowIso,
    })
    .where(eq(householdSettings.id, "default"))
    .run();

  const updated = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  return c.json({ ok: true, household: updated });
});

// 家族メンバー一覧・権限更新・削除
adminRoutes.get("/users", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db.select().from(users).orderBy(asc(users.createdAt)).all();
  const list: UserSummary[] = rows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    role: u.role === "admin" ? "admin" : "family",
    canCall: Boolean(u.canCall),
    canAutoAnswer: Boolean(u.canAutoAnswer),
    createdAt: u.createdAt,
  }));
  return c.json({ users: list });
});

adminRoutes.patch("/users/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    canCall?: boolean;
    canAutoAnswer?: boolean;
    role?: "admin" | "family";
  };
  const db = getDb(c.env.DB);
  const existing = await db.select().from(users).where(eq(users.id, id)).get();
  if (!existing) return c.json({ error: "NotFound" }, 404);

  await db
    .update(users)
    .set({
      canCall: body.canCall !== undefined ? (body.canCall ? 1 : 0) : existing.canCall,
      canAutoAnswer: body.canAutoAnswer !== undefined ? (body.canAutoAnswer ? 1 : 0) : existing.canAutoAnswer,
      role: body.role === "admin" || body.role === "family" ? body.role : existing.role,
    })
    .where(eq(users.id, id))
    .run();

  return c.json({ ok: true });
});

adminRoutes.delete("/users/:id", async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  if (principal.kind === "user" && principal.user.id === id) {
    return c.json({ error: "CannotDeleteSelf", message: "自分自身のアカウントは削除できません" }, 400);
  }
  const db = getDb(c.env.DB);
  await db.delete(users).where(eq(users.id, id)).run();
  return c.json({ ok: true });
});

// 家族招待リンク発行
adminRoutes.post("/invites", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { email?: string; role?: "admin" | "family" };
  const principal = c.get("principal")!;
  const createdBy = principal.kind === "user" ? principal.user.id : null;
  const db = getDb(c.env.DB);

  const now = new Date();
  const token = generateToken(18);
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  await db.insert(invites).values({
    id: generateId("inv"),
    token,
    email: body.email?.trim() ? body.email.trim().toLowerCase() : null,
    role: body.role === "admin" ? "admin" : "family",
    createdBy,
    expiresAt,
    createdAt: now.toISOString(),
  });

  const origin = new URL(c.req.url).origin;
  return c.json(
    {
      ok: true,
      token,
      inviteUrl: `${origin}/login?invite=${token}`,
      expiresAt,
    },
    201
  );
});

// 外部アプリ・AIエージェント用 API キー管理
adminRoutes.get("/api-keys", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt)).all();
  const list: ApiKeySummary[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    keyPrefix: r.keyPrefix,
    scopes: JSON.parse(r.scopesJson),
    lastUsedAt: r.lastUsedAt,
    revokedAt: r.revokedAt,
    createdAt: r.createdAt,
  }));
  return c.json({ apiKeys: list });
});

adminRoutes.post("/api-keys", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateApiKeySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const principal = c.get("principal")!;
  const createdBy = principal.kind === "user" ? principal.user.id : null;
  const rawKey = `ht_live_${generateToken(24)}`;
  const keyPrefix = rawKey.slice(0, 14);
  const keyHash = await sha256Hex(rawKey);
  const nowIso = new Date().toISOString();
  const id = generateId("key");

  const db = getDb(c.env.DB);
  await db.insert(apiKeys).values({
    id,
    name: parsed.data.name,
    keyPrefix,
    keyHash,
    scopesJson: JSON.stringify(parsed.data.scopes),
    createdBy,
    createdAt: nowIso,
  });

  return c.json(
    {
      ok: true,
      id,
      name: parsed.data.name,
      key: rawKey,
      keyPrefix,
      scopes: parsed.data.scopes,
      createdAt: nowIso,
    },
    201
  );
});

adminRoutes.delete("/api-keys/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  await db
    .update(apiKeys)
    .set({ revokedAt: new Date().toISOString() })
    .where(eq(apiKeys.id, id))
    .run();
  return c.json({ ok: true });
});
