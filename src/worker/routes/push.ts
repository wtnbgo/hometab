import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDb, pushSubscriptions } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { validateExternalUrl } from "../lib/security";

export const pushRoutes = new Hono<AppBindings>();

// M-4: 正規の主要ブラウザ Push サービスドメインのみ許可
const PUSH_ALLOWED_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
];

pushRoutes.get("/vapid-public-key", (c) => {
  return c.json({
    enabled: Boolean(c.env.VAPID_PUBLIC_KEY && c.env.VAPID_PRIVATE_KEY),
    publicKey: c.env.VAPID_PUBLIC_KEY ?? null,
  });
});

pushRoutes.post("/subscribe", requireAuth({ allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const body = (await c.req.json().catch(() => null)) as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  } | null;

  if (!body?.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
    return c.json({ error: "ValidationError", message: "不正な Push 購読情報です" }, 400);
  }

  try {
    validateExternalUrl(body.endpoint, { allowedHostSuffixes: PUSH_ALLOWED_SUFFIXES });
  } catch (err) {
    return c.json(
      { error: "InvalidEndpoint", message: err instanceof Error ? err.message : "不正な Push Endpoint です" },
      400
    );
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, body.endpoint))
    .get();

  if (existing) {
    // M-7: 別ユーザー所有の endpoint 上書きを拒否
    if (existing.userId !== principal.user.id) {
      return c.json({ error: "Forbidden", message: "この購読エンドポイントは別ユーザーに登録されています" }, 409);
    }
    await db
      .update(pushSubscriptions)
      .set({ p256dh: body.keys.p256dh, auth: body.keys.auth })
      .where(and(eq(pushSubscriptions.id, existing.id), eq(pushSubscriptions.userId, principal.user.id)))
      .run();
    return c.json({ ok: true, id: existing.id });
  }

  const id = generateId("psh");
  await db.insert(pushSubscriptions).values({
    id,
    userId: principal.user.id,
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    createdAt: new Date().toISOString(),
  });

  return c.json({ ok: true, id }, 201);
});

pushRoutes.delete("/subscribe", requireAuth({ allowUser: true }), async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const body = (await c.req.json().catch(() => null)) as { endpoint?: string } | null;
  if (!body?.endpoint) return c.json({ ok: true });
  const db = getDb(c.env.DB);
  // M-7: 自分自身の購読のみ削除可能
  await db
    .delete(pushSubscriptions)
    .where(
      and(eq(pushSubscriptions.endpoint, body.endpoint), eq(pushSubscriptions.userId, principal.user.id))
    )
    .run();
  return c.json({ ok: true });
});
