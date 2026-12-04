const KNOWN_WEAK_SECRETS = new Set([
  "dev-local-secret-please-change-in-production-32chars",
  "hometab-default-dev-secret-please-set-APP_SECRET",
  "REPLACE_WITH_AT_LEAST_32_CHARS_RANDOM_HEX_SECRET",
  "changeme",
  "secret",
]);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function assertValidAppSecret(secret?: string): string {
  const trimmed = secret?.trim() ?? "";
  if (
    trimmed.length < 32 ||
    KNOWN_WEAK_SECRETS.has(trimmed) ||
    trimmed.toUpperCase().startsWith("REPLACE_WITH")
  ) {
    throw new Error(
      "APP_SECRET が未設定または脆弱な既定値です。32文字以上のランダムなシークレットを設定してください。"
    );
  }
  return trimmed;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const validSecret = assertValidAppSecret(secret);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(validSecret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptJson(value: unknown, secret?: string): Promise<string> {
  const key = await deriveAesKey(secret ?? "");
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(ciphertext)}`;
}

export async function decryptJson<T>(encrypted: string | null, secret?: string): Promise<T | null> {
  if (!encrypted) return null;
  const parts = encrypted.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") return null;

  try {
    const key = await deriveAesKey(secret ?? "");
    const iv = base64ToBytes(parts[1]);
    const ciphertext = base64ToBytes(parts[2]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}
