import { useEffect } from "react";

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

/**
 * キオスク画面でスリープを抑止する Screen Wake Lock API フック
 */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }

    let sentinel: WakeLockSentinelLike | null = null;
    let disposed = false;

    const acquire = async () => {
      if (disposed || document.visibilityState !== "visible") return;
      try {
        const nav = navigator as unknown as { wakeLock: { request(type: "screen"): Promise<WakeLockSentinelLike> } };
        sentinel = await nav.wakeLock.request("screen");
      } catch {
        // ブラウザの省電力設定や権限で拒否される場合は無視
      }
    };

    acquire();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        acquire();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      sentinel?.release().catch(() => undefined);
    };
  }, [enabled]);
}
