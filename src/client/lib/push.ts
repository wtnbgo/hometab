import { apiFetch } from "./api";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeWebPush(): Promise<{ ok: boolean; message: string }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { ok: false, message: "このブラウザは Web Push 通知に対応していません（iPhone はホーム画面に追加して開いてください）" };
  }

  const keyInfo = await apiFetch<{ enabled: boolean; publicKey: string | null }>("/api/v1/push/vapid-public-key");
  if (!keyInfo.enabled || !keyInfo.publicKey) {
    return {
      ok: false,
      message: "サーバ側に VAPID キーが設定されていません（Discord / LINE 通知を併用できます）",
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, message: "通知の許可が拒否されました" };
  }

  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey) as unknown as BufferSource,
  });

  const json = sub.toJSON();
  await apiFetch("/api/v1/push/subscribe", {
    method: "POST",
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: json.keys,
    }),
  });

  return { ok: true, message: "着信プッシュ通知を有効にしました！" };
}

/**
 * L-12: ログアウト時に共用端末へ着信通知が残らないよう Push 購読を解除する。
 */
export async function unsubscribeWebPush(): Promise<void> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => undefined);
    await apiFetch("/api/v1/push/subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    }).catch(() => undefined);
  } catch {
    // ignore
  }
}
