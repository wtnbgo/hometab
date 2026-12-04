import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDb, pushSubscriptions } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";

export const pushRoutes = new Hono<AppBindings>();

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

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, body.endpoint))
    .get();

  if (existing) {
    await db
      .update(pushSubscriptions)
      .set({ userId: principal.user.id, p256dh: body.keys.p256dh, auth: body.keys.auth })
      .where(eq(pushSubscriptions.id, existing.id))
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
  const body = (await c.req.json().catch(() => null)) as { endpoint?: string } | null;
  if (!body?.endpoint) return c.json({ ok: true });
  const db = getDb(c.env.DB);
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, body.endpoint)).run();
  return c.json({ ok: true });
});
