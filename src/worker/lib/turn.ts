import type { IceServerConfig } from "@shared/types";
import type { Env } from "../env";

const FALLBACK_STUN_SERVERS: IceServerConfig[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

/**
 * Cloudflare Realtime TURN から一時的な ICE サーバー資格情報を取得する。
 * TURN_KEY_ID / TURN_API_TOKEN 未設定時は無料の Google STUN へフォールバック。
 */
export async function generateIceServers(env: Env): Promise<IceServerConfig[]> {
  if (!env.TURN_KEY_ID || !env.TURN_API_TOKEN) {
    return FALLBACK_STUN_SERVERS;
  }

  try {
    const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.TURN_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl: 3600 }),
    });

    if (!res.ok) {
      return FALLBACK_STUN_SERVERS;
    }

    const data = (await res.json()) as { iceServers?: IceServerConfig | IceServerConfig[] };
    if (!data.iceServers) return FALLBACK_STUN_SERVERS;

    const list = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
    return [...FALLBACK_STUN_SERVERS, ...list];
  } catch {
    return FALLBACK_STUN_SERVERS;
  }
}
