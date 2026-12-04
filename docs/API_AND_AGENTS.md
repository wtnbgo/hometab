# 外部アプリ・AI エージェント連携 & API ガイド

HomeTab はすべての主要機能を REST API（`/api/v1/*`）として公開しており、管理画面で発行した **スコープ付き API キー** を使って任意のアプリ、スマートホーム（Home Assistant 等）、AI エージェント（定期リマインド・服薬確認・ゴミ出し案内・安否確認など）から安全にアクセスできます。

* 実行時 API ドキュメント: `https://<your-domain>/api/docs`
* OpenAPI 3.1 JSON: `https://<your-domain>/api/openapi.json`

---

## 1. API キーの発行と認証

1. Web 管理画面（`/admin`）→ **API・エージェント連携** タブを開く。
2. 用途名（例: `服薬リマインドAI`）と必要最小限のスコープを選択して **API キーを発行**。
3. 表示されたキー（`ht_live_...`）をコピーして安全な環境変数へ保存します（再表示はできません）。
4. リクエスト時に `Authorization: Bearer ht_live_...` ヘッダを付与します。

### スコープ一覧

| スコープ | 許可される操作 |
| :--- | :--- |
| `dashboard:read` | `GET /api/v1/dashboard`（天気・予定・伝言・写真・端末状態の一括取得） |
| `device:read` | `GET /api/v1/devices`（オンライン状態・本日のおはよう確認・最終操作時刻） |
| `messages:read` | `GET /api/v1/messages` および音声ファイル配信 (`/api/v1/media/audio/*`) |
| `messages:write` | `POST /api/v1/messages`（テキスト/音声登録）・`DELETE /api/v1/messages/:id` |
| `calendar:read` | `GET /api/v1/calendar/events`（予定一覧取得） |
| `calendar:write` | `POST/PATCH/DELETE /api/v1/calendar/events`（Google カレンダー連携時は双方向反映） |
| `photos:read` | `GET /api/v1/photos` および写真ファイル配信 (`/api/v1/media/photos/*`) |
| `photos:write` | `POST/DELETE /api/v1/photos`（写真アップロード・削除） |

> **高齢者向けのなりすまし防止仕様**: API キー経由で登録された伝言の送信者名には、自動的に **`【外部】`** 接頭辞が付与され、`source` はサーバ側で `"api"` に固定されます（家族本人の名義を詐称できません）。

---

## 2. 利用例（curl / Python）

### テキスト伝言を登録（タブレットへ即時配信＆設定ONなら自動読み上げ）

```bash
curl -X POST https://<your-domain>/api/v1/messages \
  -H "Authorization: Bearer ht_live_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "text": "明日の朝は燃えるゴミの日です。8時までに出してね。",
    "senderName": "見守りAI"
  }'
```

### 音声伝言をアップロード（自動文字起こし付き）

対応形式は実データのマジックバイト検証により **WebM / Ogg / M4A (MP4) / WAV / MP3** のみ受理されます（最大 15MB）。

```bash
curl -X POST https://<your-domain>/api/v1/messages \
  -H "Authorization: Bearer ht_live_xxxxxxxx" \
  -F "audio=@reminder.m4a" \
  -F "senderName=見守りAI"
```

### 共通カレンダーへ予定を登録

```bash
curl -X POST https://<your-domain>/api/v1/calendar/events \
  -H "Authorization: Bearer ht_live_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "内科の定期検診",
    "description": "診察券とお薬手帳を持参",
    "startAt": "2026-12-10T10:00:00+09:00",
    "allDay": false
  }'
```

### 安否（オンライン・本日のおはよう確認）を AI エージェントから照会（Python 例）

```python
import os, requests

BASE = os.environ["HOMETAB_URL"]
HEADERS = {"Authorization": f"Bearer {os.environ['HOMETAB_API_KEY']}"}

res = requests.get(f"{BASE}/api/v1/devices", headers=HEADERS, timeout=10)
res.raise_for_status()
for dev in res.json()["devices"]:
    checkin = dev["todayCheckin"]["createdAt"] if dev["todayCheckin"] else "未確認"
    print(f"{dev['name']}: online={dev['online']}, おはよう={checkin}")
```

### スライドショーへ写真をアップロード

対応形式は実バイト検証により **JPEG / PNG / WebP / GIF** のみ受理されます（SVG/HTML 不可、最大 10MB）。

```bash
curl -X POST https://<your-domain>/api/v1/photos \
  -H "Authorization: Bearer ht_live_xxxxxxxx" \
  -F "photo=@family.jpg" \
  -F "caption=日曜日に公園で撮ったよ"
```

---

## 3. 外部チャット Webhook 受信仕様

### Discord（カスタム Bot・Make/Zapier/n8n 等からの転送）
* エンドポイント: `POST /api/v1/webhooks/discord`
* 認証ヘッダ: `X-HomeTab-Token: <管理画面で設定した inboundToken>`（URL クエリ `?token=` は受け付けません）
* ボディ（JSON、最大 256KB）:

```json
{
  "text": "夕方5時ごろ電話するね",
  "senderName": "太郎",
  "eventId": "discord-msg-123456"
}
```
* 送信者名は自動的に `【Discord】太郎` として登録されます。`eventId` を渡すと重複再送を自動排除します。

### LINE Messaging API
* エンドポイント: `POST /api/v1/webhooks/line`
* `X-Line-Signature`（HMAC-SHA256）を検証し、`allowedSourceIds`（未設定時は `targetId`）に含まれる `userId` / `groupId` / `roomId` からのメッセージのみ受理します。
* テキストメッセージと音声メッセージ（自動文字起こし付き）の両方に対応します。

### Slack Events API
* エンドポイント: `POST /api/v1/webhooks/slack`
* `X-Slack-Signature`（`v0=` HMAC-SHA256）と 5 分以内の `X-Slack-Request-Timestamp` を `url_verification` 含め全リクエストで先行検証します。
* `allowedChannelIds` に登録されたチャンネルの人間による投稿のみを取り込みます。
