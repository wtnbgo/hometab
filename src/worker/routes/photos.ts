import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import type { PhotoItem } from "@shared/types";
import type { AppBindings } from "../env";
import { getDb, photos } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { broadcastEvent } from "../lib/realtime";

export const photoRoutes = new Hono<AppBindings>();

function toPhotoItem(p: typeof photos.$inferSelect): PhotoItem {
  return {
    id: p.id,
    source: p.source as PhotoItem["source"],
    url: `/api/v1/media/${p.r2Key}`,
    caption: p.caption,
    uploadedBy: p.uploadedBy,
    enabled: Boolean(p.enabled),
    createdAt: p.createdAt,
  };
}

photoRoutes.get("/", requireAuth({ allowDevice: true, allowUser: true, apiScope: "photos:read" }), async (c) => {
  const db = getDb(c.env.DB);
  const includeDisabled = c.req.query("all") === "1";

  const rows = includeDisabled
    ? await db.select().from(photos).orderBy(desc(photos.createdAt)).limit(100).all()
    : await db.select().from(photos).where(eq(photos.enabled, 1)).orderBy(desc(photos.createdAt)).limit(100).all();

  return c.json({ photos: rows.map(toPhotoItem) });
});

photoRoutes.post("/", requireAuth({ allowUser: true, apiScope: "photos:write" }), async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json({ error: "ValidationError", message: "multipart/form-data で送信してください" }, 400);
  }

  const file = form.get("photo");
  const captionField = form.get("caption");

  if (!(file instanceof File)) {
    return c.json({ error: "ValidationError", message: "画像ファイル (photo) が必要です" }, 400);
  }
  if (!file.type.startsWith("image/")) {
    return c.json({ error: "ValidationError", message: "画像ファイルのみアップロード可能です" }, 400);
  }
  if (file.size > 10 * 1024 * 1024) {
    return c.json({ error: "PayloadTooLarge", message: "画像は10MB以下にしてください" }, 413);
  }

  const principal = c.get("principal")!;
  const uploadedBy =
    principal.kind === "user"
      ? principal.user.name
      : principal.kind === "apikey"
        ? principal.apiKey.name
        : "家族";

  const photoId = generateId("pho");
  const ext = file.type.includes("png") ? "png" : file.type.includes("webp") ? "webp" : "jpg";
  const r2Key = `photos/${photoId}.${ext}`;
  const buffer = await file.arrayBuffer();

  await c.env.MEDIA_BUCKET.put(r2Key, buffer, {
    httpMetadata: { contentType: file.type },
  });

  const nowIso = new Date().toISOString();
  const record = {
    id: photoId,
    source: "upload",
    externalId: null,
    r2Key,
    mimeType: file.type,
    caption: typeof captionField === "string" && captionField.trim() ? captionField.trim().slice(0, 120) : null,
    uploadedBy,
    enabled: 1,
    createdAt: nowIso,
  };

  const db = getDb(c.env.DB);
  await db.insert(photos).values(record);
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));

  return c.json({ ok: true, photo: toPhotoItem(record) }, 201);
});

photoRoutes.patch("/:id", requireAuth({ allowUser: true }), async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { caption?: string | null; enabled?: boolean };
  const db = getDb(c.env.DB);
  const existing = await db.select().from(photos).where(eq(photos.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound" }, 404);
  }

  await db
    .update(photos)
    .set({
      caption: body.caption !== undefined ? body.caption : existing.caption,
      enabled: body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
    })
    .where(eq(photos.id, id))
    .run();

  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));
  return c.json({ ok: true });
});

photoRoutes.delete("/:id", requireAuth({ allowUser: true, apiScope: "photos:write" }), async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const existing = await db.select().from(photos).where(eq(photos.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound" }, 404);
  }

  c.executionCtx.waitUntil(c.env.MEDIA_BUCKET.delete(existing.r2Key));
  await db.delete(photos).where(eq(photos.id, id)).run();
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));

  return c.json({ ok: true });
});
