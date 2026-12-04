# 自前サーバ設置ガイド（Cloudflare 無料枠）

HomeTab は **1つの Cloudflare Workers プロジェクト** にバックエンド API・SQLite-backed Durable Objects・フロントエンド PWA がすべて含まれています。個人・家族利用ならすべて無料枠内で運用できます。

## 1. 前提準備

* Node.js 20+
* 無料の Cloudflare アカウント
  * R2 および Realtime TURN を有効化するにはクレジットカード登録が必要ですが、無料枠内（R2 10GB / Realtime TURN 月 1TB）なら請求は \$0 です。

---

## 2. リソース作成と初回デプロイ

```bash
git clone <your-repo-url> hometab
cd hometab
npm install
npx wrangler login
```

D1 データベースと R2 バケットを作成します。

```bash
npx wrangler d1 create hometab-db
npx wrangler r2 bucket create hometab-media
```

出力された `database_id` を `wrangler.jsonc` の `d1_databases[0].database_id` に貼り付けます。

### 必須シークレット変数の登録

```bash
# 必須：32文字以上のランダムな暗号化シークレット（例: openssl rand -hex 32）
npx wrangler secret put APP_SECRET

# 必須：本番環境での初期セットアップ乗っ取りを防止する一時トークン
# 本番（localhost 以外）で未設定の場合、/api/v1/setup は 503 で安全に拒否されます
npx wrangler secret put SETUP_TOKEN
```

別ドメインのフロントエンドから API へ接続する場合のみ、完全一致オリジンをカンマ区切りで登録します（同一オリジン運用なら不要です）。

```bash
# 任意：別オリジン許可リスト
npx wrangler secret put ALLOWED_ORIGINS
```

### マイグレーション適用とデプロイ

```bash
npm run db:migrate:remote
npm run deploy
```

デプロイ完了後、`https://hometab.<account>.workers.dev/setup` を開き、登録した `SETUP_TOKEN` を入力して初回セットアップを完了します。完了後は `/api/v1/setup` が自動的に閉じられます。

---

## 3. ビデオ通話（NAT越え TURN）の設定（推奨）

同一 Wi-Fi 内や一般的な環境では未設定でも Google STUN により P2P 通話できますが、実家ルーターや携帯回線（CGNAT）越しでも確実に繋ぐため **Cloudflare Realtime TURN（月 1TB 無料枠）** の設定を推奨します。

1. Cloudflare ダッシュボード → **Calls / Realtime** → **TURN App** を作成。
2. 発行された `TURN Token ID` と `API Token` をシークレットへ登録：

```bash
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_API_TOKEN
```

---

## 4. 家族スマホへの Web Push 着信通知（任意）

実家から家族スマホへテレビ電話をかけたときにプッシュ通知を届けるには、VAPID キーペアを生成して登録します。

```bash
npx web-push generate-vapid-keys
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT   # 例: mailto:you@example.com
```

> VAPID を設定しない場合でも、管理画面で **Discord / LINE / Slack** を連携しておけば、実家からの着信・おはよう確認・見守りアラートをチャットで受け取れます。通知タップでアプリを開いた際も `GET /api/v1/calls/pending` により呼び出し中の着信画面へ自動合流できます。

---

## 5. 共通外部サービスの連携手順

管理画面（`/admin` → **地域・外部サービス** タブ）から設定できます。認証情報はすべて `APP_SECRET` による AES-256-GCM で暗号化して D1 に保存されます。

### Google カレンダー
* **方式A（かんたん読取）**: Google カレンダー設定 →「iCal 形式の非公開アドレス（HTTPS）」を貼り付けて有効化。
* **方式B（双方向同期）**:
  1. Google Cloud Console で OAuth 2.0 クライアント ID（ウェブアプリケーション）を作成。
  2. 承認済みリダイレクト URI に `https://<your-domain>/api/v1/integrations/google/callback` を登録。
  3. 管理画面へ Client ID / Client Secret / Calendar ID（既定 `primary`）を保存し、**「Google で認可」** をクリック。
  4. 以後 15 分ごとの Cron トリガーで自動同期され、HomeTab 側からの予定登録も Google カレンダーへ反映されます。

### Google ドライブ共有フォルダ（写真スライドショー）
1. 家族で共有するフォルダを Google ドライブに作成し、URL 末尾のフォルダ ID を控えます。
2. 上記と同じ OAuth 2.0 クライアント ID / Secret とフォルダ ID を保存し、**「Google で認可」** をクリック。
3. 15 分ごとの Cron または「今すぐ写真を同期」でフォルダ内の画像（JPEG/PNG/WebP/GIF）が自動で R2 へキャッシュされ、実家タブレットに表示されます。

### Microsoft Outlook カレンダー / OneDrive（Google と排他切替）
管理画面のカレンダー欄・クラウド写真欄のタブを **Microsoft Outlook** / **Microsoft OneDrive** に切り替えて設定します（片方を有効にすると Google 側は設定を保持したまま自動で OFF になります）。

* **Outlook カレンダー（方式A：かんたん読取）**: Outlook Web の「設定 → カレンダー → 共有カレンダー → カレンダーの公開」で発行した **ICS リンク** を貼り付けて有効化（Entra 登録不要）。
* **Outlook カレンダー（方式B：双方向同期）＆ OneDrive（写真同期）**:
  1. [Microsoft Entra 管理センター](https://entra.microsoft.com/) → **アプリの登録 → 新規登録** を作成。
     * サポートされているアカウントの種類: **任意の組織ディレクトリ内のアカウントと個人の Microsoft アカウント**（個人用 Outlook.com / OneDrive を使う場合に必要）
     * リダイレクト URI（Web）: `https://<your-domain>/api/v1/integrations/microsoft/callback`
  2. **証明書とシークレット** からクライアント シークレットを作成し、**値**（Value）と **アプリケーション (クライアント) ID** を控えます（シークレット有効期限は最大 24 ヶ月）。
  3. **API のアクセス許可** に委任されたアクセス許可として `offline_access`・`Calendars.ReadWrite`（Outlook 用）・`Files.Read`（OneDrive 用）を追加。
  4. 管理画面へ Client ID / Client Secret（Tenant ID は通常 `common` のまま）と、OneDrive の場合はフォルダパス（例: `/Pictures/HomeTab`）を保存し、**「Microsoft で認可」** をクリック。
  5. OneDrive では iPhone の `.heic` 写真も自動生成される高画質 JPEG サムネイル経由でスライドショーに取り込まれます。

### Discord / LINE / Slack
プライバシー保護のため、**外部チャット通知には既定で伝言本文を含めません**（必要な場合のみ管理画面で「通知に伝言本文を含める」を ON にしてください）。

* **Discord**:
  * 通知送信: サーバーの Webhook URL（`https://discord.com/api/webhooks/...`）を設定。
  * 伝言受信: 任意の共有シークレット（`inboundToken`）を設定し、`POST /api/v1/webhooks/discord` へ `X-HomeTab-Token` ヘッダ付きで送信（URL クエリ `?token=` は不可）。
* **LINE Messaging API**:
  * Channel Access Token / Channel Secret / 通知先 `targetId`（Group ID または User ID）を設定。
  * 受信許可する送信元 ID を `allowedSourceIds` にカンマ区切りで設定（空欄時は `targetId` からのメッセージのみ受理し、第三者からの投稿を遮断）。
  * LINE Developers コンソールの Webhook URL に `https://<your-domain>/api/v1/webhooks/line` を登録。テキスト・ボイスメッセージ（自動文字起こし）を取り込めます。
* **Slack**:
  * Incoming Webhook URL（`https://hooks.slack.com/...`）および Events API 用の Signing Secret を設定。
  * 受信許可するチャンネル ID を `allowedChannelIds` に設定（未設定時は受信しません）。
  * Slack App の Request URL に `https://<your-domain>/api/v1/webhooks/slack` を登録。

---

## 6. 定期実行（Cron）の動作

`wrangler.jsonc` の `triggers.crons`（`*/15 * * * *`）により、15分ごとに以下が自動実行されます。

1. Google カレンダー / Microsoft Outlook（iCal / OAuth2）の予定同期
2. Google ドライブ / Microsoft OneDrive フォルダの写真同期
3. **見守り自動アラート**:
   * 朝のおはよう確認期限（`morningEndHour`）を過ぎてもチェックインが無い場合に通知（1日1回）
   * タブレットが 30 分以上オフラインの場合に通知（1日1回）
4. 7日以上前の古い Webhook 重複排除レコードの自動削除
