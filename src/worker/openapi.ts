import { API_SCOPES } from "@shared/schemas";

export function buildOpenApiSpec(origin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "HomeTab API",
      version: "1.0.0",
      description:
        "実家見守り用タブレット HomeTab の公式 REST API。外部アプリや AI エージェントから Bearer API キーで伝言登録・予定管理・写真追加・安否確認を行えます。",
    },
    servers: [{ url: origin }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: `管理画面で発行したスコープ付き API キー (ht_live_...)。利用可能スコープ: ${API_SCOPES.join(", ")}`,
        },
        deviceAuth: {
          type: "apiKey",
          in: "header",
          name: "X-Device-Token",
          description: "実家タブレットのペアリング済み端末トークン",
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      "/api/v1/dashboard": {
        get: {
          summary: "ダッシュボード情報を一括取得",
          tags: ["Dashboard"],
          responses: { "200": { description: "天気・予定・伝言・写真・端末状態" } },
        },
      },
      "/api/v1/devices": {
        get: {
          summary: "端末一覧と見守り状態（オンライン・本日のおはよう確認）取得",
          tags: ["Devices"],
          responses: { "200": { description: "端末リスト" } },
        },
      },
      "/api/v1/devices/checkin": {
        post: {
          summary: "実家タブレットから「おはよう！」安否チェックインを登録（Device認証）",
          tags: ["Devices"],
          responses: { "201": { description: "チェックイン登録完了" } },
        },
      },
      "/api/v1/auth/ws-ticket": {
        post: {
          summary: "WebSocket (/ws) 接続用の短命ワンタイムチケットを発行（30秒有効）",
          tags: ["Auth"],
          responses: { "200": { description: "ワンタイムチケット" } },
        },
      },
      "/api/v1/messages": {
        get: {
          summary: "伝言メッセージ一覧取得",
          tags: ["Messages"],
          parameters: [
            { name: "unreadOnly", in: "query", schema: { type: "boolean" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 30 } },
          ],
          responses: { "200": { description: "伝言一覧" } },
        },
        post: {
          summary: "伝言メッセージ登録（テキスト JSON または音声 multipart/form-data）",
          tags: ["Messages"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["text"],
                  properties: {
                    text: { type: "string", example: "明日の朝は燃えるゴミの日だよ！" },
                    senderName: { type: "string", example: "見守りエージェント" },
                    source: { type: "string", enum: ["app", "api", "line", "discord", "slack"] },
                  },
                },
              },
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["audio"],
                  properties: {
                    audio: { type: "string", format: "binary" },
                    senderName: { type: "string" },
                    durationSec: { type: "number" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "登録完了（音声は自動文字起こし付き）" } },
        },
      },
      "/api/v1/calendar/events": {
        get: {
          summary: "共通カレンダーの予定一覧取得",
          tags: ["Calendar"],
          parameters: [
            { name: "from", in: "query", schema: { type: "string", format: "date-time" } },
            { name: "to", in: "query", schema: { type: "string", format: "date-time" } },
          ],
          responses: { "200": { description: "予定一覧" } },
        },
        post: {
          summary: "共通カレンダーに予定を登録",
          tags: ["Calendar"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title", "startAt"],
                  properties: {
                    title: { type: "string", example: "内科の定期検診" },
                    description: { type: "string", example: "診察券とお薬手帳を持参" },
                    startAt: { type: "string", example: "2026-12-06T10:00:00+09:00" },
                    endAt: { type: "string", example: "2026-12-06T11:30:00+09:00" },
                    allDay: { type: "boolean", default: false },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "予定作成完了" } },
        },
      },
      "/api/v1/photos": {
        get: {
          summary: "スライドショー写真一覧取得",
          tags: ["Photos"],
          responses: { "200": { description: "写真一覧" } },
        },
        post: {
          summary: "スライドショー写真をアップロード",
          tags: ["Photos"],
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["photo"],
                  properties: {
                    photo: { type: "string", format: "binary" },
                    caption: { type: "string", example: "公園でお花見したよ" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "写真アップロード完了" } },
        },
      },
      "/api/v1/calls": {
        get: {
          summary: "ビデオ通話履歴一覧を取得",
          tags: ["Calls"],
          responses: { "200": { description: "通話履歴一覧" } },
        },
        post: {
          summary: "登録済み相手限定の WebRTC ビデオ通話を開始（TURN/STUN ICE 資格情報発行）",
          tags: ["Calls"],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    targetDeviceId: { type: "string", description: "家族から実家タブレットへ発信する場合" },
                    targetUserId: { type: "string", description: "実家タブレットから登録済み家族へ発信する場合" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "通話セッション開始" } },
        },
      },
      "/api/v1/calls/pending": {
        get: {
          summary: "自分宛ての呼び出し中着信（3分以内）を取得",
          tags: ["Calls"],
          responses: { "200": { description: "未応答の着信セッション（なければ null）" } },
        },
      },
      "/api/v1/webhooks/line": {
        post: {
          summary: "LINE Messaging API 受信 Webhook（テキスト・音声を伝言取り込み）",
          tags: ["Webhooks"],
          responses: { "200": { description: "受信完了" } },
        },
      },
      "/api/v1/webhooks/slack": {
        post: {
          summary: "Slack Events API 受信 Webhook",
          tags: ["Webhooks"],
          responses: { "200": { description: "受信完了" } },
        },
      },
      "/api/v1/webhooks/discord": {
        post: {
          summary: "Discord 受信用 Webhook（X-HomeTab-Token 認証）",
          tags: ["Webhooks"],
          responses: { "201": { description: "伝言登録完了" } },
        },
      },
    },
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * M-9: 外部 CDN スクリプトを一切読み込まない安全な自前 API ドキュメント HTML
 */
export function renderApiDocsHtml(origin: string): string {
  const spec = buildOpenApiSpec(origin);
  const rows = Object.entries(spec.paths)
    .flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]) => {
        const summary = (op as { summary?: string }).summary ?? "";
        return `<tr><td><code>${escapeHtml(method.toUpperCase())}</code></td><td><code>${escapeHtml(path)}</code></td><td>${escapeHtml(summary)}</td></tr>`;
      })
    )
    .join("");

  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>HomeTab API Reference</title>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; color: #0f172a; line-height: 1.6; }
      table { width: 100%; border-collapse: collapse; margin: 1.5rem 0; }
      th, td { text-align: left; padding: 0.65rem 0.75rem; border-bottom: 1px solid #e2e8f0; }
      th { background: #f8fafc; font-size: 0.85rem; }
      code { background: #f1f5f9; padding: 0.15rem 0.4rem; border-radius: 0.25rem; font-size: 0.88em; }
      pre { background: #0f172a; color: #e2e8f0; padding: 1rem; border-radius: 0.5rem; overflow-x: auto; font-size: 0.85rem; }
      a { color: #0f766e; font-weight: 600; }
    </style>
  </head>
  <body>
    <h1>HomeTab OpenAPI 3.1 Reference</h1>
    <p>外部アプリ・AIエージェントから Bearer API キー（<code>Authorization: Bearer ht_live_...</code>）でアクセスできます。</p>
    <p><a href="/api/openapi.json">OpenAPI 3.1 JSON をダウンロード (/api/openapi.json)</a></p>
    <table>
      <thead><tr><th>Method</th><th>Endpoint</th><th>概要</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <h2>OpenAPI JSON</h2>
    <pre>${escapeHtml(JSON.stringify(spec, null, 2))}</pre>
  </body>
</html>`;
}
