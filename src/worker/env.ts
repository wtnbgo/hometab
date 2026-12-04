import type { ApiScope } from "@shared/schemas";

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  AI?: Ai;
  ROOM_HUB: DurableObjectNamespace;
  APP_NAME?: string;
  TIMEZONE?: string;
  APP_SECRET?: string;
  SETUP_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  TURN_KEY_ID?: string;
  TURN_API_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface AuthUser {
  id: string;
  sessionId: string;
  email: string;
  name: string;
  role: "admin" | "family";
  canCall: boolean;
  canAutoAnswer: boolean;
}

export interface AuthDevice {
  id: string;
  name: string;
}

export interface AuthApiKey {
  id: string;
  name: string;
  scopes: ApiScope[];
}

export type Principal =
  | { kind: "user"; user: AuthUser }
  | { kind: "device"; device: AuthDevice }
  | { kind: "apikey"; apiKey: AuthApiKey };

export interface AppVariables {
  principal: Principal | null;
}

export interface AppBindings {
  Bindings: Env;
  Variables: AppVariables;
}
