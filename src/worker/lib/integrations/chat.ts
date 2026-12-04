import type { Env } from "../../env";
import { getIntegration } from "./store";

export type NotificationKind = "checkin" | "call" | "message";

/**
 * 設定済みの Discord / LINE / Slack コネクタへ通知を配信する。
 */
export async function dispatchChatNotifications(
  env: Env,
  kind: NotificationKind,
  title: string,
  body: string
): Promise<{ discord: boolean; line: boolean; slack: boolean }> {
  const fullText = `${title}\n${body}`;
  const results = { discord: false, line: false, slack: false };

  // 1. Discord Webhook
  const discord = await getIntegration(env, "discord");
  if (discord.enabled && discord.config.webhookUrl) {
    const allowed =
      (kind === "checkin" && discord.config.notifyOnCheckin !== false) ||
      (kind === "call" && discord.config.notifyOnCall !== false) ||
      (kind === "message" && discord.config.notifyOnMessage !== false);
    if (allowed) {
      try {
        const res = await fetch(discord.config.webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: `**${title}**\n${body}` }),
        });
        results.discord = res.ok;
      } catch {
        // ignore
      }
    }
  }

  // 2. LINE Messaging API Push
  const line = await getIntegration(env, "line");
  if (line.enabled && line.config.channelAccessToken && line.config.targetId) {
    const allowed =
      (kind === "checkin" && line.config.notifyOnCheckin !== false) ||
      (kind === "call" && line.config.notifyOnCall !== false) ||
      (kind === "message" && line.config.notifyOnMessage !== false);
    if (allowed) {
      try {
        const res = await fetch("https://api.line.me/v2/bot/message/push", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${line.config.channelAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            to: line.config.targetId,
            messages: [{ type: "text", text: fullText }],
          }),
        });
        results.line = res.ok;
      } catch {
        // ignore
      }
    }
  }

  // 3. Slack Incoming Webhook
  const slack = await getIntegration(env, "slack");
  if (slack.enabled && slack.config.webhookUrl) {
    const allowed =
      (kind === "checkin" && slack.config.notifyOnCheckin !== false) ||
      (kind === "call" && slack.config.notifyOnCall !== false) ||
      (kind === "message" && slack.config.notifyOnMessage !== false);
    if (allowed) {
      try {
        const res = await fetch(slack.config.webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `*${title}*\n${body}` }),
        });
        results.slack = res.ok;
      } catch {
        // ignore
      }
    }
  }

  return results;
}

/**
 * LINE Webhook の X-Line-Signature (HMAC-SHA256 Base64) を検証する。
 */
export async function verifyLineSignature(
  rawBody: string,
  signature: string,
  channelSecret: string
): Promise<boolean> {
  if (!signature || !channelSecret) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(channelSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const bytes = new Uint8Array(sigBuf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const expected = btoa(bin);
  return expected === signature;
}

/**
 * Slack Events API の X-Slack-Signature (v0=HMAC-SHA256 Hex) を検証する。
 */
export async function verifySlackSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  signingSecret: string
): Promise<boolean> {
  if (!timestamp || !signature || !signingSecret) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }
  const base = `v0:${timestamp}:${rawBody}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(base));
  const hex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, "0")).join("");
  return `v0=${hex}` === signature;
}
