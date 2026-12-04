import { Hono } from "hono";
import type { AppBindings } from "../env";
import { requireAuth } from "../lib/auth";
import {
  getIntegration,
  maskSecret,
  saveIntegration,
  type IntegrationProviderId,
} from "../lib/integrations/store";
import {
  exchangeGoogleAuthCode,
  syncGoogleCalendar,
  syncGoogleDrivePhotos,
} from "../lib/integrations/google";
import { dispatchChatNotifications } from "../lib/integrations/chat";
import { broadcastEvent } from "../lib/realtime";

export const integrationAdminRoutes = new Hono<AppBindings>();
export const integrationPublicRoutes = new Hono<AppBindings>();

const VALID_PROVIDERS: IntegrationProviderId[] = [
  "google_calendar",
  "google_drive",
  "discord",
  "line",
  "slack",
];

function isProvider(v: string): v is IntegrationProviderId {
  return VALID_PROVIDERS.includes(v as IntegrationProviderId);
}

integrationAdminRoutes.use("*", requireAuth({ adminOnly: true }));

// 全連携プロバイダの状態とマスク済み設定を取得
integrationAdminRoutes.get("/", async (c) => {
  const origin = new URL(c.req.url).origin;
  const [gcal, gdrive, discord, line, slack] = await Promise.all([
    getIntegration(c.env, "google_calendar"),
    getIntegration(c.env, "google_drive"),
    getIntegration(c.env, "discord"),
    getIntegration(c.env, "line"),
    getIntegration(c.env, "slack"),
  ]);

  return c.json({
    oauthCallbackUrl: `${origin}/api/v1/integrations/google/callback`,
    webhooks: {
      line: `${origin}/api/v1/webhooks/line`,
      slack: `${origin}/api/v1/webhooks/slack`,
      discord: `${origin}/api/v1/webhooks/discord`,
    },
    integrations: {
      google_calendar: {
        enabled: gcal.enabled,
        updatedAt: gcal.updatedAt,
        hasOAuthToken: Boolean(gcal.config.refreshToken),
        config: {
          icalUrl: gcal.config.icalUrl ?? "",
          clientId: gcal.config.clientId ?? "",
          clientSecret: maskSecret(gcal.config.clientSecret),
          calendarId: gcal.config.calendarId ?? "primary",
        },
      },
      google_drive: {
        enabled: gdrive.enabled,
        updatedAt: gdrive.updatedAt,
        hasOAuthToken: Boolean(gdrive.config.refreshToken),
        config: {
          clientId: gdrive.config.clientId ?? "",
          clientSecret: maskSecret(gdrive.config.clientSecret),
          folderId: gdrive.config.folderId ?? "",
        },
      },
      discord: {
        enabled: discord.enabled,
        updatedAt: discord.updatedAt,
        config: {
          webhookUrl: maskSecret(discord.config.webhookUrl),
          inboundToken: maskSecret(discord.config.inboundToken),
          notifyOnCheckin: discord.config.notifyOnCheckin !== false,
          notifyOnCall: discord.config.notifyOnCall !== false,
          notifyOnMessage: discord.config.notifyOnMessage !== false,
        },
      },
      line: {
        enabled: line.enabled,
        updatedAt: line.updatedAt,
        config: {
          channelAccessToken: maskSecret(line.config.channelAccessToken),
          channelSecret: maskSecret(line.config.channelSecret),
          targetId: line.config.targetId ?? "",
          notifyOnCheckin: line.config.notifyOnCheckin !== false,
          notifyOnCall: line.config.notifyOnCall !== false,
          notifyOnMessage: line.config.notifyOnMessage !== false,
        },
      },
      slack: {
        enabled: slack.enabled,
        updatedAt: slack.updatedAt,
        config: {
          webhookUrl: maskSecret(slack.config.webhookUrl),
          signingSecret: maskSecret(slack.config.signingSecret),
          notifyOnCheckin: slack.config.notifyOnCheckin !== false,
          notifyOnCall: slack.config.notifyOnCall !== false,
          notifyOnMessage: slack.config.notifyOnMessage !== false,
        },
      },
    },
  });
});

// 連携設定の保存（暗号化保存）
integrationAdminRoutes.put("/:provider", async (c) => {
  const provider = c.req.param("provider");
  if (!isProvider(provider)) {
    return c.json({ error: "InvalidProvider" }, 400);
  }

  const body = (await c.req.json().catch(() => null)) as {
    enabled?: boolean;
    config?: Record<string, unknown>;
  } | null;

  if (!body) return c.json({ error: "ValidationError" }, 400);

  await saveIntegration(c.env, provider, Boolean(body.enabled), body.config ?? {});
  return c.json({ ok: true });
});

// 手動同期またはテスト通知送信
integrationAdminRoutes.post("/:provider/sync", async (c) => {
  const provider = c.req.param("provider");
  if (!isProvider(provider)) {
    return c.json({ error: "InvalidProvider" }, 400);
  }

  try {
    if (provider === "google_calendar") {
      const result = await syncGoogleCalendar(c.env);
      c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));
      return c.json({ ok: true, message: `${result.synced}件の予定を同期しました (${result.mode})`, result });
    }

    if (provider === "google_drive") {
      const result = await syncGoogleDrivePhotos(c.env);
      c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));
      return c.json({ ok: true, message: `${result.synced}枚の新しい写真を同期しました`, result });
    }

    const result = await dispatchChatNotifications(
      c.env,
      "message",
      "HomeTab テスト通知",
      "外部サービス連携の接続テストに成功しました！"
    );
    return c.json({ ok: true, message: "テスト通知を送信しました", result });
  } catch (err) {
    return c.json(
      { error: "SyncFailed", message: err instanceof Error ? err.message : "同期に失敗しました" },
      502
    );
  }
});

// Google OAuth 2.0 認可URL生成（Google カレンダー＆ドライブ共通）
integrationAdminRoutes.get("/google/oauth-url", async (c) => {
  const target = c.req.query("target") === "google_drive" ? "google_drive" : "google_calendar";
  const saved = await getIntegration(c.env, target);
  if (!saved.config.clientId) {
    return c.json({ error: "NotConfigured", message: "先に Google Client ID / Client Secret を保存してください" }, 400);
  }

  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/api/v1/integrations/google/callback`;
  const scope =
    target === "google_drive"
      ? "https://www.googleapis.com/auth/drive.readonly"
      : "https://www.googleapis.com/auth/calendar.events";

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", saved.config.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", target);

  return c.json({ url: authUrl.toString() });
});

// Google OAuth 2.0 コールバック
integrationPublicRoutes.get("/google/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state") === "google_drive" ? "google_drive" : "google_calendar";
  if (!code) {
    return c.redirect("/admin?tab=integrations&error=oauth_cancelled");
  }

  const saved = await getIntegration(c.env, state);
  if (!saved.config.clientId || !saved.config.clientSecret) {
    return c.redirect("/admin?tab=integrations&error=missing_client");
  }

  try {
    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/v1/integrations/google/callback`;
    const tokens = await exchangeGoogleAuthCode(
      saved.config.clientId,
      saved.config.clientSecret,
      code,
      redirectUri
    );
    if (tokens.refreshToken) {
      await saveIntegration(c.env, state, true, { refreshToken: tokens.refreshToken });
    }
    return c.redirect("/admin?tab=integrations&connected=" + state);
  } catch {
    return c.redirect("/admin?tab=integrations&error=oauth_exchange_failed");
  }
});
