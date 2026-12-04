import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { ApiScope } from "@shared/schemas";
import type { AppBindings, Principal } from "../env";
import { apiKeys, devices, getDb, sessions, users } from "../db";
import { sha256Hex } from "./crypto";
import { isTrustedOrigin } from "./security";

export const SESSION_COOKIE_NAME = "hometab_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

export function setSessionCookie(c: Context<AppBindings>, rawToken: string) {
  const url = new URL(c.req.url);
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: !isLocal || url.protocol === "https:",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(c: Context<AppBindings>) {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
}

export async function resolvePrincipal(c: Context<AppBindings>): Promise<Principal | null> {
  const db = getDb(c.env.DB);
  const nowIso = new Date().toISOString();

  // 1. Authorization: Bearer ht_live_... (External / AI Agent API Key)
  const authHeader = c.req.header("Authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const rawKey = authHeader.slice(7).trim();
    if (rawKey.length > 0) {
      const keyHash = await sha256Hex(rawKey);
      const row = await db
        .select()
        .from(apiKeys)
        .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
        .get();
      if (row) {
        c.executionCtx.waitUntil(
          db.update(apiKeys).set({ lastUsedAt: nowIso }).where(eq(apiKeys.id, row.id)).run()
        );
        let scopes: ApiScope[] = [];
        try {
          scopes = JSON.parse(row.scopesJson);
        } catch {
          scopes = [];
        }
        return {
          kind: "apikey",
          apiKey: { id: row.id, name: row.name, scopes },
        };
      }
      return null;
    }
  }

  // 2. Device Token (Header only — URL クエリ受付は M-2 対策で廃止)
  let rawDeviceToken: string | null = null;
  if (authHeader.startsWith("Device ")) {
    rawDeviceToken = authHeader.slice(7).trim();
  } else if (c.req.header("X-Device-Token")) {
    rawDeviceToken = c.req.header("X-Device-Token")!.trim();
  }

  if (rawDeviceToken) {
    const tokenHash = await sha256Hex(rawDeviceToken);
    const dev = await db.select().from(devices).where(eq(devices.tokenHash, tokenHash)).get();
    if (dev) {
      return {
        kind: "device",
        device: { id: dev.id, name: dev.name },
      };
    }
    return null;
  }

  // 3. Session Cookie (Family / Admin user)
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME);
  if (sessionToken) {
    const tokenHash = await sha256Hex(sessionToken);
    const row = await db
      .select({
        sessionId: sessions.id,
        userId: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        canCall: users.canCall,
        canAutoAnswer: users.canAutoAnswer,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, nowIso)))
      .get();

    if (row) {
      return {
        kind: "user",
        user: {
          id: row.userId,
          sessionId: row.sessionId,
          email: row.email,
          name: row.name,
          role: row.role === "admin" ? "admin" : "family",
          canCall: Boolean(row.canCall),
          canAutoAnswer: Boolean(row.canAutoAnswer),
        },
      };
    }
  }

  return null;
}

export const attachPrincipal: MiddlewareHandler<AppBindings> = async (c, next) => {
  const principal = await resolvePrincipal(c);
  c.set("principal", principal);
  await next();
};

/**
 * Cookie 認証による変更系リクエスト（POST/PUT/PATCH/DELETE）に対し、
 * Origin / Referer が同一オリジンまたは明示許可オリジンであることを検証する（H-5 CSRF 対策）。
 */
export const enforceCsrfOrigin: MiddlewareHandler<AppBindings> = async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }
  // Webhook は外部サービスからの POST であり Cookie 認証を使わないため対象外
  if (c.req.path.startsWith("/api/v1/webhooks/")) {
    return next();
  }
  const hasCookie = Boolean(getCookie(c, SESSION_COOKIE_NAME));
  const hasExplicitHeaderAuth =
    Boolean(c.req.header("Authorization")) || Boolean(c.req.header("X-Device-Token"));

  if (hasCookie && !hasExplicitHeaderAuth) {
    const originHeader = c.req.header("Origin");
    const refererHeader = c.req.header("Referer");
    let candidateOrigin = originHeader;
    if (!candidateOrigin && refererHeader) {
      try {
        candidateOrigin = new URL(refererHeader).origin;
      } catch {
        candidateOrigin = undefined;
      }
    }

    if (!isTrustedOrigin(candidateOrigin, c.req.url, c.env.ALLOWED_ORIGINS)) {
      return c.json({ error: "CsrfForbidden", message: "不正な送信元オリジンです" }, 403);
    }
  }

  return next();
};

export interface AuthRequirement {
  allowUser?: boolean;
  adminOnly?: boolean;
  allowDevice?: boolean;
  apiScope?: ApiScope;
}

export function requireAuth(req: AuthRequirement): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const principal = c.get("principal");
    if (!principal) {
      return c.json({ error: "Unauthorized", message: "認証が必要です" }, 401);
    }

    if (principal.kind === "user") {
      if (req.adminOnly && principal.user.role !== "admin") {
        return c.json({ error: "Forbidden", message: "管理者権限が必要です" }, 403);
      }
      if (req.allowUser || req.adminOnly) {
        return next();
      }
      return c.json({ error: "Forbidden", message: "アクセス権限がありません" }, 403);
    }

    if (principal.kind === "device") {
      if (req.allowDevice) {
        return next();
      }
      return c.json({ error: "Forbidden", message: "端末トークンではアクセスできません" }, 403);
    }

    if (principal.kind === "apikey") {
      if (req.apiScope && principal.apiKey.scopes.includes(req.apiScope)) {
        return next();
      }
      return c.json(
        { error: "Forbidden", message: `必要なスコープ (${req.apiScope ?? "none"}) が不足しています` },
        403
      );
    }

    return c.json({ error: "Unauthorized" }, 401);
  };
}
