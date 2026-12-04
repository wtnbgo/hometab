import { Hono } from "hono";
import type { AppBindings } from "../env";
import { resolvePrincipal } from "../lib/auth";

export const mediaRoutes = new Hono<AppBindings>();

mediaRoutes.get("/:folder/:filename", async (c) => {
  const principal = c.get("principal") ?? (await resolvePrincipal(c, true));
  if (!principal) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const folder = c.req.param("folder");
  const filename = c.req.param("filename");
  if (!["audio", "photos"].includes(folder) || filename.includes("..") || filename.includes("/")) {
    return c.json({ error: "BadRequest" }, 400);
  }

  const key = `${folder}/${filename}`;
  const object = await c.env.MEDIA_BUCKET.get(key);
  if (!object) {
    return c.json({ error: "NotFound" }, 404);
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("Cache-Control", "private, max-age=86400");
  if (!headers.get("Content-Type")) {
    headers.set("Content-Type", folder === "audio" ? "audio/webm" : "image/jpeg");
  }

  return new Response(object.body, { headers });
});
