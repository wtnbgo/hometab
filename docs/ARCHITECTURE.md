# HomeTab アーキテクチャ設計書

HomeTab は **単一の Cloudflare Workers + Vite React PWA プロジェクト** として構成されており、実家タブレット (`/kiosk`)・家族スマホ (`/family`)・Web 管理画面 (`/admin`)・外部アプリ/AI エージェント用 REST API (`/api/v1/*`)・リアルタイム WebSocket (`/ws`) を一括配信します。

---

## 1. システム全体構成

```mermaid
flowchart TB
    subgraph Clients["クライアント（オール PWA）"]
        Kiosk["実家タブレット (/kiosk)\nダッシュボード・音声伝言\nおはよう確認・ビデオ通話"]
        Family["家族スマホ (/family)\n音声/テキスト伝言・予定\n写真追加・ビデオ通話"]
        Admin["Web管理画面 (/admin)\n端末ペアリング・家族管理\n外部連携・APIキー管理"]
    end

    subgraph ExternalAgents["外部アプリ・AIエージェント"]
        Agent["任意アプリ / AIエージェント\nBearer API Key (スコープ制御)"]
    end

    subgraph Cloudflare["Cloudflare 無料枠バックエンド"]
        Worker["Cloudflare Workers (Hono)\nREST API v1 / OpenAPI / PWA配信\n15分 Cron 見守り＆同期"]
        DO["RoomHub Durable Object (SQLite)\nWebSocket接続・通話状態機械\nワンタイムWSチケット・レート制限"]
        D1["Cloudflare D1 (SQLite)\n家庭・ユーザー・伝言・予定\n暗号化連携設定・監査ログ"]
        R2["Cloudflare R2\n音声ファイル・写真キャッシュ"]
        WAI["Workers AI (Whisper)\n音声の自動テキスト化"]
        TURN["Cloudflare Realtime TURN\nNAT越え WebRTC 中継"]
    end

    subgraph External["共通外部サービス（任意）"]
        Weather["Open-Meteo API\n天気予報 (APIキー不要)"]
        GCal["Google カレンダー\nOAuth2双方向 / iCal読取"]
        GDrive["Google ドライブ\n共有フォルダ写真同期"]
        Chat["LINE / Discord / Slack\n通知送信 & Webhook取込"]
    end

    Kiosk <-->|HTTPS / WS| Worker
    Family <-->|HTTPS / WS / Push| Worker
    Admin <-->|HTTPS| Worker
    Agent -->|REST API /api/v1| Worker

    Worker <--> DO
    Worker <--> D1
    Worker <--> R2
    Worker --> WAI
    Worker --> TURN
    Kiosk <-.->|WebRTC P2P / TURN| Family

    Worker <--> Weather
    Worker <--> GCal
    Worker <--> GDrive
    Worker <--> Chat
```

---

## 2. WebRTC ビデオ通話・承認シーケンス

第三者介入や応答前の無断カメラ起動を防ぐため、通話セッションは REST API で許可検証した上で `RoomHub` Durable Object（SQLite）へ登録し、**着信当事者による `call:accept` が成立するまで SDP/ICE シグナルを一切中継しません**。

```mermaid
sequenceDiagram
    participant F as 家族スマホ (/family)
    participant API as Workers REST API
    participant DO as RoomHub DO (SQLite)
    participant K as 実家タブレット (/kiosk)

    F->>API: 1. POST /api/v1/calls (canCall検証 + TURN ICE生成)
    API->>DO: 2. POST /calls/register (caller, callee, accepted=0)
    API-->>F: 3. callId + ICE Servers 返却
    API->>DO: 4. call:ring を着信当事者 (K) のみへ送信
    DO->>K: 5. call:ring 受信（未承認状態・getUserMedia未呼出）
    K->>K: 6. 「でる」タップ（または条件合致の自動応答）
    K->>DO: 7. call:accept 送信（callee本人検証 → accepted=1）
    DO->>F: 8. call:accept を発信当事者 (F) のみへ通知
    F->>DO: 9. WebRTC Offer / ICE 送信（accepted=1 のみ中継）
    DO->>K: 10. Offer / ICE 中継
    K->>DO: 11. WebRTC Answer / ICE 送信
    DO->>F: 12. Answer / ICE 中継
    F<-->K: 13. WebRTC 映像・音声通話開始
```

> 実家タブレット → 家族スマホ方向の発信時は、`call:ring` に加えて **Web Push** および **LINE / Discord / Slack** へ通知を送信します。家族がアプリを閉じていた場合でも、起動時・復帰時に `GET /api/v1/calls/pending` が呼び出し中の着信を自動取得して応答画面を開きます。

---

## 3. ディレクトリ構成

```text
hometab/
├── migrations/
│   ├── 0001_initial.sql              # D1 初期テーブル定義
│   └── 0002_security_hardening.sql   # oauth_states / webhook_events
├── public/
│   ├── _headers                      # Cloudflare Assets 向け CSP・防御ヘッダ
│   ├── manifest.webmanifest          # PWA マニフェスト
│   ├── sw.js                         # Service Worker (オフラインシェル + Web Push)
│   └── icons/icon.svg
├── src/
│   ├── shared/                       # フロント・Worker 共通型 / Zod / タイムゾーン・天気ヘルパー
│   ├── worker/
│   │   ├── index.ts                  # Hono ルーティング + CORS/CSRF/防御ヘッダ + 15分 Cron
│   │   ├── env.ts                    # Cloudflare バインディング型定義
│   │   ├── openapi.ts                # OpenAPI 3.1 仕様生成 & 自前 HTML ドキュメント
│   │   ├── db/                       # Drizzle ORM スキーマ
│   │   ├── durable/room-hub.ts       # SQLite-backed Durable Object
│   │   ├── lib/                      # auth, crypto, secret-box, security, turn, webpush, integrations/*
│   │   └── routes/                   # setup, auth, devices, dashboard, messages, calendar, photos, media, calls, push, admin, integrations, webhooks
│   └── client/
│       ├── pages/                    # HomePage, SetupPage, LoginPage, KioskPage, FamilyPage, AdminPage
│       ├── components/               # VoiceRecorder, PhotoSlideshow, NightOverlay, VideoCallModal, IntegrationsPanel
│       └── lib/                      # api, realtime, push, speech, wake-lock
├── tests/                            # Vitest ユニット・セキュリティ回帰テスト
├── docs/                             # 各種ガイド・設計書
├── wrangler.jsonc                    # Workers / D1 / R2 / AI / DO / Cron 設定
└── vite.config.ts                    # @cloudflare/vite-plugin + React + Tailwind v4
```

---

## 4. データストレージ構成

### Cloudflare D1 テーブル（`migrations/0001` + `0002`）

| テーブル | 役割 |
| :--- | :--- |
| `household_settings` | 家庭名・地域（緯度経度）・IANA タイムゾーン |
| `users` | 管理者・家族メンバー（PBKDF2 ハッシュ・通話許可・自動応答許可） |
| `sessions` | ログインセッション（トークンは SHA-256 ハッシュ保存） |
| `invites` | 家族招待トークン（SHA-256 ハッシュ保存・1回限り原子消費） |
| `devices` | 実家タブレット端末（トークンハッシュ・キオスク設定 JSON・最終通信/操作時刻） |
| `pairing_codes` | 6桁ペアリングコード（10分有効・1回限り原子消費） |
| `checkins` | 朝のおはようチェックイン履歴（`device_id`, `checkin_date`） |
| `messages` | 伝言メッセージ（音声 R2 キー・自動文字起こし結果・既読時刻） |
| `calendar_events` | 共通カレンダー予定（ローカル登録＋Google/iCal 同期分） |
| `photos` | スライドショー写真メタデータ（直接アップロード＋Google ドライブ同期分） |
| `api_keys` | 外部アプリ・AI エージェント用 API キー（ハッシュ保存・スコープ JSON・失効日時） |
| `integrations` | 外部連携設定（`APP_SECRET` による AES-256-GCM 暗号化保存） |
| `call_logs` | ビデオ通話履歴 |
| `push_subscriptions` | 家族スマホの Web Push 購読情報 |
| `oauth_states` | Google OAuth 2.0 用 256bit ランダム `state` ハッシュ（10分有効・1回限り消費） |
| `webhook_events` | Webhook 再送重複排除および見守りアラートの1日1回重複防止 |

### RoomHub Durable Object SQLite テーブル

| テーブル | 役割 |
| :--- | :--- |
| `do_active_calls` | 通話ごとの発信者・着信者・承認状態 (`accepted`) の永続管理 |
| `do_ws_tickets` | WebSocket 接続用 30 秒有効・1回限りワンタイムチケット |
| `do_rate_limits` | ログイン・ペアリング・セットアップ・通話 API のレート制限バケット |
