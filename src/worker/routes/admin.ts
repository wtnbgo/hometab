import { Hono } from "hono";
import { asc, desc, eq, isNull } from "drizzle-orm";
import { CreateApiKeySchema, UpdateHouseholdSchema } from "@shared/schemas";
import type { ApiKeySummary, UserSummary } from "@shared/types";
import type { AppBindings } from "../env";
import { apiKeys, getDb, householdSettings, invites, users } from "../db";
import { generateId, generateToken, sha256Hex } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { broadcastEvent, disconnectSockets } from "../lib/realtime";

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
      language: parsed.data.language ?? existing.language,
      updatedAt: nowIso,
    })
    .where(eq(householdSettings.id, "default"))
    .run();

  const updated = await db.select().from(householdSettings).where(eq(householdSettings.id, "default")).get();
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));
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
    name?: string;
    canCall?: boolean;
    canAutoAnswer?: boolean;
    role?: "admin" | "family";
  };
  const db = getDb(c.env.DB);
  const existing = await db.select().from(users).where(eq(users.id, id)).get();
  if (!existing) return c.json({ error: "NotFound" }, 404);

  const setClauses: string[] = [];
  const params: unknown[] = [];

  if (typeof body.name === "string") {
    const trimmed = body.name.trim().slice(0, 60);
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
      return c.json({ error: "ValidationError", message: "お名前が不正です" }, 400);
    }
    setClauses.push("name = ?");
    params.push(trimmed);
  }
  if (typeof body.canCall === "boolean") {
    setClauses.push("can_call = ?");
    params.push(body.canCall ? 1 : 0);
  }
  if (typeof body.canAutoAnswer === "boolean") {
    setClauses.push("can_auto_answer = ?");
    params.push(body.canAutoAnswer ? 1 : 0);
  }

  const isDemoting = body.role === "family";
  if (body.role === "admin" || body.role === "family") {
    setClauses.push("role = ?");
    params.push(body.role);
  }

  if (setClauses.length === 0) {
    return c.json({ ok: true });
  }

  // F3 / L-5: 同時降格による管理者不在を条件付き SQL で原子的に防止（指定フィールドのみ更新）
  const sql = isDemoting
    ? `UPDATE users SET ${setClauses.join(", ")}
        WHERE id = ?
          AND (role != 'admin' OR (SELECT COUNT(*) FROM users WHERE role = 'admin') > 1)`
    : `UPDATE users SET ${setClauses.join(", ")} WHERE id = ?`;

  const res = await c.env.DB.prepare(sql)
    .bind(...params, id)
    .run();

  if (isDemoting && (res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "LastAdmin", message: "最後の管理者は降格できません" }, 400);
  }

  // H-7: 権限剥奪時は既存 WebSocket と未使用チケットを切断・破棄して再接続させる
  if (body.canCall === false || body.role === "family") {
    c.executionCtx.waitUntil(disconnectSockets(c.env, { kind: "user", id }));
  }

  return c.json({ ok: true });
});

adminRoutes.delete("/users/:id", async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  if (principal.kind === "user" && principal.user.id === id) {
    return c.json({ error: "CannotDeleteSelf", message: "自分自身のアカウントは削除できません" }, 400);
  }

  const nowIso = new Date().toISOString();

  // F3 / L-5: 同時削除でも最後の管理者が消えないよう条件付き DELETE
  const delRes = await c.env.DB.prepare(
    `DELETE FROM users
      WHERE id = ?
        AND (role != 'admin' OR (SELECT COUNT(*) FROM users WHERE role = 'admin') > 1)`
  )
    .bind(id)
    .run();

  if ((delRes.meta?.changes ?? 0) === 0) {
    const stillExists = await c.env.DB.prepare(`SELECT role FROM users WHERE id = ?`).bind(id).first<{ role: string }>();
    if (stillExists?.role === "admin") {
      return c.json({ error: "LastAdmin", message: "最後の管理者は削除できません" }, 400);
    }
    return c.json({ error: "NotFound" }, 404);
  }

  // M-1: 削除されたユーザーが作成した未使用招待・未使用ペアリングコード・有効APIキーを即時失効
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM invites WHERE created_by = ? AND used_at IS NULL`).bind(id),
    c.env.DB.prepare(`DELETE FROM pairing_codes WHERE created_by = ? AND used_at IS NULL`).bind(id),
    c.env.DB.prepare(`UPDATE api_keys SET revoked_at = ? WHERE created_by = ? AND revoked_at IS NULL`).bind(
      nowIso,
      id
    ),
  ]);

  // H-7 / F1: 削除ユーザーの既存 WebSocket を即時切断し未使用 WS チケットも破棄
  c.executionCtx.waitUntil(disconnectSockets(c.env, { kind: "user", id }));
  return c.json({ ok: true });
});

// M-3: 招待一覧・発行（ハッシュ保存）・取消
adminRoutes.get("/invites", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      expiresAt: invites.expiresAt,
      createdAt: invites.createdAt,
    })
    .from(invites)
    .where(isNull(invites.usedAt))
    .orderBy(desc(invites.createdAt))
    .all();
  return c.json({ invites: rows });
});

adminRoutes.post("/invites", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { email?: string; role?: "admin" | "family" };
  const principal = c.get("principal")!;
  const createdBy = principal.kind === "user" ? principal.user.id : null;
  const db = getDb(c.env.DB);

  const now = new Date();
  const rawToken = generateToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const id = generateId("inv");

  await db.insert(invites).values({
    id,
    token: tokenHash,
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
      id,
      inviteUrl: `${origin}/login?invite=${rawToken}`,
      expiresAt,
    },
    201
  );
});

adminRoutes.delete("/invites/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  await db.delete(invites).where(eq(invites.id, id)).run();
  return c.json({ ok: true });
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
