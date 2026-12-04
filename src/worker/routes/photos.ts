import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import { UpdatePhotoSchema } from "@shared/schemas";
import type { PhotoItem } from "@shared/types";
import type { AppBindings } from "../env";
import { getDb, photos } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { broadcastEvent } from "../lib/realtime";
import { buildSignedMediaUrl, detectSafeImageFormat } from "../lib/security";

export const photoRoutes = new Hono<AppBindings>();

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

async function toPhotoItem(
  p: typeof photos.$inferSelect,
  appSecret?: string
): Promise<PhotoItem> {
  return {
    id: p.id,
    source: p.source as PhotoItem["source"],
    url: await buildSignedMediaUrl(p.r2Key, appSecret),
    caption: p.caption,
    uploadedBy: p.uploadedBy,
    enabled: Boolean(p.enabled),
    createdAt: p.createdAt,
  };
}

photoRoutes.get("/", requireAuth({ allowDevice: true, allowUser: true, apiScope: "photos:read" }), async (c) => {
  const db = getDb(c.env.DB);
  const principal = c.get("principal");
  const isAdmin = principal?.kind === "user" && principal.user.role === "admin";
  const includeDisabled = isAdmin && c.req.query("all") === "1";

  const rows = includeDisabled
    ? await db.select().from(photos).orderBy(desc(photos.createdAt)).limit(100).all()
    : await db.select().from(photos).where(eq(photos.enabled, 1)).orderBy(desc(photos.createdAt)).limit(100).all();

  const items = await Promise.all(rows.map((r) => toPhotoItem(r, c.env.APP_SECRET)));
  return c.json({ photos: items });
});

photoRoutes.post("/", requireAuth({ allowUser: true, apiScope: "photos:write" }), async (c) => {
  // M-6: パース前に Content-Length をチェック
  const cl = Number(c.req.header("Content-Length") ?? "0");
  if (Number.isFinite(cl) && cl > MAX_PHOTO_BYTES + 256 * 1024) {
    return c.json({ error: "PayloadTooLarge", message: "画像は10MB以下にしてください" }, 413);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json({ error: "ValidationError", message: "multipart/form-data で送信してください" }, 400);
  }

  const file = form.get("photo");
  const captionField = form.get("caption");

  if (!(file instanceof File)) {
    return c.json({ error: "ValidationError", message: "画像ファイル (photo) が必要です" }, 400);
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return c.json({ error: "PayloadTooLarge", message: "画像は10MB以下にしてください" }, 413);
  }

  const buffer = await file.arrayBuffer();
  // H-2: マジックバイト検証（JPEG/PNG/WEBP/GIF のみ許可、SVG・HTML を完全拒否）
  const detected = detectSafeImageFormat(buffer);
  if (!detected) {
    return c.json(
      {
        error: "UnsupportedMediaType",
        message: "対応していない画像形式です（JPEG / PNG / WebP / GIF のみ対応、SVG は不可）",
      },
      415
    );
  }

  const principal = c.get("principal")!;
  const uploadedBy =
    principal.kind === "user"
      ? principal.user.name
      : principal.kind === "apikey"
        ? principal.apiKey.name
        : "家族";

  const photoId = generateId("pho");
  const r2Key = `photos/${photoId}.${detected.ext}`;

  await c.env.MEDIA_BUCKET.put(r2Key, buffer, {
    httpMetadata: { contentType: detected.mime },
  });

  const nowIso = new Date().toISOString();
  const record = {
    id: photoId,
    source: "upload",
    externalId: null,
    r2Key,
    mimeType: detected.mime,
    caption: typeof captionField === "string" && captionField.trim() ? captionField.trim().slice(0, 120) : null,
    uploadedBy,
    enabled: 1,
    createdAt: nowIso,
  };

  const db = getDb(c.env.DB);
  await db.insert(photos).values(record);
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));

  return c.json({ ok: true, photo: await toPhotoItem(record, c.env.APP_SECRET) }, 201);
});

photoRoutes.patch("/:id", requireAuth({ allowUser: true }), async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  const body = await c.req.json().catch(() => null);
  const parsed = UpdatePhotoSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env.DB);
  const existing = await db.select().from(photos).where(eq(photos.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound" }, 404);
  }
  if (
    principal.kind === "user" &&
    principal.user.role !== "admin" &&
    existing.uploadedBy !== principal.user.name
  ) {
    return c.json({ error: "Forbidden", message: "他のメンバーの写真は編集できません" }, 403);
  }

  await db
    .update(photos)
    .set({
      caption: parsed.data.caption !== undefined ? parsed.data.caption : existing.caption,
      enabled: parsed.data.enabled !== undefined ? (parsed.data.enabled ? 1 : 0) : existing.enabled,
    })
    .where(eq(photos.id, id))
    .run();

  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));
  return c.json({ ok: true });
});

photoRoutes.delete("/:id", requireAuth({ allowUser: true, apiScope: "photos:write" }), async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  const db = getDb(c.env.DB);
  const existing = await db.select().from(photos).where(eq(photos.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound" }, 404);
  }
  if (
    principal.kind === "user" &&
    principal.user.role !== "admin" &&
    existing.uploadedBy !== principal.user.name
  ) {
    return c.json({ error: "Forbidden", message: "他のメンバーの写真は削除できません" }, 403);
  }

  c.executionCtx.waitUntil(c.env.MEDIA_BUCKET.delete(existing.r2Key));
  await db.delete(photos).where(eq(photos.id, id)).run();
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));

  return c.json({ ok: true });
});
