import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppBindings, Env } from "./env";
import { attachPrincipal, enforceCsrfOrigin } from "./lib/auth";
import { isTrustedOrigin } from "./lib/security";
import { setupRoutes } from "./routes/setup";
import { authRoutes } from "./routes/auth";
import { deviceRoutes } from "./routes/devices";
import { dashboardRoutes } from "./routes/dashboard";
import { messageRoutes } from "./routes/messages";
import { calendarRoutes } from "./routes/calendar";
import { photoRoutes } from "./routes/photos";
import { mediaRoutes } from "./routes/media";
import { adminRoutes } from "./routes/admin";
import { callRoutes } from "./routes/calls";
import { pushRoutes } from "./routes/push";
import { integrationAdminRoutes, integrationPublicRoutes } from "./routes/integrations";
import { webhookRoutes } from "./routes/webhooks";
import { syncGoogleCalendar, syncGoogleDrivePhotos } from "./lib/integrations/google";
import { broadcastEvent, consumeWsTicket } from "./lib/realtime";
import { buildOpenApiSpec, renderApiDocsHtml } from "./openapi";

export { RoomHub } from "./durable/room-hub";

const app = new Hono<AppBindings>();

// L-3: 全 Worker レスポンスへの防御ヘッダ付与
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
});

// H-5: 任意 Origin 反射を廃止。同一オリジンまたは ALLOWED_ORIGINS に明示一致する場合のみ許可
app.use(
  "/api/*",
  cors({
    origin: (origin, c) => {
      if (!origin) return "";
      const env = (c.env as Env | undefined)?.ALLOWED_ORIGINS;
      return isTrustedOrigin(origin, c.req.url, env) ? origin : "";
    },
    credentials: true,
    allowHeaders: ["Content-Type", "Authorization", "X-Device-Token", "X-HomeTab-Token"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  })
);

// H-5: Cookie 認証による変更系 API への CSRF Origin 検証
app.use("/api/*", enforceCsrfOrigin);
app.use("/api/*", attachPrincipal);

// Health & OpenAPI Docs (M-9: 外部 CDN スクリプト不使用の自前 HTML)
app.get("/api/health", (c) => c.json({ ok: true, service: "hometab", time: new Date().toISOString() }));
app.get("/api/openapi.json", (c) => c.json(buildOpenApiSpec(new URL(c.req.url).origin)));
app.get("/api/docs", (c) => {
  c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
  return c.html(renderApiDocsHtml(new URL(c.req.url).origin));
});

// API v1 Routes
app.route("/api/v1/setup", setupRoutes);
app.route("/api/v1/auth", authRoutes);
app.route("/api/v1/devices", deviceRoutes);
app.route("/api/v1/dashboard", dashboardRoutes);
app.route("/api/v1/messages", messageRoutes);
app.route("/api/v1/calendar", calendarRoutes);
app.route("/api/v1/photos", photoRoutes);
app.route("/api/v1/media", mediaRoutes);
app.route("/api/v1/calls", callRoutes);
app.route("/api/v1/push", pushRoutes);
app.route("/api/v1/admin/integrations", integrationAdminRoutes);
app.route("/api/v1/admin", adminRoutes);
app.route("/api/v1/integrations", integrationPublicRoutes);
app.route("/api/v1/webhooks", webhookRoutes);

// Realtime WebSocket Endpoint (H-5: Origin 検証 + M-2: 短命ワンタイムチケットのみ許可)
app.get("/ws", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.json({ error: "UpgradeRequired", message: "WebSocket upgrade required" }, 426);
  }

  const origin = c.req.header("Origin");
  if (!isTrustedOrigin(origin, c.req.url, c.env.ALLOWED_ORIGINS)) {
    return c.json({ error: "Forbidden", message: "許可されていない Origin からの WebSocket 接続です" }, 403);
  }

  const ticket = c.req.query("ticket");
  if (!ticket) {
    return c.json({ error: "Unauthorized", message: "WebSocket 接続チケットが必要です" }, 401);
  }

  const meta = await consumeWsTicket(c.env, ticket);
  if (!meta) {
    return c.json({ error: "Unauthorized", message: "チケットが無効または期限切れです" }, 401);
  }

  const id = c.env.ROOM_HUB.idFromName("default");
  const stub = c.env.ROOM_HUB.get(id);
  const targetUrl = new URL("https://room-hub/ws");
  targetUrl.searchParams.set("kind", meta.kind);
  targetUrl.searchParams.set("id", meta.id);
  targetUrl.searchParams.set("name", meta.name);
  if (meta.sessionId) {
    targetUrl.searchParams.set("sessionId", meta.sessionId);
  }

  return stub.fetch(new Request(targetUrl.toString(), c.req.raw));
});

app.notFound((c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "NotFound", path: c.req.path }, 404);
  }
  return c.text("Not Found", 404);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        try {
          const calRes = await syncGoogleCalendar(env);
          if (calRes.synced > 0) {
            await broadcastEvent(env, { type: "calendar:changed" });
          }
        } catch {
          // ignore scheduled sync failure
        }
        try {
          const drvRes = await syncGoogleDrivePhotos(env);
          if (drvRes.synced > 0) {
            await broadcastEvent(env, { type: "photos:changed" });
          }
        } catch {
          // ignore scheduled sync failure
        }
      })()
    );
  },
};
