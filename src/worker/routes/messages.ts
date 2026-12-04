import { Hono } from "hono";
import { desc, eq, isNull } from "drizzle-orm";
import { CreateTextMessageSchema } from "@shared/schemas";
import type { MessageItem } from "@shared/types";
import type { AppBindings } from "../env";
import { devices, getDb, householdSettings, messages } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { transcribeAudio } from "../lib/transcribe";
import { broadcastEvent } from "../lib/realtime";
import { dispatchChatNotifications } from "../lib/integrations/chat";
import { buildSignedMediaUrl, detectSafeAudioFormat } from "../lib/security";

export const messageRoutes = new Hono<AppBindings>();

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

async function toMessageItem(
  m: typeof messages.$inferSelect,
  appSecret?: string
): Promise<MessageItem> {
  return {
    id: m.id,
    senderUserId: m.senderUserId,
    senderName: m.senderName,
    source: m.source as MessageItem["source"],
    type: m.type === "audio" ? "audio" : "text",
    audioUrl: m.audioR2Key ? await buildSignedMediaUrl(m.audioR2Key, appSecret) : null,
    audioMime: m.audioMime,
    audioDurationSec: m.audioDurationSec,
    transcriptText: m.transcriptText,
    transcriptStatus: m.transcriptStatus as MessageItem["transcriptStatus"],
    readAt: m.readAt,
    readByDeviceId: m.readByDeviceId,
    createdAt: m.createdAt,
  };
}

messageRoutes.get("/", requireAuth({ allowDevice: true, allowUser: true, apiScope: "messages:read" }), async (c) => {
  const db = getDb(c.env.DB);
  const unreadOnly = c.req.query("unreadOnly") === "1" || c.req.query("unreadOnly") === "true";
  const limitRaw = Number(c.req.query("limit") ?? 30);
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 30, 1), 100);

  const rows = unreadOnly
    ? await db
        .select()
        .from(messages)
        .where(isNull(messages.readAt))
        .orderBy(desc(messages.createdAt))
        .limit(limit)
        .all()
    : await db.select().from(messages).orderBy(desc(messages.createdAt)).limit(limit).all();

  const items = await Promise.all(rows.map((r) => toMessageItem(r, c.env.APP_SECRET)));
  return c.json({ messages: items });
});

// テキスト伝言（JSON）または音声伝言（multipart/form-data）の登録
messageRoutes.post("/", requireAuth({ allowUser: true, apiScope: "messages:write" }), async (c) => {
  const principal = c.get("principal")!;
  const db = getDb(c.env.DB);
  const nowIso = new Date().toISOString();
  const contentType = c.req.header("Content-Type") ?? "";

  // M-6: パース前に Content-Length を事前チェック
  const cl = Number(c.req.header("Content-Length") ?? "0");
  if (Number.isFinite(cl) && cl > MAX_AUDIO_BYTES + 256 * 1024) {
    return c.json({ error: "PayloadTooLarge", message: "送信データサイズが上限を超えています" }, 413);
  }

  // M-8: ユーザー送信時は本人名＆source="app" をサーバ側で強制、APIキー送信時は外部連携であることを明示
  const senderUserId = principal.kind === "user" ? principal.user.id : null;
  const enforcedSource: "app" | "api" = principal.kind === "apikey" ? "api" : "app";
  const resolveSenderName = (requested?: string | null): string => {
    if (principal.kind === "user") return principal.user.name;
    if (principal.kind === "apikey") {
      const base = requested?.trim() || principal.apiKey.name;
      return `【外部】${base}`.slice(0, 60);
    }
    return "家族";
  };

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData().catch(() => null);
    if (!form) {
      return c.json({ error: "ValidationError", message: "フォームデータの解析に失敗しました" }, 400);
    }
    const audioField = form.get("audio");
    const senderNameField = form.get("senderName");
    const durationField = form.get("durationSec");
    const fallbackTranscriptField = form.get("transcript");

    if (!(audioField instanceof File)) {
      return c.json({ error: "ValidationError", message: "音声ファイル (audio) が必要です" }, 400);
    }
    if (audioField.size > MAX_AUDIO_BYTES) {
      return c.json({ error: "PayloadTooLarge", message: "音声ファイルは15MB以下にしてください" }, 413);
    }

    const audioBuffer = await audioField.arrayBuffer();
    // H-2: マジックバイトで許可された音声形式のみ受理（HTML / スクリプト等を完全拒否）
    const detected = detectSafeAudioFormat(audioBuffer);
    if (!detected) {
      return c.json(
        {
          error: "UnsupportedMediaType",
          message: "対応していない音声形式です（WebM / Ogg / M4A / WAV / MP3 のみ対応）",
        },
        415
      );
    }

    const msgId = generateId("msg");
    const r2Key = `audio/${msgId}.${detected.ext}`;

    await c.env.MEDIA_BUCKET.put(r2Key, audioBuffer, {
      httpMetadata: { contentType: detected.mime },
    });

    const household = await db
      .select({ language: householdSettings.language })
      .from(householdSettings)
      .where(eq(householdSettings.id, "default"))
      .get();
    const speechLang = household?.language === "en" ? "en" : "ja";

    const fallbackText = typeof fallbackTranscriptField === "string" ? fallbackTranscriptField : null;
    const transcription = await transcribeAudio(c.env, audioBuffer, fallbackText, speechLang);

    const senderName = resolveSenderName(typeof senderNameField === "string" ? senderNameField : null);
    const durationNum = typeof durationField === "string" ? Number(durationField) : null;

    const record = {
      id: msgId,
      senderUserId,
      senderName,
      source: enforcedSource,
      type: "audio",
      audioR2Key: r2Key,
      audioMime: detected.mime,
      audioDurationSec: durationNum && Number.isFinite(durationNum) ? durationNum : null,
      transcriptText: transcription.text,
      transcriptStatus: transcription.status,
      readAt: null,
      readByDeviceId: null,
      createdAt: nowIso,
    };

    await db.insert(messages).values(record);
    const item = await toMessageItem(record, c.env.APP_SECRET);
    c.executionCtx.waitUntil(
      Promise.all([
        broadcastEvent(c.env, { type: "message:new", message: item }),
        dispatchChatNotifications(
          c.env,
          "message",
          `🎙️ ${item.senderName}さんから音声伝言が届きました`,
          item.transcriptText || "HomeTab で確認してください"
        ),
      ])
    );

    return c.json({ ok: true, message: item }, 201);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = CreateTextMessageSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const msgId = generateId("msg");
  const record = {
    id: msgId,
    senderUserId,
    senderName: resolveSenderName(parsed.data.senderName),
    source: enforcedSource,
    type: "text",
    audioR2Key: null,
    audioMime: null,
    audioDurationSec: null,
    transcriptText: parsed.data.text.trim(),
    transcriptStatus: "done",
    readAt: null,
    readByDeviceId: null,
    createdAt: nowIso,
  };

  await db.insert(messages).values(record);
  const item = await toMessageItem(record, c.env.APP_SECRET);
  c.executionCtx.waitUntil(
    Promise.all([
      broadcastEvent(c.env, { type: "message:new", message: item }),
      dispatchChatNotifications(
        c.env,
        "message",
        `💬 ${item.senderName}さんから新しい伝言が届きました`,
        item.transcriptText || ""
      ),
    ])
  );

  return c.json({ ok: true, message: item }, 201);
});

messageRoutes.post("/:id/read", requireAuth({ allowDevice: true, allowUser: true }), async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  const db = getDb(c.env.DB);
  const nowIso = new Date().toISOString();

  const existing = await db.select().from(messages).where(eq(messages.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound", message: "伝言が見つかりません" }, 404);
  }

  const deviceId = principal.kind === "device" ? principal.device.id : existing.readByDeviceId;

  if (!existing.readAt) {
    await db
      .update(messages)
      .set({ readAt: nowIso, readByDeviceId: deviceId })
      .where(eq(messages.id, id))
      .run();
  }

  if (principal.kind === "device") {
    await db
      .update(devices)
      .set({ lastSeenAt: nowIso, lastInteractionAt: nowIso })
      .where(eq(devices.id, principal.device.id))
      .run();
  }

  const readAt = existing.readAt ?? nowIso;
  c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "message:read", messageId: id, readAt }));

  return c.json({ ok: true, id, readAt });
});

messageRoutes.delete("/:id", requireAuth({ allowUser: true, apiScope: "messages:write" }), async (c) => {
  const id = c.req.param("id");
  const principal = c.get("principal")!;
  const db = getDb(c.env.DB);

  const existing = await db.select().from(messages).where(eq(messages.id, id)).get();
  if (!existing) {
    return c.json({ error: "NotFound" }, 404);
  }

  // L-1: 一般家族は自分の伝言のみ削除可能（管理者は全件削除可）
  if (
    principal.kind === "user" &&
    principal.user.role !== "admin" &&
    existing.senderUserId !== principal.user.id
  ) {
    return c.json({ error: "Forbidden", message: "他のメンバーの伝言は削除できません" }, 403);
  }

  if (existing.audioR2Key) {
    c.executionCtx.waitUntil(c.env.MEDIA_BUCKET.delete(existing.audioR2Key));
  }

  await db.delete(messages).where(eq(messages.id, id)).run();
  return c.json({ ok: true });
});
