import { Hono } from "hono";
import type { AppBindings } from "../env";
import { getDb, oauthStates } from "../db";
import { generatePkcePair, generateToken, sha256Hex } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { validateExternalUrl } from "../lib/security";
import {
  clearIntegrationOAuthToken,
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
import {
  exchangeMicrosoftAuthCode,
  normalizeOneDriveFolderPath,
  sanitizeTenantId,
  syncOneDrivePhotos,
  syncOutlookCalendar,
} from "../lib/integrations/microsoft";
import { dispatchChatNotifications } from "../lib/integrations/chat";
import { broadcastEvent } from "../lib/realtime";

export const integrationAdminRoutes = new Hono<AppBindings>();
export const integrationPublicRoutes = new Hono<AppBindings>();

const VALID_PROVIDERS: IntegrationProviderId[] = [
  "google_calendar",
  "outlook_calendar",
  "google_drive",
  "onedrive",
  "discord",
  "line",
  "slack",
];

const DISCORD_ALLOWED_HOSTS = ["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"];
const SLACK_ALLOWED_HOSTS = ["hooks.slack.com"];

function isProvider(v: string): v is IntegrationProviderId {
  return VALID_PROVIDERS.includes(v as IntegrationProviderId);
}

integrationAdminRoutes.use("*", requireAuth({ adminOnly: true }));

integrationAdminRoutes.get("/", async (c) => {
  const origin = new URL(c.req.url).origin;
  const [gcal, outlook, gdrive, onedrive, discord, line, slack] = await Promise.all([
    getIntegration(c.env, "google_calendar"),
    getIntegration(c.env, "outlook_calendar"),
    getIntegration(c.env, "google_drive"),
    getIntegration(c.env, "onedrive"),
    getIntegration(c.env, "discord"),
    getIntegration(c.env, "line"),
    getIntegration(c.env, "slack"),
  ]);

  return c.json({
    oauthCallbackUrl: `${origin}/api/v1/integrations/google/callback`,
    microsoftOauthCallbackUrl: `${origin}/api/v1/integrations/microsoft/callback`,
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
          icalUrl: maskSecret(gcal.config.icalUrl),
          clientId: gcal.config.clientId ?? "",
          clientSecret: maskSecret(gcal.config.clientSecret),
          calendarId: gcal.config.calendarId ?? "primary",
        },
      },
      outlook_calendar: {
        enabled: outlook.enabled,
        updatedAt: outlook.updatedAt,
        hasOAuthToken: Boolean(outlook.config.refreshToken),
        config: {
          icalUrl: maskSecret(outlook.config.icalUrl),
          tenantId: outlook.config.tenantId ?? "common",
          clientId: outlook.config.clientId ?? "",
          clientSecret: maskSecret(outlook.config.clientSecret),
          calendarId: outlook.config.calendarId ?? "",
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
      onedrive: {
        enabled: onedrive.enabled,
        updatedAt: onedrive.updatedAt,
        hasOAuthToken: Boolean(onedrive.config.refreshToken),
        config: {
          tenantId: onedrive.config.tenantId ?? "common",
          clientId: onedrive.config.clientId ?? "",
          clientSecret: maskSecret(onedrive.config.clientSecret),
          folderPath: onedrive.config.folderPath ?? "/Pictures/HomeTab",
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
          includeMessageBody: Boolean(discord.config.includeMessageBody),
        },
      },
      line: {
        enabled: line.enabled,
        updatedAt: line.updatedAt,
        config: {
          channelAccessToken: maskSecret(line.config.channelAccessToken),
          channelSecret: maskSecret(line.config.channelSecret),
          targetId: line.config.targetId ?? "",
          allowedSourceIds: line.config.allowedSourceIds ?? "",
          notifyOnCheckin: line.config.notifyOnCheckin !== false,
          notifyOnCall: line.config.notifyOnCall !== false,
          notifyOnMessage: line.config.notifyOnMessage !== false,
          includeMessageBody: Boolean(line.config.includeMessageBody),
        },
      },
      slack: {
        enabled: slack.enabled,
        updatedAt: slack.updatedAt,
        config: {
          webhookUrl: maskSecret(slack.config.webhookUrl),
          signingSecret: maskSecret(slack.config.signingSecret),
          allowedChannelIds: slack.config.allowedChannelIds ?? "",
          notifyOnCheckin: slack.config.notifyOnCheckin !== false,
          notifyOnCall: slack.config.notifyOnCall !== false,
          notifyOnMessage: slack.config.notifyOnMessage !== false,
          includeMessageBody: Boolean(slack.config.includeMessageBody),
        },
      },
    },
  });
});

const ALLOWED_CONFIG_KEYS: Record<
  IntegrationProviderId,
  { strings: string[]; booleans: string[] }
> = {
  google_calendar: { strings: ["icalUrl", "clientId", "clientSecret", "calendarId"], booleans: [] },
  outlook_calendar: {
    strings: ["icalUrl", "tenantId", "clientId", "clientSecret", "calendarId"],
    booleans: [],
  },
  google_drive: { strings: ["clientId", "clientSecret", "folderId"], booleans: [] },
  onedrive: { strings: ["tenantId", "clientId", "clientSecret", "folderPath"], booleans: [] },
  discord: {
    strings: ["webhookUrl", "inboundToken"],
    booleans: ["notifyOnCheckin", "notifyOnCall", "notifyOnMessage", "includeMessageBody"],
  },
  line: {
    strings: ["channelAccessToken", "channelSecret", "targetId", "allowedSourceIds"],
    booleans: ["notifyOnCheckin", "notifyOnCall", "notifyOnMessage", "includeMessageBody"],
  },
  slack: {
    strings: ["webhookUrl", "signingSecret", "allowedChannelIds"],
    booleans: ["notifyOnCheckin", "notifyOnCall", "notifyOnMessage", "includeMessageBody"],
  },
};

function sanitizeProviderConfig(
  provider: IntegrationProviderId,
  raw: unknown
): Record<string, string | boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("設定形式が不正です");
  }
  const spec = ALLOWED_CONFIG_KEYS[provider];
  const src = raw as Record<string, unknown>;
  const out: Record<string, string | boolean> = {};

  for (const key of spec.strings) {
    if (key in src && src[key] !== undefined) {
      if (typeof src[key] !== "string") {
        throw new Error(`${key} は文字列で指定してください`);
      }
      if (src[key].length > 2048) {
        throw new Error(`${key} が長すぎます`);
      }
      out[key] = src[key];
    }
  }
  for (const key of spec.booleans) {
    if (key in src && src[key] !== undefined) {
      if (typeof src[key] !== "boolean") {
        throw new Error(`${key} は真偽値で指定してください`);
      }
      out[key] = src[key];
    }
  }
  return out;
}

// 連携設定の保存（M-4 URL 事前検証 + I-6 プロバイダ別ホワイトリスト + H-9 APP_SECRET 厳格化）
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

  let cfg: Record<string, string | boolean>;
  try {
    cfg = sanitizeProviderConfig(provider, body.config ?? {});
    if (
      (provider === "google_calendar" || provider === "outlook_calendar") &&
      typeof cfg.icalUrl === "string" &&
      cfg.icalUrl.trim().length > 0 &&
      !cfg.icalUrl.startsWith("••••")
    ) {
      validateExternalUrl(cfg.icalUrl);
    }
    if ((provider === "outlook_calendar" || provider === "onedrive") && typeof cfg.tenantId === "string") {
      cfg.tenantId = sanitizeTenantId(cfg.tenantId);
    }
    if (provider === "onedrive" && typeof cfg.folderPath === "string") {
      normalizeOneDriveFolderPath(cfg.folderPath);
    }
    if (
      provider === "discord" &&
      typeof cfg.webhookUrl === "string" &&
      cfg.webhookUrl.trim().length > 0 &&
      !cfg.webhookUrl.startsWith("••••")
    ) {
      validateExternalUrl(cfg.webhookUrl, { allowedHosts: DISCORD_ALLOWED_HOSTS });
    }
    if (
      provider === "slack" &&
      typeof cfg.webhookUrl === "string" &&
      cfg.webhookUrl.trim().length > 0 &&
      !cfg.webhookUrl.startsWith("••••")
    ) {
      validateExternalUrl(cfg.webhookUrl, { allowedHosts: SLACK_ALLOWED_HOSTS });
    }
  } catch (err) {
    return c.json(
      { error: "InvalidUrl", message: err instanceof Error ? err.message : "設定値が不正です" },
      400
    );
  }

  // I-6: OAuth アプリ情報（clientId / tenantId）が変更された場合、古いアカウントの refreshToken を自動クリア
  const patchToSave: Record<string, unknown> = { ...cfg };
  if (
    provider === "google_calendar" ||
    provider === "outlook_calendar" ||
    provider === "google_drive" ||
    provider === "onedrive"
  ) {
    const existing = await getIntegration(c.env, provider);
    const existingCfg = existing.config as Record<string, unknown>;
    const clientChanged =
      typeof cfg.clientId === "string" &&
      typeof existingCfg.clientId === "string" &&
      existingCfg.clientId !== "" &&
      cfg.clientId !== existingCfg.clientId;
    const tenantChanged =
      typeof cfg.tenantId === "string" &&
      typeof existingCfg.tenantId === "string" &&
      existingCfg.tenantId !== "" &&
      cfg.tenantId !== existingCfg.tenantId;
    if (clientChanged || tenantChanged) {
      patchToSave.refreshToken = "";
    }
  }

  try {
    await saveIntegration(c.env, provider, Boolean(body.enabled), patchToSave);
  } catch (err) {
    return c.json(
      { error: "SecretError", message: err instanceof Error ? err.message : "暗号化保存に失敗しました" },
      400
    );
  }
  return c.json({ ok: true });
});

// M-2: OAuth 連携の明示的切断（refreshToken を完全削除して無効化）
integrationAdminRoutes.post("/:provider/disconnect", async (c) => {
  const provider = c.req.param("provider");
  if (
    provider !== "google_calendar" &&
    provider !== "outlook_calendar" &&
    provider !== "google_drive" &&
    provider !== "onedrive"
  ) {
    return c.json({ error: "InvalidProvider" }, 400);
  }
  await clearIntegrationOAuthToken(c.env, provider);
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

    if (provider === "outlook_calendar") {
      const result = await syncOutlookCalendar(c.env);
      c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));
      return c.json({ ok: true, message: `${result.synced}件の予定を同期しました (${result.mode})`, result });
    }

    if (provider === "google_drive") {
      const result = await syncGoogleDrivePhotos(c.env);
      c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));
      return c.json({ ok: true, message: `${result.synced}枚の新しい写真を同期しました`, result });
    }

    if (provider === "onedrive") {
      const result = await syncOneDrivePhotos(c.env);
      c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "photos:changed" }));
      return c.json({ ok: true, message: `${result.synced}枚の新しい写真を同期しました`, result });
    }

    const result = await dispatchChatNotifications(
      c.env,
      "checkin",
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

// H-3: Google OAuth 2.0 認可 URL 生成（管理者セッション紐付きランダム state を D1 へ保存）
integrationAdminRoutes.get("/google/oauth-url", async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const target = c.req.query("target") === "google_drive" ? "google_drive" : "google_calendar";
  const saved = await getIntegration(c.env, target);
  if (!saved.config.clientId) {
    return c.json({ error: "NotConfigured", message: "先に Google Client ID / Client Secret を保存してください" }, 400);
  }

  const rawState = generateToken(32);
  const stateHash = await sha256Hex(rawState);
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  const db = getDb(c.env.DB);
  await db.insert(oauthStates).values({
    stateHash,
    userId: principal.user.id,
    provider: target,
    codeVerifier,
    expiresAt,
    usedAt: null,
    createdAt: now.toISOString(),
  });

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
  authUrl.searchParams.set("state", rawState);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  return c.json({ url: authUrl.toString() });
});

// H-3: Google OAuth 2.0 コールバック（管理者認証 + state 照合・原子的1回消費 + PKCE S256）
integrationPublicRoutes.get("/google/callback", async (c) => {
  const principal = c.get("principal");
  if (!principal || principal.kind !== "user" || principal.user.role !== "admin") {
    return c.json({ error: "Forbidden", message: "管理者セッションが必要です" }, 403);
  }

  const code = c.req.query("code");
  const rawState = c.req.query("state");
  if (!code || !rawState) {
    return c.redirect("/admin?tab=integrations&error=oauth_invalid_state");
  }

  const stateHash = await sha256Hex(rawState);
  const nowIso = new Date().toISOString();

  const consumed = await c.env.DB.prepare(
    `UPDATE oauth_states
       SET used_at = ?
     WHERE state_hash = ?
       AND user_id = ?
       AND provider IN ('google_calendar', 'google_drive')
       AND used_at IS NULL
       AND expires_at > ?
     RETURNING provider, code_verifier`
  )
    .bind(nowIso, stateHash, principal.user.id, nowIso)
    .first<{ provider: string; code_verifier: string | null }>();

  if (!consumed || (consumed.provider !== "google_calendar" && consumed.provider !== "google_drive")) {
    return c.redirect("/admin?tab=integrations&error=oauth_state_mismatch");
  }

  const provider = consumed.provider;
  const saved = await getIntegration(c.env, provider);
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
      redirectUri,
      consumed.code_verifier
    );
    if (tokens.refreshToken) {
      await saveIntegration(c.env, provider, true, { refreshToken: tokens.refreshToken });
    }
    return c.redirect(`/admin?tab=integrations&connected=${provider}`);
  } catch {
    return c.redirect("/admin?tab=integrations&error=oauth_exchange_failed");
  }
});

// Microsoft OAuth 2.0 認可 URL 生成（Outlook カレンダー / OneDrive 用・管理者セッション紐付き state 保存）
integrationAdminRoutes.get("/microsoft/oauth-url", async (c) => {
  const principal = c.get("principal")!;
  if (principal.kind !== "user") return c.json({ error: "Forbidden" }, 403);

  const target = c.req.query("target") === "onedrive" ? "onedrive" : "outlook_calendar";
  const saved = await getIntegration(c.env, target);
  if (!saved.config.clientId) {
    return c.json(
      { error: "NotConfigured", message: "先に Microsoft Client ID / Client Secret を保存してください" },
      400
    );
  }

  let tenant: string;
  try {
    tenant = sanitizeTenantId(saved.config.tenantId);
  } catch (err) {
    return c.json({ error: "InvalidTenant", message: err instanceof Error ? err.message : "Invalid Tenant ID" }, 400);
  }

  const rawState = generateToken(32);
  const stateHash = await sha256Hex(rawState);
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  const db = getDb(c.env.DB);
  await db.insert(oauthStates).values({
    stateHash,
    userId: principal.user.id,
    provider: target,
    codeVerifier,
    expiresAt,
    usedAt: null,
    createdAt: now.toISOString(),
  });

  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/api/v1/integrations/microsoft/callback`;
  const scope =
    target === "onedrive"
      ? "offline_access Files.Read"
      : "offline_access Calendars.ReadWrite";

  const authUrl = new URL(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`);
  authUrl.searchParams.set("client_id", saved.config.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("response_mode", "query");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", rawState);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  return c.json({ url: authUrl.toString() });
});

// Microsoft OAuth 2.0 コールバック（管理者認証 + state 原子的1回消費 + PKCE S256）
integrationPublicRoutes.get("/microsoft/callback", async (c) => {
  const principal = c.get("principal");
  if (!principal || principal.kind !== "user" || principal.user.role !== "admin") {
    return c.json({ error: "Forbidden", message: "管理者セッションが必要です" }, 403);
  }

  const code = c.req.query("code");
  const rawState = c.req.query("state");
  if (!code || !rawState) {
    return c.redirect("/admin?tab=integrations&error=oauth_invalid_state");
  }

  const stateHash = await sha256Hex(rawState);
  const nowIso = new Date().toISOString();

  const consumed = await c.env.DB.prepare(
    `UPDATE oauth_states
       SET used_at = ?
     WHERE state_hash = ?
       AND user_id = ?
       AND provider IN ('outlook_calendar', 'onedrive')
       AND used_at IS NULL
       AND expires_at > ?
     RETURNING provider, code_verifier`
  )
    .bind(nowIso, stateHash, principal.user.id, nowIso)
    .first<{ provider: string; code_verifier: string | null }>();

  if (!consumed || (consumed.provider !== "outlook_calendar" && consumed.provider !== "onedrive")) {
    return c.redirect("/admin?tab=integrations&error=oauth_state_mismatch");
  }

  const provider = consumed.provider;
  const saved = await getIntegration(c.env, provider);
  if (!saved.config.clientId || !saved.config.clientSecret) {
    return c.redirect("/admin?tab=integrations&error=missing_client");
  }

  try {
    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/v1/integrations/microsoft/callback`;
    const scope =
      provider === "onedrive"
        ? "offline_access Files.Read"
        : "offline_access Calendars.ReadWrite";
    const tokens = await exchangeMicrosoftAuthCode(
      saved.config.tenantId,
      saved.config.clientId,
      saved.config.clientSecret,
      code,
      redirectUri,
      scope,
      consumed.code_verifier
    );
    if (tokens.refreshToken) {
      await saveIntegration(c.env, provider, true, { refreshToken: tokens.refreshToken });
    }
    return c.redirect(`/admin?tab=integrations&connected=${provider}`);
  } catch {
    return c.redirect("/admin?tab=integrations&error=oauth_exchange_failed");
  }
});
