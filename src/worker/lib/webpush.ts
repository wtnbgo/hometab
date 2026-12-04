import { eq } from "drizzle-orm";
import type { Env } from "../env";
import { getDb, pushSubscriptions } from "../db";
import { fetchSafeExternal } from "./security";

const PUSH_ALLOWED_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
];

function base64UrlEncode(input: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < input.length; i++) {
    binary += String.fromCharCode(input[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function createVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64: string,
  privateKeyB64: string
): Promise<string> {
  const pubRaw = base64UrlDecode(publicKeyB64);
  if (pubRaw.length !== 65 || pubRaw[0] !== 4) {
    throw new Error("Invalid VAPID public key");
  }
  const x = base64UrlEncode(pubRaw.subarray(1, 33));
  const y = base64UrlEncode(pubRaw.subarray(33, 65));

  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x,
      y,
      d: privateKeyB64,
      ext: true,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  const enc = new TextEncoder();
  const header = base64UrlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const payload = base64UrlEncode(enc.encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const unsigned = `${header}.${payload}`;

  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    enc.encode(unsigned)
  );

  return `${unsigned}.${base64UrlEncode(new Uint8Array(sig))}`;
}

/**
 * 指定ユーザー（または全登録家族）へ Web Push 通知を送信する。
 * VAPID 環境変数が未設定の場合は安全にスキップする。
 */
export async function sendWebPushToUser(
  env: Env,
  userId: string | null,
  _payload: { title: string; body: string; url: string }
): Promise<{ sent: number; failed: number }> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { sent: 0, failed: 0 };
  }

  const db = getDb(env.DB);
  const subs = userId
    ? await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all()
    : await db.select().from(pushSubscriptions).all();

  if (subs.length === 0) return { sent: 0, failed: 0 };

  const subject = env.VAPID_SUBJECT || "mailto:admin@hometab.local";
  let sent = 0;
  let failed = 0;

  for (const sub of subs) {
    try {
      const endpointUrl = new URL(sub.endpoint);
      const jwt = await createVapidJwt(
        endpointUrl.origin,
        subject,
        env.VAPID_PUBLIC_KEY,
        env.VAPID_PRIVATE_KEY
      );

      // RFC 8292 VAPID 認証付きウェイクアッププッシュ（sw.js 側で空データ時にも通知表示）
      const res = await fetchSafeExternal(
        sub.endpoint,
        {
          method: "POST",
          headers: {
            TTL: "60",
            Urgency: "high",
            Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          },
        },
        { allowedHostSuffixes: PUSH_ALLOWED_SUFFIXES },
        8000
      );

      if (res.status === 404 || res.status === 410) {
        // 失効した購読を自動削除
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)).run();
        failed++;
      } else if (res.ok) {
        sent++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }

  return { sent, failed };
}
