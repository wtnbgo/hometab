import { Hono } from "hono";
import type { MessageItem } from "@shared/types";
import type { AppBindings } from "../env";
import { getDb, messages } from "../db";
import { generateId, timingSafeEqualStr } from "../lib/crypto";
import { transcribeAudio } from "../lib/transcribe";
import { broadcastEvent } from "../lib/realtime";
import { getIntegration } from "../lib/integrations/store";
import { verifyLineSignature, verifySlackSignature } from "../lib/integrations/chat";
import {
  buildSignedMediaUrl,
  detectSafeAudioFormat,
  fetchSafeExternal,
  readRequestTextWithLimit,
  readResponseBytesWithLimit,
} from "../lib/security";

export const webhookRoutes = new Hono<AppBindings>();

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024; // 256KB
const MAX_LINE_AUDIO_BYTES = 15 * 1024 * 1024; // 15MB

function parseAllowList(raw?: string): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed) set.add(trimmed);
  }
  return set;
}

async function claimWebhookEventOnce(
  db: D1Database,
  provider: string,
  eventId: string
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO webhook_events (provider, event_id, created_at) VALUES (?, ?, ?)`
    )
    .bind(provider, eventId, new Date().toISOString())
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

async function saveInboundTextMessage(
  env: AppBindings["Bindings"],
  source: "line" | "discord" | "slack",
  senderName: string,
  text: string
): Promise<MessageItem> {
  const db = getDb(env.DB);
  const nowIso = new Date().toISOString();
  const id = generateId("msg");
  const safeText = text.slice(0, 2000);
  await db.insert(messages).values({
    id,
    senderUserId: null,
    senderName: senderName.slice(0, 60),
    source,
    type: "text",
    audioR2Key: null,
    audioMime: null,
    audioDurationSec: null,
    transcriptText: safeText,
    transcriptStatus: "done",
    readAt: null,
    readByDeviceId: null,
    createdAt: nowIso,
  });

  const item: MessageItem = {
    id,
    senderUserId: null,
    senderName: senderName.slice(0, 60),
    source,
    type: "text",
    audioUrl: null,
    audioMime: null,
    audioDurationSec: null,
    transcriptText: safeText,
    transcriptStatus: "done",
    readAt: null,
    readByDeviceId: null,
    createdAt: nowIso,
  };
  await broadcastEvent(env, { type: "message:new", message: item });
  return item;
}

// LINE Messaging API Webhook（M-5: 署名優先・重複排除 / H-8: 許可送信元チェック / H-2: 音声実バイト検証）
webhookRoutes.post("/line", async (c) => {
  const line = await getIntegration(c.env, "line");
  if (!line.enabled || !line.config.channelSecret) {
    return c.json({ ok: true, ignored: true });
  }

  let rawBody: string;
  try {
    rawBody = await readRequestTextWithLimit(c.req.raw, MAX_WEBHOOK_BODY_BYTES);
  } catch {
    return c.json({ error: "PayloadTooLarge" }, 413);
  }

  const sig = c.req.header("x-line-signature") ?? "";
  const valid = await verifyLineSignature(rawBody, sig, line.config.channelSecret);
  if (!valid) {
    return c.json({ error: "InvalidSignature" }, 401);
  }

  let payload: {
    events?: Array<{
      type?: unknown;
      webhookEventId?: unknown;
      source?: { userId?: unknown; groupId?: unknown; roomId?: unknown };
      message?: { id?: unknown; type?: unknown; text?: unknown; duration?: unknown };
    }>;
  };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "InvalidJson" }, 400);
  }

  // H-8: 許可送信元 ID リスト（未設定時は targetId のみ許可、両方未設定なら安全のため拒否）
  const allowedSources = parseAllowList(line.config.allowedSourceIds);
  if (allowedSources.size === 0 && line.config.targetId?.trim()) {
    allowedSources.add(line.config.targetId.trim());
  }
  if (allowedSources.size === 0) {
    return c.json({ ok: true, ignored: "no_allowed_sources" });
  }

  for (const ev of Array.isArray(payload?.events) ? payload.events : []) {
    if (ev?.type !== "message" || !ev.message || typeof ev.message.id !== "string") continue;

    // H-8: 送信元 user / group / room のいずれかが許可リストに含まれること
    const srcIds = [ev.source?.userId, ev.source?.groupId, ev.source?.roomId].filter(
      (v): v is string => typeof v === "string" && v.length > 0
    );
    if (!srcIds.some((id) => allowedSources.has(id))) {
      continue;
    }

    // M-5: 再送イベントの重複排除
    const dedupId =
      typeof ev.webhookEventId === "string" && ev.webhookEventId
        ? ev.webhookEventId
        : ev.message.id;
    const isNew = await claimWebhookEventOnce(c.env.DB, "line", dedupId);
    if (!isNew) continue;

    if (ev.message.type === "text" && typeof ev.message.text === "string" && ev.message.text.trim()) {
      await saveInboundTextMessage(c.env, "line", "LINEからの伝言", ev.message.text.trim());
    } else if (ev.message.type === "audio" && line.config.channelAccessToken) {
      try {
        const mediaRes = await fetchSafeExternal(
          `https://api-data.line.me/v2/bot/message/${encodeURIComponent(ev.message.id)}/content`,
          { headers: { Authorization: `Bearer ${line.config.channelAccessToken}` } },
          { allowedHosts: ["api-data.line.me"] },
          15_000
        );
        if (!mediaRes.ok) continue;
        const audioBuffer = await readResponseBytesWithLimit(mediaRes, MAX_LINE_AUDIO_BYTES);
        const detected = detectSafeAudioFormat(audioBuffer);
        if (!detected) continue;

        const msgId = generateId("msg");
        const r2Key = `audio/${msgId}.${detected.ext}`;
        await c.env.MEDIA_BUCKET.put(r2Key, audioBuffer, {
          httpMetadata: { contentType: detected.mime },
        });
        const transcription = await transcribeAudio(c.env, audioBuffer, null);
        const nowIso = new Date().toISOString();
        const durationSec = typeof ev.message.duration === "number" ? ev.message.duration / 1000 : null;
        const db = getDb(c.env.DB);
        await db.insert(messages).values({
          id: msgId,
          senderUserId: null,
          senderName: "LINE音声伝言",
          source: "line",
          type: "audio",
          audioR2Key: r2Key,
          audioMime: detected.mime,
          audioDurationSec: durationSec,
          transcriptText: transcription.text,
          transcriptStatus: transcription.status,
          readAt: null,
          readByDeviceId: null,
          createdAt: nowIso,
        });
        const signedAudioUrl = await buildSignedMediaUrl(r2Key, c.env.APP_SECRET);
        await broadcastEvent(c.env, {
          type: "message:new",
          message: {
            id: msgId,
            senderUserId: null,
            senderName: "LINE音声伝言",
            source: "line",
            type: "audio",
            audioUrl: signedAudioUrl,
            audioMime: detected.mime,
            audioDurationSec: durationSec,
            transcriptText: transcription.text,
            transcriptStatus: transcription.status,
            readAt: null,
            readByDeviceId: null,
            createdAt: nowIso,
          },
        });
      } catch {
        // ignore audio download errors
      }
    }
  }

  return c.json({ ok: true });
});

// Slack Events API Webhook（M-5: 署名検証を JSON.parse・url_verification より先に実行 / H-8: 許可チャンネル照合）
webhookRoutes.post("/slack", async (c) => {
  const slack = await getIntegration(c.env, "slack");
  if (!slack.enabled || !slack.config.signingSecret) {
    return c.json({ ok: true, ignored: true });
  }

  let rawBody: string;
  try {
    rawBody = await readRequestTextWithLimit(c.req.raw, MAX_WEBHOOK_BODY_BYTES);
  } catch {
    return c.json({ error: "PayloadTooLarge" }, 413);
  }

  const ts = c.req.header("x-slack-request-timestamp") ?? "";
  const sig = c.req.header("x-slack-signature") ?? "";
  const valid = await verifySlackSignature(rawBody, ts, sig, slack.config.signingSecret);
  if (!valid) {
    return c.json({ error: "InvalidSignature" }, 401);
  }

  let payload: {
    type?: unknown;
    challenge?: unknown;
    event_id?: unknown;
    event?: {
      type?: unknown;
      text?: unknown;
      channel?: unknown;
      bot_id?: unknown;
      subtype?: unknown;
    };
  };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "InvalidJson" }, 400);
  }

  if (payload?.type === "url_verification" && typeof payload.challenge === "string") {
    return c.json({ challenge: payload.challenge });
  }

  // H-8: 許可チャンネル ID の照合（未設定時は受け入れない安全デフォルト）
  const allowedChannels = parseAllowList(slack.config.allowedChannelIds);
  if (allowedChannels.size === 0) {
    return c.json({ ok: true, ignored: "no_allowed_channels" });
  }

  const ev = payload?.event;
  if (
    ev?.type === "message" &&
    !ev.bot_id &&
    !ev.subtype &&
    typeof ev.channel === "string" &&
    allowedChannels.has(ev.channel) &&
    typeof ev.text === "string" &&
    ev.text.trim()
  ) {
    const eventId = typeof payload.event_id === "string" ? payload.event_id : null;
    if (eventId) {
      const isNew = await claimWebhookEventOnce(c.env.DB, "slack", eventId);
      if (!isNew) return c.json({ ok: true, duplicate: true });
    }
    await saveInboundTextMessage(c.env, "slack", "Slackからの伝言", ev.text.trim());
  }

  return c.json({ ok: true });
});

// Discord 受信用 Webhook（M-2: クエリ受付廃止・ヘッダのみ / L-1: 定時間比較 / M-5: 厳格型検証）
webhookRoutes.post("/discord", async (c) => {
  const discord = await getIntegration(c.env, "discord");
  if (!discord.enabled || !discord.config.inboundToken) {
    return c.json({ error: "Disabled" }, 403);
  }

  const token = c.req.header("x-hometab-token") ?? "";
  if (!token || !timingSafeEqualStr(token, discord.config.inboundToken)) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  let rawBody: string;
  try {
    rawBody = await readRequestTextWithLimit(c.req.raw, MAX_WEBHOOK_BODY_BYTES);
  } catch {
    return c.json({ error: "PayloadTooLarge" }, 413);
  }

  let body: { text?: unknown; content?: unknown; senderName?: unknown; eventId?: unknown };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "InvalidJson" }, 400);
  }

  const rawText = typeof body?.text === "string" ? body.text : typeof body?.content === "string" ? body.content : "";
  const text = rawText.trim();
  if (!text) return c.json({ error: "ValidationError", message: "text は文字列で指定してください" }, 400);

  if (typeof body?.eventId === "string" && body.eventId.trim()) {
    const isNew = await claimWebhookEventOnce(c.env.DB, "discord", body.eventId.trim());
    if (!isNew) return c.json({ ok: true, duplicate: true });
  }

  // M-8: Discord からの送信であることが高齢者にも判別できるよう接頭辞を付与
  const senderName =
    typeof body?.senderName === "string" && body.senderName.trim()
      ? `【Discord】${body.senderName.trim()}`.slice(0, 60)
      : "【Discord】伝言";

  const item = await saveInboundTextMessage(c.env, "discord", senderName, text);
  return c.json({ ok: true, message: item }, 201);
});
