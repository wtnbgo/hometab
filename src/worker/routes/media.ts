import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDb, messages, photos } from "../db";
import { verifySignedMediaQuery } from "../lib/security";

export const mediaRoutes = new Hono<AppBindings>();

const SAFE_AUDIO_MIMES = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/mpeg"]);
const SAFE_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

mediaRoutes.get("/:folder/:filename", async (c) => {
  const folder = c.req.param("folder");
  const filename = c.req.param("filename");
  if (!["audio", "photos"].includes(folder) || filename.includes("..") || filename.includes("/")) {
    return c.json({ error: "BadRequest" }, 400);
  }

  const key = `${folder}/${filename}`;
  const principal = c.get("principal");

  // M-1 / M-2: 認証とスコープ検証（または対象ファイル限定の短命署名URL検証）
  let authorized = false;
  if (principal) {
    if (principal.kind === "user" || principal.kind === "device") {
      authorized = true;
    } else if (principal.kind === "apikey") {
      const requiredScope = folder === "photos" ? "photos:read" : "messages:read";
      if (!principal.apiKey.scopes.includes(requiredScope)) {
        return c.json(
          { error: "Forbidden", message: `必要なスコープ (${requiredScope}) が不足しています` },
          403
        );
      }
      authorized = true;
    }
  } else {
    // <img> / <audio> タグ向けに発行したファイル限定・短命署名付きURLを検証
    const validSig = await verifySignedMediaQuery(
      key,
      c.req.query("exp"),
      c.req.query("sig"),
      c.env.APP_SECRET
    );
    if (validSig) {
      authorized = true;
    }
  }

  if (!authorized) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  // M-1: DB レコードの存在確認（削除済み・無効化済みオブジェクトの配信を防止）
  const db = getDb(c.env.DB);
  if (folder === "photos") {
    const rec = await db.select().from(photos).where(eq(photos.r2Key, key)).get();
    if (!rec) return c.json({ error: "NotFound" }, 404);
    const isAdmin = principal?.kind === "user" && principal.user.role === "admin";
    if (!rec.enabled && !isAdmin) {
      return c.json({ error: "NotFound" }, 404);
    }
  } else {
    const rec = await db.select().from(messages).where(eq(messages.audioR2Key, key)).get();
    if (!rec) return c.json({ error: "NotFound" }, 404);
  }

  const object = await c.env.MEDIA_BUCKET.get(key);
  if (!object) {
    return c.json({ error: "NotFound" }, 404);
  }

  // H-2 / M-12: 許可された MIME のみ返却 + nosniff + CSP sandbox + no-store
  const headers = new Headers();
  const storedMime = object.httpMetadata?.contentType ?? "";
  const allowedSet = folder === "photos" ? SAFE_IMAGE_MIMES : SAFE_AUDIO_MIMES;
  const safeContentType = allowedSet.has(storedMime) ? storedMime : "application/octet-stream";

  headers.set("Content-Type", safeContentType);
  headers.set("etag", object.httpEtag);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Cache-Control", "private, no-store");
  if (safeContentType === "application/octet-stream") {
    headers.set("Content-Disposition", "attachment");
  }

  return new Response(object.body, { headers });
});
