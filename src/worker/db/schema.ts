import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";

export const householdSettings = sqliteTable("household_settings", {
  id: text("id").primaryKey(),
  householdName: text("household_name").notNull(),
  locationName: text("location_name").notNull().default("東京都"),
  lat: real("lat").notNull().default(35.6895),
  lon: real("lon").notNull().default(139.6917),
  timezone: text("timezone").notNull().default("Asia/Tokyo"),
  language: text("language").notNull().default("ja"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  role: text("role").notNull().default("family"),
  passwordHash: text("password_hash").notNull(),
  canCall: integer("can_call").notNull().default(1),
  canAutoAnswer: integer("can_auto_answer").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  email: text("email"),
  role: text("role").notNull().default("family"),
  createdBy: text("created_by"),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
});

export const devices = sqliteTable("devices", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  settingsJson: text("settings_json").notNull(),
  lastSeenAt: text("last_seen_at"),
  lastInteractionAt: text("last_interaction_at"),
  createdAt: text("created_at").notNull(),
});

export const pairingCodes = sqliteTable("pairing_codes", {
  code: text("code").primaryKey(),
  deviceName: text("device_name").notNull(),
  createdBy: text("created_by"),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
});

export const checkins = sqliteTable("checkins", {
  id: text("id").primaryKey(),
  deviceId: text("device_id").notNull(),
  checkinDate: text("checkin_date").notNull(),
  kind: text("kind").notNull().default("morning"),
  note: text("note"),
  createdAt: text("created_at").notNull(),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  senderUserId: text("sender_user_id"),
  senderName: text("sender_name").notNull(),
  source: text("source").notNull().default("app"),
  type: text("type").notNull(),
  audioR2Key: text("audio_r2_key"),
  audioMime: text("audio_mime"),
  audioDurationSec: real("audio_duration_sec"),
  transcriptText: text("transcript_text"),
  transcriptStatus: text("transcript_status").notNull().default("none"),
  readAt: text("read_at"),
  readByDeviceId: text("read_by_device_id"),
  createdAt: text("created_at").notNull(),
});

export const calendarEvents = sqliteTable("calendar_events", {
  id: text("id").primaryKey(),
  externalProvider: text("external_provider"),
  externalId: text("external_id"),
  title: text("title").notNull(),
  description: text("description"),
  startAt: text("start_at").notNull(),
  endAt: text("end_at"),
  allDay: integer("all_day").notNull().default(0),
  color: text("color").notNull().default("#0f766e"),
  createdBy: text("created_by"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const photos = sqliteTable("photos", {
  id: text("id").primaryKey(),
  source: text("source").notNull().default("upload"),
  externalId: text("external_id"),
  r2Key: text("r2_key").notNull(),
  mimeType: text("mime_type").notNull().default("image/jpeg"),
  caption: text("caption"),
  uploadedBy: text("uploaded_by"),
  enabled: integer("enabled").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const apiKeys = sqliteTable("api_keys", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  scopesJson: text("scopes_json").notNull(),
  createdBy: text("created_by"),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

export const integrations = sqliteTable("integrations", {
  provider: text("provider").primaryKey(),
  enabled: integer("enabled").notNull().default(0),
  configEncrypted: text("config_encrypted"),
  updatedAt: text("updated_at").notNull(),
});

export const callLogs = sqliteTable("call_logs", {
  id: text("id").primaryKey(),
  callerType: text("caller_type").notNull(),
  callerId: text("caller_id").notNull(),
  calleeType: text("callee_type").notNull(),
  calleeId: text("callee_id").notNull(),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
});

export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: text("created_at").notNull(),
});

export const oauthStates = sqliteTable("oauth_states", {
  stateHash: text("state_hash").primaryKey(),
  userId: text("user_id").notNull(),
  provider: text("provider").notNull(),
  codeVerifier: text("code_verifier"),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
});

export const webhookEvents = sqliteTable("webhook_events", {
  provider: text("provider").notNull(),
  eventId: text("event_id").notNull(),
  createdAt: text("created_at").notNull(),
});
