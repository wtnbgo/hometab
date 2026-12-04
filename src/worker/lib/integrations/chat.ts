import type { Env } from "../../env";
import { fetchSafeExternal } from "../security";
import { getIntegration } from "./store";

export type NotificationKind = "checkin" | "call" | "message";

const DISCORD_ALLOWED_HOSTS = ["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"];
const SLACK_ALLOWED_HOSTS = ["hooks.slack.com"];

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function escapeSlackMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 設定済みの Discord / LINE / Slack コネクタへ通知を配信する。
 * M-12: プライバシー配慮のため、伝言本文転送は includeMessageBody === true の場合のみ行う。
 */
export async function dispatchChatNotifications(
  env: Env,
  kind: NotificationKind,
  title: string,
  body: string
): Promise<{ discord: boolean; line: boolean; slack: boolean }> {
  const results = { discord: false, line: false, slack: false };

  const formatBody = (includeBody?: boolean) =>
    kind === "message" && !includeBody ? "HomeTab アプリで伝言を確認してください" : body;

  // 1. Discord Webhook (M-4: 正規ホスト限定 + redirect: error)
  const discord = await getIntegration(env, "discord");
  if (discord.enabled && discord.config.webhookUrl) {
    const allowed =
      (kind === "checkin" && discord.config.notifyOnCheckin !== false) ||
      (kind === "call" && discord.config.notifyOnCall !== false) ||
      (kind === "message" && discord.config.notifyOnMessage !== false);
    if (allowed) {
      try {
        const res = await fetchSafeExternal(
          discord.config.webhookUrl,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: `**${title}**\n${formatBody(discord.config.includeMessageBody)}`,
              allowed_mentions: { parse: [] },
            }),
          },
          { allowedHosts: DISCORD_ALLOWED_HOSTS },
          8000
        );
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
        const res = await fetchSafeExternal(
          "https://api.line.me/v2/bot/message/push",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${line.config.channelAccessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              to: line.config.targetId,
              messages: [{ type: "text", text: `${title}\n${formatBody(line.config.includeMessageBody)}` }],
            }),
          },
          { allowedHosts: ["api.line.me"] },
          8000
        );
        results.line = res.ok;
      } catch {
        // ignore
      }
    }
  }

  // 3. Slack Incoming Webhook (M-4: hooks.slack.com 限定)
  const slack = await getIntegration(env, "slack");
  if (slack.enabled && slack.config.webhookUrl) {
    const allowed =
      (kind === "checkin" && slack.config.notifyOnCheckin !== false) ||
      (kind === "call" && slack.config.notifyOnCall !== false) ||
      (kind === "message" && slack.config.notifyOnMessage !== false);
    if (allowed) {
      try {
        const res = await fetchSafeExternal(
          slack.config.webhookUrl,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: `*${escapeSlackMrkdwn(title)}*\n${escapeSlackMrkdwn(formatBody(slack.config.includeMessageBody))}`,
            }),
          },
          { allowedHosts: SLACK_ALLOWED_HOSTS },
          8000
        );
        results.slack = res.ok;
      } catch {
        // ignore
      }
    }
  }

  return results;
}

/**
 * L-1: LINE Webhook の X-Line-Signature を crypto.subtle.verify() で定時間検証する。
 */
export async function verifyLineSignature(
  rawBody: string,
  signature: string,
  channelSecret: string
): Promise<boolean> {
  if (!signature || !channelSecret) return false;
  const sigBytes = base64ToBytes(signature.trim());
  if (!sigBytes) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(channelSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes as unknown as BufferSource,
    new TextEncoder().encode(rawBody)
  );
}

/**
 * L-1: Slack Events API の X-Slack-Signature (v0=...) を crypto.subtle.verify() で定時間検証する。
 */
export async function verifySlackSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  signingSecret: string
): Promise<boolean> {
  if (!timestamp || !signature || !signingSecret || !signature.startsWith("v0=")) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }
  const sigBytes = hexToBytes(signature.slice(3));
  if (!sigBytes) return false;

  const base = `v0:${timestamp}:${rawBody}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes as unknown as BufferSource,
    new TextEncoder().encode(base)
  );
}
