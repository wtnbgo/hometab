import { z } from "zod";

export const API_SCOPES = [
  "dashboard:read",
  "device:read",
  "messages:read",
  "messages:write",
  "calendar:read",
  "calendar:write",
  "photos:read",
  "photos:write",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const KioskSettingsSchema = z.object({
  slideshowEnabled: z.boolean().default(true),
  slideshowIntervalSec: z.number().int().min(5).max(300).default(15),
  photoFrameIdleSec: z.number().int().min(0).max(3600).default(180),
  nightModeEnabled: z.boolean().default(true),
  nightStartHour: z.number().int().min(0).max(23).default(22),
  nightEndHour: z.number().int().min(0).max(23).default(6),
  nightDimOpacity: z.number().min(0.4).max(0.95).default(0.88),
  morningCheckinEnabled: z.boolean().default(true),
  morningStartHour: z.number().int().min(0).max(23).default(5),
  morningEndHour: z.number().int().min(0).max(23).default(12),
  autoPlayVoiceMessages: z.boolean().default(true),
  autoReadTextMessages: z.boolean().default(true),
  quietDuringNight: z.boolean().default(true),
  allowAutoAnswer: z.boolean().default(false),
  autoAnswerQuietDuringNight: z.boolean().default(true),
});

export type KioskSettings = z.infer<typeof KioskSettingsSchema>;

export const DEFAULT_KIOSK_SETTINGS: KioskSettings = KioskSettingsSchema.parse({});

export const APP_LANGUAGES = ["ja", "en"] as const;
export type AppLanguage = (typeof APP_LANGUAGES)[number];

const noControlChars = (v: string) => !/[\u0000-\u001f\u007f]/.test(v);

export const SetupSchema = z.object({
  householdName: z.string().trim().min(1).max(80).refine(noControlChars, "制御文字は使用できません"),
  locationName: z.string().trim().min(1).max(80).default("東京都"),
  lat: z.number().min(-90).max(90).default(35.6895),
  lon: z.number().min(-180).max(180).default(139.6917),
  language: z.enum(APP_LANGUAGES).default("ja"),
  adminName: z.string().trim().min(1).max(60).refine(noControlChars, "制御文字は使用できません"),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8).max(128),
  setupToken: z.string().max(256).optional(),
});

export const LoginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

export const UpdateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "お名前を入力してください")
    .max(60, "60文字以内で入力してください")
    .refine(noControlChars, "制御文字は使用できません"),
});

export const RegisterInviteSchema = z.object({
  token: z.string().min(6),
  name: z.string().trim().min(1).max(60).refine(noControlChars, "制御文字は使用できません"),
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const CreatePairingCodeSchema = z.object({
  deviceName: z.string().min(1).max(80).default("実家のタブレット"),
});

export const ClaimPairingCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "6桁の数字を入力してください"),
});

export const CreateTextMessageSchema = z.object({
  text: z.string().min(1).max(2000),
  senderName: z.string().min(1).max(60).optional(),
});

export const UpdatePhotoSchema = z.object({
  caption: z.string().max(120).nullable().optional(),
  enabled: z.boolean().optional(),
});

export const CreateCalendarEventSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().max(2000).optional().nullable(),
  startAt: z.string().min(10),
  endAt: z.string().min(10).optional().nullable(),
  allDay: z.boolean().optional().default(false),
  color: z.string().max(20).optional().default("#0f766e"),
});

export const UpdateCalendarEventSchema = CreateCalendarEventSchema.partial();

export const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(z.enum(API_SCOPES)).min(1),
});

function isValidTimeZone(tz: string): boolean {
  if (tz === "UTC") return true;
  if (typeof Intl.supportedValuesOf === "function") {
    try {
      return Intl.supportedValuesOf("timeZone").includes(tz);
    } catch {
      // fallback
    }
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.includes("/");
  } catch {
    return false;
  }
}

export const UpdateHouseholdSchema = z.object({
  householdName: z.string().min(1).max(80).optional(),
  locationName: z.string().min(1).max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  timezone: z.string().min(1).max(60).refine(isValidTimeZone, "有効な IANA タイムゾーン（例: Asia/Tokyo）を指定してください").optional(),
  language: z.enum(APP_LANGUAGES).optional(),
});

export const CreateCheckinSchema = z.object({
  kind: z.enum(["morning", "manual"]).default("morning"),
  note: z.string().max(200).optional(),
});
