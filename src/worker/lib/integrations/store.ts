import { eq } from "drizzle-orm";
import type { Env } from "../../env";
import { getDb, integrations } from "../../db";
import { decryptJson, encryptJson } from "../secret-box";

export type IntegrationProviderId =
  | "google_calendar"
  | "outlook_calendar"
  | "google_drive"
  | "onedrive"
  | "discord"
  | "line"
  | "slack";

/**
 * 排他関係にあるプロバイダ（片方を有効化すると、もう片方は設定を保持したまま自動で無効化）
 */
export const EXCLUSIVE_COUNTERPART: Partial<Record<IntegrationProviderId, IntegrationProviderId>> = {
  google_calendar: "outlook_calendar",
  outlook_calendar: "google_calendar",
  google_drive: "onedrive",
  onedrive: "google_drive",
};

export interface GoogleCalendarConfig {
  icalUrl?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  calendarId?: string;
}

export interface OutlookCalendarConfig {
  icalUrl?: string;
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  calendarId?: string;
}

export interface GoogleDriveConfig {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  folderId?: string;
}

export interface OneDriveConfig {
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  folderPath?: string;
}

export interface DiscordConfig {
  webhookUrl?: string;
  inboundToken?: string;
  notifyOnCheckin?: boolean;
  notifyOnCall?: boolean;
  notifyOnMessage?: boolean;
  includeMessageBody?: boolean;
}

export interface LineConfig {
  channelAccessToken?: string;
  channelSecret?: string;
  targetId?: string;
  allowedSourceIds?: string;
  notifyOnCheckin?: boolean;
  notifyOnCall?: boolean;
  notifyOnMessage?: boolean;
  includeMessageBody?: boolean;
}

export interface SlackConfig {
  webhookUrl?: string;
  signingSecret?: string;
  allowedChannelIds?: string;
  notifyOnCheckin?: boolean;
  notifyOnCall?: boolean;
  notifyOnMessage?: boolean;
  includeMessageBody?: boolean;
}

export type IntegrationConfigMap = {
  google_calendar: GoogleCalendarConfig;
  outlook_calendar: OutlookCalendarConfig;
  google_drive: GoogleDriveConfig;
  onedrive: OneDriveConfig;
  discord: DiscordConfig;
  line: LineConfig;
  slack: SlackConfig;
};

export async function getIntegration<P extends IntegrationProviderId>(
  env: Env,
  provider: P
): Promise<{ enabled: boolean; config: IntegrationConfigMap[P]; updatedAt: string | null }> {
  const db = getDb(env.DB);
  const row = await db.select().from(integrations).where(eq(integrations.provider, provider)).get();
  if (!row) {
    return { enabled: false, config: {} as IntegrationConfigMap[P], updatedAt: null };
  }
  const config =
    (await decryptJson<IntegrationConfigMap[P]>(row.configEncrypted, env.APP_SECRET)) ??
    ({} as IntegrationConfigMap[P]);
  return {
    enabled: Boolean(row.enabled),
    config,
    updatedAt: row.updatedAt,
  };
}

export async function saveIntegration<P extends IntegrationProviderId>(
  env: Env,
  provider: P,
  enabled: boolean,
  configPatch: Partial<IntegrationConfigMap[P]>
): Promise<void> {
  const current = await getIntegration(env, provider);
  const merged = { ...current.config } as Record<string, unknown>;

  for (const [k, v] of Object.entries(configPatch)) {
    if (typeof v === "string" && v.startsWith("••••")) continue;
    if (v !== undefined) {
      merged[k] = v;
    }
  }

  const encrypted = await encryptJson(merged, env.APP_SECRET);
  const nowIso = new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO integrations (provider, enabled, config_encrypted, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET
         enabled = excluded.enabled,
         config_encrypted = excluded.config_encrypted,
         updated_at = excluded.updated_at`
    ).bind(provider, enabled ? 1 : 0, encrypted, nowIso),
  ];

  // 排他プロバイダ（Google <-> Microsoft）は片方を有効化した際に相手を原子的に無効化（設定値は保持）
  if (enabled) {
    const counterpart = EXCLUSIVE_COUNTERPART[provider];
    if (counterpart) {
      statements.push(
        env.DB.prepare(`UPDATE integrations SET enabled = 0, updated_at = ? WHERE provider = ?`).bind(
          nowIso,
          counterpart
        )
      );
    }
  }

  await env.DB.batch(statements);
}

/**
 * F2/M-2: OAuth トークンローテーション専用の条件付き更新。
 * enabled や排他相手には一切触れず、対象が有効・かつ旧トークンと更新世代が一致する場合のみ上書きする。
 */
export async function rotateIntegrationRefreshToken(
  env: Env,
  provider: "google_calendar" | "outlook_calendar" | "google_drive" | "onedrive",
  expectedOldToken: string,
  newRefreshToken: string
): Promise<boolean> {
  const db = getDb(env.DB);
  const row = await db.select().from(integrations).where(eq(integrations.provider, provider)).get();
  if (!row || !row.enabled) return false;

  const current = await decryptJson<Record<string, unknown>>(row.configEncrypted, env.APP_SECRET);
  if (!current || current.refreshToken !== expectedOldToken) return false;

  const nextConfig = { ...current, refreshToken: newRefreshToken };
  const encrypted = await encryptJson(nextConfig, env.APP_SECRET);
  const nowIso = new Date().toISOString();

  const res = await env.DB.prepare(
    `UPDATE integrations
        SET config_encrypted = ?, updated_at = ?
      WHERE provider = ?
        AND enabled = 1
        AND updated_at = ?`
  )
    .bind(encrypted, nowIso, provider, row.updatedAt)
    .run();

  return (res.meta?.changes ?? 0) === 1;
}

/**
 * OAuth リフレッシュトークンを明示的に破棄し連携を無効化する（切断）
 */
export async function clearIntegrationOAuthToken(
  env: Env,
  provider: "google_calendar" | "outlook_calendar" | "google_drive" | "onedrive"
): Promise<void> {
  const current = await getIntegration(env, provider);
  const next = { ...current.config } as Record<string, unknown>;
  delete next.refreshToken;
  const encrypted = await encryptJson(next, env.APP_SECRET);
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO integrations (provider, enabled, config_encrypted, updated_at)
     VALUES (?, 0, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET
       enabled = 0,
       config_encrypted = excluded.config_encrypted,
       updated_at = excluded.updated_at`
  )
    .bind(provider, encrypted, nowIso)
    .run();
}

export function maskSecret(value?: string): string {
  if (!value) return "";
  if (value.length <= 6) return "••••••";
  return `••••••${value.slice(-4)}`;
}
