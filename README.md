# HomeTab — 実家見守り用タブレットアプリ（オール PWA + Cloudflare 無料枠）

実家に配置する見守りタブレット（`/kiosk`）、家族スマホ用アプリ（`/family`）、Web 管理画面（`/admin`）、外部アプリ・AI エージェント向け REST API（`/api/v1/*`）を **1つの Cloudflare Workers プロジェクト** として個人・無料で自前運用できる見守りシステムです。

---

## 画面プレビュー

| 実家タブレット (`/kiosk`) | 家族スマホ (`/family`) |
| :---: | :---: |
| ![実家タブレットダッシュボード](docs/screenshots/04_kiosk_dashboard.png) | ![家族スマホアプリ](docs/screenshots/06_family_messages.png) |

その他の画面（初期セットアップ・夜間おやすみ減光・予定・写真・通話・管理画面）は `docs/screenshots/` に収録しています。

---

## 主な機能

### 実家タブレット (`/kiosk`)
* **キオスク常駐＆簡単ペアリング**: 6桁コードで登録後は自動ログイン維持。Screen Wake Lock でスリープ防止。管理画面から端末解除すると自動で再ペアリング画面へ復帰。
* **見守りダッシュボード**: 特大時計・日付・Open-Meteo 天気予報（APIキー不要・傘/気温アドバイス付き）・共有カレンダー予定（家庭タイムゾーン基準）・家族写真スライドショー（無操作で全画面フォトフレーム化）。
* **伝言メッセージ確認**: テキスト＆音声伝言、ワンタップ「きく」ボタン、自動既読化。
* **細かい見守り機能**:
  * **朝のおはようボタン**: 朝の時間帯に表示され、押すと家族アプリ・LINE/Discord/Slack へ即通知。
  * **見守り自動アラート**: 15分ごとの Cron で「朝のおはよう未確認（期限超過）」「30分以上オフライン」を検知し、1日1回家族へ自動通知。
  * **夜間おやすみ減光**: 設定時間帯は淡い時計のみの暗画面に自動切替（タップで3分間一時復帰）。
  * **新着伝言の自動再生・自動読み上げ**: 音声伝言は自動再生、テキスト伝言は日本語音声合成で自動読み上げ（夜間おやすみ時間帯の静音設定付き）。
* **登録済み相手限定ビデオ通話**: WebRTC（Cloudflare Realtime TURN / STUN）＋信頼済み家族向けの自動応答（見守り通話）オプション。自動応答は既定 OFF・夜間禁止既定 ON で、実家タブレット本体からもワンタップで一時停止可能。

### 家族スマホ (`/family`)
* 実家タブレットのリアルタイム在席状態・本日のおはよう確認時刻・最終操作時刻。
* **音声伝言（デフォルト）＆自動文字起こし**: Cloudflare Workers AI (Whisper) で録音音声を自動テキスト化。テキスト入力へもワンタップ切替。
* 既読確認・共通カレンダーへの予定登録・写真アップロード。
* 実家との WebRTC ビデオ通話（Web Push 通知・チャット通知・アプリ起動時の未応答着信自動検出に対応）。

### Web 管理画面 (`/admin`) & 外部連携 API (`/api/docs`)
* 6桁ペアリングコード発行・端末削除・端末ごとの見守り詳細設定（WebSocket で即時反映）。
* 家族メンバー招待リンク発行・名前変更・メンバー削除・通話許可／自動応答許可管理。
* **日英バイリンガル対応（デフォルト日本語）**: 初期セットアップ時・管理画面で家庭の標準言語を選択可能、各画面のヘッダーから端末ごとにワンタップ切替可能（天気アドバイス・音声読み上げ・文字起こし連動）。
* **外部アプリ・AI エージェント向け API キー管理**: スコープ制御付き Bearer API キー + 外部 CDN 不使用の安全な OpenAPI 3.1 リファレンス（`/api/docs`, `/api/openapi.json`）。
* **共通外部サービス連携（AES-256-GCM 暗号化保存＋15分ごと Cron 自動同期）**:
  * カレンダー連携（Google カレンダー / Microsoft Outlook 排他切替・iCal/ICS 読取または OAuth 2.0 双方向同期）
  * クラウド写真フォルダ連携（Google ドライブ / Microsoft OneDrive 排他切替・R2 キャッシュ・OneDrive は HEIC 自動変換対応）
  * Discord / LINE Messaging API / Slack（着信・おはよう・伝言通知＆Webhook からの伝言・音声取り込み）

---

## ドキュメント一覧

| ドキュメント | 内容 |
| :--- | :--- |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | 家族・管理者向け操作ガイド（初期設定〜iPhone/Android/PC の PWA 化＆通知設定〜日常の使い方） |
| [docs/DEPLOY_GUIDE.md](docs/DEPLOY_GUIDE.md) | Cloudflare 無料枠への自前サーバ設置・TURN・VAPID・外部連携手順 |
| [docs/KIOSK_SETUP.md](docs/KIOSK_SETUP.md) | 実家タブレットのキオスク化手順（Android Fully Kiosk / Chrome PWA / iPad） |
| [docs/API_AND_AGENTS.md](docs/API_AND_AGENTS.md) | 外部アプリ・AI エージェント向け REST API & Webhook 連携ガイド |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 全体アーキテクチャ・通信フロー・ディレクトリ構成・DB テーブル一覧 |
| [docs/SECURITY.md](docs/SECURITY.md) | セキュリティ設計・認証認可モデル・鍵管理・既知の制約 |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 利用ライブラリおよび外部サービスのライセンス表記 |

---

## ローカル起動

```bash
npm install
cp .dev.vars.example .dev.vars
# .dev.vars 内の APP_SECRET を32文字以上のランダム文字列へ書き換えてください
# （例: openssl rand -hex 32）
npm run db:migrate:local
npm run dev
```

`http://localhost:5173` を開くと初回セットアップウィザード (`/setup`) が開始されます。

> [!NOTE]
> `.dev.vars.example` のサンプル値 `REPLACE_WITH_...` のままでは、セキュリティ保護のため外部連携設定の暗号化保存が拒否されます。必ずランダムな32文字以上の文字列を設定してください。

## テスト・ビルド

```bash
npm run typecheck
npm test
npm run build
```

## ライセンス

[MIT License](LICENSE)（依存ライブラリ・外部サービスのライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください）
