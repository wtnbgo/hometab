import { timingSafeEqualStr } from "./crypto";

/**
 * 許可された画像フォーマット（SVG/HTML を完全拒否し、実データのマジックバイトで判定）
 */
export function detectSafeImageFormat(
  buffer: ArrayBuffer | Uint8Array
): { mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; ext: "jpg" | "png" | "webp" | "gif" } | null {
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (b.length < 12) return null;

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  // WEBP: RIFF....WEBP
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  // GIF87a / GIF89a
  if (
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  ) {
    return { mime: "image/gif", ext: "gif" };
  }
  return null;
}

/**
 * 許可された音声フォーマット（HTML/スクリプトを完全拒否し、マジックバイトで判定）
 */
export function detectSafeAudioFormat(
  buffer: ArrayBuffer | Uint8Array
): { mime: "audio/webm" | "audio/ogg" | "audio/mp4" | "audio/wav" | "audio/mpeg"; ext: "webm" | "ogg" | "m4a" | "wav" | "mp3" } | null {
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (b.length < 12) return null;

  // WebM / Matroska (EBML): 1A 45 DF A3
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    return { mime: "audio/webm", ext: "webm" };
  }
  // Ogg: OggS
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) {
    return { mime: "audio/ogg", ext: "ogg" };
  }
  // MP4 / M4A: ....ftyp
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    return { mime: "audio/mp4", ext: "m4a" };
  }
  // WAV: RIFF....WAVE
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x41 &&
    b[10] === 0x56 &&
    b[11] === 0x45
  ) {
    return { mime: "audio/wav", ext: "wav" };
  }
  // MP3: ID3 or MPEG frame sync
  if (
    (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
  ) {
    return { mime: "audio/mpeg", ext: "mp3" };
  }
  return null;
}

function isPrivateIpv4(a: number, b: number, c: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/**
 * プライベートIP / ループバック / 危険なホスト名かどうかを判定（SSRF 対策・L-5 強化）
 */
function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) {
    return true;
  }

  // IPv4 check
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    return isPrivateIpv4(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]));
  }

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (h.startsWith("::ffff:")) {
    const tail = h.slice(7);
    const mappedDot = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (mappedDot) {
      return isPrivateIpv4(Number(mappedDot[1]), Number(mappedDot[2]), Number(mappedDot[3]));
    }
    const mappedHex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPrivateIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
    }
    return true;
  }

  // IPv6 loopback / unspecified / unique local / link-local / multicast
  if (
    h === "::1" ||
    h === "::" ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80:") ||
    h.startsWith("ff")
  ) {
    return true;
  }

  return false;
}

export interface ExternalUrlPolicy {
  allowedHosts?: string[];
  allowedHostSuffixes?: string[];
}

export function validateExternalUrl(raw: string, policy: ExternalUrlPolicy = {}): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("不正な URL 形式です");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("外部 URL は https:// のみ許可されています");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL に認証情報を含めることはできません");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("標準 HTTPS ポート (443) 以外は許可されていません");
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error("プライベートまたは内部ネットワーク向け URL は指定できません");
  }

  const host = parsed.hostname.toLowerCase();
  if (policy.allowedHosts && policy.allowedHosts.length > 0) {
    if (!policy.allowedHosts.includes(host)) {
      throw new Error(`許可されていないホストです: ${host}`);
    }
  }
  if (policy.allowedHostSuffixes && policy.allowedHostSuffixes.length > 0) {
    if (!policy.allowedHostSuffixes.some((s) => host === s || host.endsWith(`.${s}`))) {
      throw new Error(`許可されていないドメインです: ${host}`);
    }
  }

  return parsed;
}

export async function readResponseBytesWithLimit(
  res: Response,
  maxBytes: number,
  timeoutMs = 15_000
): Promise<ArrayBuffer> {
  const cl = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new Error(`レスポンスサイズが上限 (${maxBytes} bytes) を超えています`);
  }
  if (!res.body) return new ArrayBuffer(0);

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;

  try {
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        await reader.cancel().catch(() => undefined);
        throw new Error("外部レスポンスの読み取りがタイムアウトしました");
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      const readPromise = reader.read();
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("外部レスポンスの読み取りがタイムアウトしました"));
          void reader.cancel().catch(() => undefined);
        }, remainingMs);
      });
      const { done, value } = await Promise.race([readPromise, timeoutPromise]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
      if (timedOut) {
        throw new Error("外部レスポンスの読み取りがタイムアウトしました");
      }
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`レスポンスサイズが上限 (${maxBytes} bytes) を超えています`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export async function readRequestTextWithLimit(req: Request, maxBytes: number): Promise<string> {
  const cl = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new Error("PayloadTooLarge");
  }
  if (!req.body) return "";

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("PayloadTooLarge");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function fetchSafeExternal(
  rawUrl: string,
  init: RequestInit = {},
  policy: ExternalUrlPolicy = {},
  timeoutMs = 10_000
): Promise<Response> {
  const validated = validateExternalUrl(rawUrl, policy);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Workers の互換フラグに依存せず SSRF リダイレクトを確実に遮断するため manual で受けて 3xx を拒否
    const res = await fetch(validated.toString(), {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      throw new Error("外部リクエストのリダイレクトは許可されていません");
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 対象メディアファイル限定の短命署名（HMAC-SHA256）を生成・検証する。
 * URL クエリに無期限の device_token を露出させないための仕組み。
 */
let processEphemeralKey: string | null = null;

function getProcessEphemeralKey(): string {
  if (!processEphemeralKey) {
    processEphemeralKey = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  }
  return processEphemeralKey;
}

export function isLocalRequestUrl(requestUrl: string): boolean {
  try {
    const host = new URL(requestUrl).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

async function hmacSignMedia(secret: string, r2Key: string, exp: number): Promise<string> {
  const trimmed = secret.trim();
  const keyMaterial =
    trimmed.length >= 32 && !trimmed.toUpperCase().startsWith("REPLACE_WITH")
      ? trimmed
      : getProcessEphemeralKey();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`media-sig:${keyMaterial}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${r2Key}:${exp}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildSignedMediaUrl(
  r2Key: string,
  appSecret?: string,
  ttlSec = 1800
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = await hmacSignMedia(appSecret ?? "", r2Key, exp);
  return `/api/v1/media/${r2Key}?exp=${exp}&sig=${sig}`;
}

export async function verifySignedMediaQuery(
  r2Key: string,
  expRaw: string | undefined,
  sigRaw: string | undefined,
  appSecret?: string
): Promise<boolean> {
  if (!expRaw || !sigRaw) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = await hmacSignMedia(appSecret ?? "", r2Key, exp);
  return timingSafeEqualStr(expected, sigRaw);
}

/**
 * CORS / CSRF / WebSocket 共通の Origin 厳格検証
 */
export function getAllowedOrigins(requestUrl: string, allowedOriginsEnv?: string): Set<string> {
  const set = new Set<string>([new URL(requestUrl).origin]);
  if (allowedOriginsEnv) {
    for (const part of allowedOriginsEnv.split(",")) {
      const trimmed = part.trim();
      if (trimmed) {
        try {
          set.add(new URL(trimmed).origin);
        } catch {
          // ignore malformed origin
        }
      }
    }
  }
  return set;
}

export function isTrustedOrigin(
  originHeader: string | undefined,
  requestUrl: string,
  allowedOriginsEnv?: string
): boolean {
  if (!originHeader) return false;
  const allowed = getAllowedOrigins(requestUrl, allowedOriginsEnv);
  return allowed.has(originHeader);
}
