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
import { syncOneDrivePhotos, syncOutlookCalendar } from "./lib/integrations/microsoft";
import { dispatchChatNotifications } from "./lib/integrations/chat";
import { sendWebPushToUser } from "./lib/webpush";
import { broadcastEvent, consumeWsTicket } from "./lib/realtime";
import { buildOpenApiSpec, renderApiDocsHtml } from "./openapi";
import { checkins, devices, getDb, householdSettings } from "./db";
import { parseDeviceSettings } from "./routes/devices";
import { getLocalDateString, getLocalHourInZone } from "@shared/kiosk";
import { and, eq } from "drizzle-orm";

export { RoomHub } from "./durable/room-hub";

const app = new Hono<AppBindings>();

// L-3 / L-7: 全 HTTP レスポンスへの防御ヘッダ付与（WebSocket 101 応答は触らない）
app.use("*", async (c, next) => {
  await next();
  if (c.res.status === 101) return;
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

  // F1 / L-4: 削除直前に発行済みのチケットによる再接続を防ぐため D1 で現在の資格を再検証
  const nowIso = new Date().toISOString();
  if (meta.kind === "device") {
    const devRow = await c.env.DB.prepare(`SELECT id FROM devices WHERE id = ?`).bind(meta.id).first();
    if (!devRow) {
      return c.json({ error: "Unauthorized", message: "端末登録が無効化されています" }, 401);
    }
  } else {
    const userRow = await c.env.DB.prepare(`SELECT id FROM users WHERE id = ?`).bind(meta.id).first();
    if (!userRow) {
      return c.json({ error: "Unauthorized", message: "ユーザーが無効化されています" }, 401);
    }
    if (meta.sessionId) {
      const sessRow = await c.env.DB.prepare(
        `SELECT id FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?`
      )
        .bind(meta.sessionId, meta.id, nowIso)
        .first();
      if (!sessRow) {
        return c.json({ error: "Unauthorized", message: "セッションが失効しています" }, 401);
      }
    }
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
    // F4: 重要な見守りアラートが外部同期の遅延でブロックされないよう独立して並列実行
    ctx.waitUntil(
      Promise.allSettled([
        (async () => {
          const [gCalRes, oCalRes] = await Promise.all([
            syncGoogleCalendar(env).catch(() => ({ synced: 0 })),
            syncOutlookCalendar(env).catch(() => ({ synced: 0 })),
          ]);
          if (gCalRes.synced + oCalRes.synced > 0) {
            await broadcastEvent(env, { type: "calendar:changed" });
          }
        })(),
        (async () => {
          const [gDrvRes, odRes] = await Promise.all([
            syncGoogleDrivePhotos(env).catch(() => ({ synced: 0 })),
            syncOneDrivePhotos(env).catch(() => ({ synced: 0 })),
          ]);
          if (gDrvRes.synced + odRes.synced > 0) {
            await broadcastEvent(env, { type: "photos:changed" });
          }
        })(),
        (async () => {
          // M-9: 見守りアラート（朝のおはよう未チェックイン期限超過 / 端末30分以上オフライン検知、1日1回制限）
          const db = getDb(env.DB);
          const household = await db
            .select()
            .from(householdSettings)
            .where(eq(householdSettings.id, "default"))
            .get();
          if (household) {
            const tz = household.timezone || env.TIMEZONE || "Asia/Tokyo";
            const now = new Date();
            const todayStr = getLocalDateString(now, tz);
            const currentHour = getLocalHourInZone(now, tz);
            const deviceRows = await db.select().from(devices).all();

            for (const dev of deviceRows) {
              const cfg = parseDeviceSettings(dev.settingsJson);

              // 1) 朝のおはよう期限超過アラート
              if (cfg.morningCheckinEnabled && currentHour >= cfg.morningEndHour) {
                const ch = await db
                  .select()
                  .from(checkins)
                  .where(and(eq(checkins.deviceId, dev.id), eq(checkins.checkinDate, todayStr)))
                  .get();
                if (!ch) {
                  const alertId = `missed-checkin:${dev.id}:${todayStr}`;
                  const inserted = await env.DB.prepare(
                    `INSERT OR IGNORE INTO webhook_events (provider, event_id, created_at) VALUES ('alert', ?, ?)`
                  )
                    .bind(alertId, now.toISOString())
                    .run();
                  if ((inserted.meta?.changes ?? 0) === 1) {
                    const title = `⚠️ ${dev.name} の本日「おはよう！」が未確認です`;
                    const body = `${cfg.morningEndHour}時を過ぎてもチェックインがありません。様子を確認してください。`;
                    await Promise.all([
                      sendWebPushToUser(env, null, { title, body, url: "/family" }),
                      dispatchChatNotifications(env, "checkin", title, body),
                    ]);
                  }
                }
              }

              // 2) 端末 30分以上オフラインアラート
              if (dev.lastSeenAt && now.getTime() - new Date(dev.lastSeenAt).getTime() > 30 * 60 * 1000) {
                const alertId = `offline:${dev.id}:${todayStr}`;
                const inserted = await env.DB.prepare(
                  `INSERT OR IGNORE INTO webhook_events (provider, event_id, created_at) VALUES ('alert', ?, ?)`
                )
                  .bind(alertId, now.toISOString())
                  .run();
                if ((inserted.meta?.changes ?? 0) === 1) {
                  const title = `⚠️ ${dev.name} がオフラインです`;
                  const body = "30分以上タブレットと通信できていません。電源や Wi-Fi を確認してください。";
                  await Promise.all([
                    sendWebPushToUser(env, null, { title, body, url: "/family" }),
                    dispatchChatNotifications(env, "checkin", title, body),
                  ]);
                }
              }
            }
          }

          // L-4: 7日以上前の古い重複排除イベントレコードを自動掃除
          const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
          await env.DB.prepare(`DELETE FROM webhook_events WHERE created_at < ?`).bind(cutoff).run();
        })(),
      ])
    );
  },
};
