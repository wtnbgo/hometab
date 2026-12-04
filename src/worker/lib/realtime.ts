import type { RealtimeEvent } from "@shared/types";
import type { Env } from "../env";

export async function broadcastEvent(env: Env, event: RealtimeEvent): Promise<void> {
  try {
    const id = env.ROOM_HUB.idFromName("default");
    const stub = env.ROOM_HUB.get(id);
    await stub.fetch("https://room-hub/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch {
    // WebSocket通知失敗でメインAPIを落とさない
  }
}

export async function sendRealtimeToTarget(
  env: Env,
  event: RealtimeEvent,
  targetKind: "device" | "user",
  targetId: string
): Promise<void> {
  try {
    const id = env.ROOM_HUB.idFromName("default");
    const stub = env.ROOM_HUB.get(id);
    await stub.fetch("https://room-hub/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, targetKind, targetId }),
    });
  } catch {
    // ignore
  }
}
