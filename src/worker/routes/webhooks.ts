import { Hono } from "hono";
import type { MessageItem } from "@shared/types";
import type { AppBindings } from "../env";
import { getDb, messages } from "../db";
import { generateId } from "../lib/crypto";
import { transcribeAudio } from "../lib/transcribe";
import { broadcastEvent } from "../lib/realtime";
import { getIntegration } from "../lib/integrations/store";
import { verifyLineSignature, verifySlackSignature } from "../lib/integrations/chat";

export const webhookRoutes = new Hono<AppBindings>();

async function saveInboundTextMessage(
  env: AppBindings["Bindings"],
  source: "line" | "discord" | "slack",
  senderName: string,
  text: string
): Promise<MessageItem> {
  const db = getDb(env.DB);
  const nowIso = new Date().toISOString();
  const id = generateId("msg");
  await db.insert(messages).values({
    id,
    senderUserId: null,
    senderName,
    source,
    type: "text",
    audioR2Key: null,
    audioMime: null,
    audioDurationSec: null,
    transcriptText: text,
    transcriptStatus: "done",
    readAt: null,
    readByDeviceId: null,
    createdAt: nowIso,
  });

  const item: MessageItem = {
    id,
    senderUserId: null,
    senderName,
    source,
    type: "text",
    audioUrl: null,
    audioMime: null,
    audioDurationSec: null,
    transcriptText: text,
    transcriptStatus: "done",
    readAt: null,
    readByDeviceId: null,
    createdAt: nowIso,
  };
  await broadcastEvent(env, { type: "message:new", message: item });
  return item;
}

// LINE Messaging API Webhook（テキスト＆ボイスメッセージを実家伝言へ自動取り込み）
webhookRoutes.post("/line", async (c) => {
  const line = await getIntegration(c.env, "line");
  if (!line.enabled || !line.config.channelSecret) {
    return c.json({ ok: true, ignored: true });
  }

  const rawBody = await c.req.text();
  const sig = c.req.header("x-line-signature") ?? "";
  const valid = await verifyLineSignature(rawBody, sig, line.config.channelSecret);
  if (!valid) {
    return c.json({ error: "InvalidSignature" }, 401);
  }

  const payload = JSON.parse(rawBody) as {
    events?: Array<{
      type: string;
      message?: { id: string; type: string; text?: string; duration?: number };
    }>;
  };

  for (const ev of payload.events ?? []) {
    if (ev.type !== "message" || !ev.message) continue;

    if (ev.message.type === "text" && ev.message.text) {
      await saveInboundTextMessage(c.env, "line", "LINEからの伝言", ev.message.text.trim());
    } else if (ev.message.type === "audio" && line.config.channelAccessToken) {
      try {
        const mediaRes = await fetch(
          `https://api-data.line.me/v2/bot/message/${encodeURIComponent(ev.message.id)}/content`,
          { headers: { Authorization: `Bearer ${line.config.channelAccessToken}` } }
        );
        if (!mediaRes.ok) continue;
        const audioBuffer = await mediaRes.arrayBuffer();
        const msgId = generateId("msg");
        const r2Key = `audio/${msgId}.m4a`;
        await c.env.MEDIA_BUCKET.put(r2Key, audioBuffer, {
          httpMetadata: { contentType: "audio/mp4" },
        });
        const transcription = await transcribeAudio(c.env, audioBuffer, null);
        const nowIso = new Date().toISOString();
        const db = getDb(c.env.DB);
        await db.insert(messages).values({
          id: msgId,
          senderUserId: null,
          senderName: "LINE音声伝言",
          source: "line",
          type: "audio",
          audioR2Key: r2Key,
          audioMime: "audio/mp4",
          audioDurationSec: ev.message.duration ? ev.message.duration / 1000 : null,
          transcriptText: transcription.text,
          transcriptStatus: transcription.status,
          readAt: null,
          readByDeviceId: null,
          createdAt: nowIso,
        });
        await broadcastEvent(c.env, {
          type: "message:new",
          message: {
            id: msgId,
            senderUserId: null,
            senderName: "LINE音声伝言",
            source: "line",
            type: "audio",
            audioUrl: `/api/v1/media/${r2Key}`,
            audioMime: "audio/mp4",
            audioDurationSec: ev.message.duration ? ev.message.duration / 1000 : null,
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

// Slack Events API Webhook
webhookRoutes.post("/slack", async (c) => {
  const slack = await getIntegration(c.env, "slack");
  const rawBody = await c.req.text();
  const payload = JSON.parse(rawBody) as {
    type?: string;
    challenge?: string;
    event?: { type?: string; text?: string; bot_id?: string; subtype?: string };
  };

  if (payload.type === "url_verification" && payload.challenge) {
    return c.json({ challenge: payload.challenge });
  }

  if (!slack.enabled || !slack.config.signingSecret) {
    return c.json({ ok: true, ignored: true });
  }

  const ts = c.req.header("x-slack-request-timestamp") ?? "";
  const sig = c.req.header("x-slack-signature") ?? "";
  const valid = await verifySlackSignature(rawBody, ts, sig, slack.config.signingSecret);
  if (!valid) {
    return c.json({ error: "InvalidSignature" }, 401);
  }

  if (
    payload.event?.type === "message" &&
    !payload.event.bot_id &&
    !payload.event.subtype &&
    payload.event.text?.trim()
  ) {
    await saveInboundTextMessage(c.env, "slack", "Slackからの伝言", payload.event.text.trim());
  }

  return c.json({ ok: true });
});

// Discord Bot / 自動化ツールからの受信用 Webhook（共有シークレットトークン検証）
webhookRoutes.post("/discord", async (c) => {
  const discord = await getIntegration(c.env, "discord");
  if (!discord.enabled || !discord.config.inboundToken) {
    return c.json({ error: "Disabled" }, 403);
  }

  const token = c.req.header("x-hometab-token") ?? c.req.query("token") ?? "";
  if (token !== discord.config.inboundToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const body = (await c.req.json().catch(() => null)) as {
    text?: string;
    content?: string;
    senderName?: string;
  } | null;
  const text = (body?.text || body?.content || "").trim();
  if (!text) return c.json({ error: "ValidationError" }, 400);

  const item = await saveInboundTextMessage(
    c.env,
    "discord",
    body?.senderName?.trim() || "Discordからの伝言",
    text
  );
  return c.json({ ok: true, message: item }, 201);
});
