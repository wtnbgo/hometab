# HomeTab — 実家見守り用タブレットアプリ（オール PWA + Cloudflare 無料枠）

実家に配置する見守りタブレット（`/kiosk`）、家族スマホ用アプリ（`/family`）、Web管理画面（`/admin`）、外部アプリ・AIエージェント向け REST API（`/api/v1/*`）を **1つの Cloudflare Workers プロジェクト** として個人・無料で自前運用できる見守りシステムです。

## 実装済み機能一覧

### 実家タブレット (`/kiosk`)
* **キオスク常駐＆簡単ペアリング**: 6桁コードで登録後は自動ログイン維持、Screen Wake Lock でスリープ防止
* **見守りダッシュボード**: 特大時計・日付・Open-Meteo 天気予報（APIキー不要・服装/傘アドバイス付き）・共有カレンダー予定・写真スライドショー（無操作で全画面フォトフレーム化）
* **伝言メッセージ確認**: テキスト＆音声伝言、ワンタップ「きく」ボタン、自動既読化
* **細かい見守り機能**:
  * **朝のおはようボタン**: 朝の時間帯に表示され、押すと家族アプリ・LINE/Discord/Slack へ即通知
  * **夜間おやすみ減光**: 設定時間帯は淡い時計のみの暗画面に自動切替（タップで3分間復帰）
  * **新着伝言の自動再生・自動読み上げ**: 音声伝言は自動再生、テキスト伝言は日本語音声合成で自動読み上げ（夜間おやすみ時間帯の静音設定付き）
* **登録済み相手限定ビデオ通話**: WebRTC（Cloudflare Realtime TURN / STUN）＋信頼済み家族向けの自動応答（見守り通話）オプション

### 家族スマホ (`/family`)
* 実家タブレットのリアルタイム在席状態・本日のおはよう確認時刻・最終操作時刻
* **音声伝言（デフォルト）＆自動文字起こし**: Cloudflare Workers AI (Whisper) で録音音声を自動テキスト化
* テキスト伝言・既読確認・共通カレンダーへの予定登録・写真アップロード
* 実家との WebRTC ビデオ通話（Web Push 通知＋チャット通知から即応答）

### Web 管理画面 (`/admin`) & 外部連携 API (`/api/docs`)
* 6桁ペアリングコード発行・端末ごとの見守り詳細設定（リアルタイム反映）
* 家族メンバー招待リンク発行・通話許可／自動応答許可管理
* **外部アプリ・AIエージェント向け API キー管理**: スコープ制御付き Bearer API キー + OpenAPI 3.1 / Scalar UI (`/api/docs`)
* **共通外部サービス連携（AES-256-GCM 暗号化保存＋15分ごと Cron 自動同期）**:
  * Google カレンダー（非公開 iCal URL 読取 / OAuth 2.0 双方向同期）
  * Google ドライブ共有フォルダ（R2 キャッシュによる写真スライドショー自動同期）
  * Discord / LINE Messaging API / Slack（着信・おはよう・伝言通知＆Webhook からの伝言・音声取り込み）

## ドキュメント

* [自前サーバ設置ガイド（Cloudflare 無料枠）](docs/DEPLOY_GUIDE.md)
* [実家タブレットのキオスク運用ガイド](docs/KIOSK_SETUP.md)

## ローカル起動

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

`http://localhost:5173` を開くと初回セットアップウィザード (`/setup`) が開始されます。

## テスト・ビルド

```bash
npm run typecheck
npm test
npm run build
```
