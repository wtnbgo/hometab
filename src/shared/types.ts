import type { ApiScope, AppLanguage, KioskSettings } from "./schemas";

export interface HouseholdInfo {
  id: string;
  householdName: string;
  locationName: string;
  lat: number;
  lon: number;
  timezone: string;
  language: AppLanguage;
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: "admin" | "family";
  canCall: boolean;
  canAutoAnswer: boolean;
  createdAt: string;
}

export interface DeviceSummary {
  id: string;
  name: string;
  settings: KioskSettings;
  lastSeenAt: string | null;
  lastInteractionAt: string | null;
  online: boolean;
  todayCheckin: CheckinRecord | null;
  createdAt: string;
}

export interface CheckinRecord {
  id: string;
  deviceId: string;
  checkinDate: string;
  kind: "morning" | "manual";
  note: string | null;
  createdAt: string;
}

export interface MessageItem {
  id: string;
  senderUserId: string | null;
  senderName: string;
  source: "app" | "api" | "line" | "discord" | "slack";
  type: "audio" | "text";
  audioUrl: string | null;
  audioMime: string | null;
  audioDurationSec: number | null;
  transcriptText: string | null;
  transcriptStatus: "none" | "pending" | "done" | "failed";
  readAt: string | null;
  readByDeviceId: string | null;
  createdAt: string;
}

export interface CalendarEventItem {
  id: string;
  externalProvider: string | null;
  externalId: string | null;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  color: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhotoItem {
  id: string;
  source: "upload" | "gdrive" | "gphoto";
  url: string;
  caption: string | null;
  uploadedBy: string | null;
  enabled: boolean;
  createdAt: string;
}

export interface WeatherForecastDay {
  date: string;
  weatherCode: number;
  label: string;
  icon: string;
  tempMax: number;
  tempMin: number;
  precipProbability: number;
}

export interface WeatherData {
  locationName: string;
  fetchedAt: string;
  current: {
    temperature: number;
    weatherCode: number;
    label: string;
    icon: string;
    windSpeed: number;
  };
  advice: string;
  daily: WeatherForecastDay[];
}

export interface DashboardPayload {
  household: HouseholdInfo;
  device: DeviceSummary | null;
  weather: WeatherData | null;
  events: CalendarEventItem[];
  messages: MessageItem[];
  photos: PhotoItem[];
  contacts: Pick<UserSummary, "id" | "name" | "avatarUrl" | "canCall">[];
  serverTime: string;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface CallSessionInfo {
  callId: string;
  callerKind: "user" | "device";
  callerId: string;
  callerName: string;
  calleeKind: "user" | "device";
  calleeId: string;
  calleeName: string;
  autoAnswer: boolean;
  iceServers: IceServerConfig[];
  startedAt: string;
}

export interface CallLogItem {
  id: string;
  callerType: string;
  callerId: string;
  calleeType: string;
  calleeId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
}

export type RealtimeEvent =
  | { type: "message:new"; message: MessageItem }
  | { type: "message:read"; messageId: string; readAt: string }
  | { type: "checkin:new"; checkin: CheckinRecord }
  | { type: "calendar:changed" }
  | { type: "photos:changed" }
  | { type: "device:settings"; deviceId: string; settings: KioskSettings }
  | { type: "presence:update"; deviceId: string; online: boolean; lastSeenAt: string }
  | { type: "call:ring"; call: CallSessionInfo }
  | { type: "call:accept"; callId: string; acceptorKind: "user" | "device"; acceptorId: string }
  | { type: "call:reject"; callId: string; reason?: string }
  | { type: "call:hangup"; callId: string }
  | {
      type: "call:signal";
      callId: string;
      fromKind: "user" | "device";
      fromId: string;
      targetKind?: "user" | "device";
      targetId?: string;
      signal:
        | { kind: "offer"; sdp: string }
        | { kind: "answer"; sdp: string }
        | { kind: "ice"; candidate: Record<string, unknown> };
    }
  | { type: "pong"; ts: number };
