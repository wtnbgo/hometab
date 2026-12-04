# 自前サーバ設置ガイド（Cloudflare 無料枠）

HomeTab は **1つの Cloudflare Workers プロジェクト** にバックエンド API・Durable Objects・フロントエンド PWA がすべて含まれています。個人・家族利用ならすべて無料枠内で運用できます。

## 1. 前提準備

* Node.js 20+
* 無料の Cloudflare アカウント（R2 および Realtime TURN を利用する場合はカード登録が必要ですが、無料枠内なら請求 \$0 です）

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

### シークレット変数の登録

```bash
# 必須：32文字以上のランダムな暗号化シークレット（openssl rand -hex 32 等で生成）
npx wrangler secret put APP_SECRET

# 必須：本番環境での初期セットアップ乗っ取りを防止する一時トークン（未設定時は /api/v1/setup が 503 で停止）
npx wrangler secret put SETUP_TOKEN
```

> 初期セットアップ完了後、`/api/v1/setup` は自動的に閉じられます（`SETUP_TOKEN` は設定したままで問題ありません）。

### マイグレーション適用とデプロイ

```bash
npm run db:migrate:remote
npm run deploy
```

デプロイ完了後、表示された `https://hometab.<account>.workers.dev` を開くと **初期セットアップウィザード (`/setup`)** が起動します。

---

## 3. ビデオ通話（NAT越え TURN）の設定（任意・推奨）

同一 Wi-Fi 内や多くの環境では未設定でも STUN で P2P 通話できますが、実家ルーターや携帯回線（CGNAT）越しでも確実に繋ぐため **Cloudflare Realtime TURN（月 1TB 無料枠）** の設定を推奨します。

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

> 💡 VAPID を設定しない場合でも、管理画面で **Discord / LINE / Slack** を連携しておけば、実家からの着信時にチャットへ応答URL付き通知が届きます。

---

## 5. 共通外部サービスの連携手順

管理画面（`/admin` → **地域・外部サービス** タブ）から設定できます。認証情報はすべて `APP_SECRET` で AES-256-GCM 暗号化して D1 に保存されます。

* **Google カレンダー（かんたん読取）**: Google カレンダー設定 →「iCal 形式の非公開アドレス」を貼り付けて有効化。
* **Google カレンダー（双方向同期）& Google ドライブ（写真自動同期）**:
  1. Google Cloud Console で OAuth 2.0 クライアント ID（ウェブアプリケーション）を作成。
  2. 承認済みリダイレクト URI に `https://<your-domain>/api/v1/integrations/google/callback` を登録。
  3. 管理画面へ Client ID / Client Secret を保存し、「Google で認可」をクリック。
  4. 以後 15 分ごとの Cron トリガーで自動同期されます。
* **Discord / LINE / Slack**: 管理画面に表示される受信 Webhook URL を各サービス側へ登録すると、チャットからの投稿・LINE ボイスメッセージが自動で実家タブレットの伝言へ届きます。
