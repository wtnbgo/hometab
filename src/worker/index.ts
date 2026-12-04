import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppBindings, Env } from "./env";
import { attachPrincipal, resolvePrincipal } from "./lib/auth";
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
import { broadcastEvent } from "./lib/realtime";
import { buildOpenApiSpec, renderScalarHtml } from "./openapi";

export { RoomHub } from "./durable/room-hub";

const app = new Hono<AppBindings>();

app.use(
  "/api/*",
  cors({
    origin: (origin) => origin || "*",
    credentials: true,
    allowHeaders: ["Content-Type", "Authorization", "X-Device-Token"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  })
);

app.use("/api/*", attachPrincipal);

// Health & OpenAPI Docs
app.get("/api/health", (c) => c.json({ ok: true, service: "hometab", time: new Date().toISOString() }));
app.get("/api/openapi.json", (c) => c.json(buildOpenApiSpec(new URL(c.req.url).origin)));
app.get("/api/docs", (c) => c.html(renderScalarHtml("/api/openapi.json")));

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

// Realtime WebSocket Endpoint (RoomHub Durable Object)
app.get("/ws", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.json({ error: "UpgradeRequired", message: "WebSocket upgrade required" }, 426);
  }

  const principal = await resolvePrincipal(c, true);
  if (!principal || principal.kind === "apikey") {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const id = c.env.ROOM_HUB.idFromName("default");
  const stub = c.env.ROOM_HUB.get(id);
  const targetUrl = new URL("https://room-hub/ws");
  if (principal.kind === "device") {
    targetUrl.searchParams.set("kind", "device");
    targetUrl.searchParams.set("id", principal.device.id);
    targetUrl.searchParams.set("name", principal.device.name);
  } else {
    targetUrl.searchParams.set("kind", "user");
    targetUrl.searchParams.set("id", principal.user.id);
    targetUrl.searchParams.set("name", principal.user.name);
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
