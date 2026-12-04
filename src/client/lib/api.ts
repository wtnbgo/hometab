const DEVICE_TOKEN_KEY = "hometab_device_token";

export function getStoredDeviceToken(): string | null {
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredDeviceToken(token: string | null) {
  try {
    if (token) {
      localStorage.setItem(DEVICE_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(DEVICE_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * M-2: サーバ側が短命署名付き URL (?exp=...&sig=...) を発行するため、
 * クライアント側で長期 device_token を URL クエリへ付与しない。
 */
export function withDeviceMediaUrl(url: string | null): string | null {
  return url;
}

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions extends RequestInit {
  useDeviceToken?: boolean;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { useDeviceToken = false, headers: initHeaders, ...rest } = options;
  const headers = new Headers(initHeaders);

  if (useDeviceToken) {
    const token = getStoredDeviceToken();
    if (token) {
      headers.set("X-Device-Token", token);
    }
  }

  if (rest.body && !(rest.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    credentials: "include",
    headers,
    ...rest,
  });

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => null);

  if (!res.ok) {
    const msg =
      (data && typeof data === "object" && "message" in data && typeof data.message === "string"
        ? data.message
        : null) || `リクエストに失敗しました (${res.status})`;
    throw new ApiError(res.status, msg, data);
  }

  return data as T;
}
