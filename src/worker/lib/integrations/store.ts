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
  const db = getDb(env.DB);
  const existing = await db.select().from(integrations).where(eq(integrations.provider, provider)).get();

  if (existing) {
    await db
      .update(integrations)
      .set({ enabled: enabled ? 1 : 0, configEncrypted: encrypted, updatedAt: nowIso })
      .where(eq(integrations.provider, provider))
      .run();
  } else {
    await db.insert(integrations).values({
      provider,
      enabled: enabled ? 1 : 0,
      configEncrypted: encrypted,
      updatedAt: nowIso,
    });
  }

  // 排他プロバイダ（Google <-> Microsoft）は片方を有効化した際に相手を自動無効化（設定値は保持）
  if (enabled) {
    const counterpart = EXCLUSIVE_COUNTERPART[provider];
    if (counterpart) {
      await db
        .update(integrations)
        .set({ enabled: 0, updatedAt: nowIso })
        .where(eq(integrations.provider, counterpart))
        .run();
    }
  }
}

export function maskSecret(value?: string): string {
  if (!value) return "";
  if (value.length <= 6) return "••••••";
  return `••••••${value.slice(-4)}`;
}
