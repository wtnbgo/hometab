import { eq } from "drizzle-orm";
import type { Env } from "../../env";
import { getDb, integrations } from "../../db";
import { decryptJson, encryptJson } from "../secret-box";

export type IntegrationProviderId =
  | "google_calendar"
  | "google_drive"
  | "discord"
  | "line"
  | "slack";

export interface GoogleCalendarConfig {
  icalUrl?: string;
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
  google_drive: GoogleDriveConfig;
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
}

export function maskSecret(value?: string): string {
  if (!value) return "";
  if (value.length <= 6) return "••••••";
  return `••••••${value.slice(-4)}`;
}
