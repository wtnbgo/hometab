# セキュリティ設計・運用ポリシー

HomeTab は高齢のご家族の生活空間に常設し、カメラ・マイク・生活リズム（安否情報）を扱うため、**「最小権限」「明示承認」「フェイルクローズド」**を原則に設計しています。

---

## 1. 認証・認可モデル（3系統）

| 主体 | 認証方式 | 権限境界 |
| :--- | :--- | :--- |
| **管理者 / 家族ユーザー** | `HttpOnly` / `SameSite=Lax` / 本番 `Secure` Cookie（DB には SHA-256 ハッシュのみ保存） | 管理 API は `adminOnly`。一般家族は自分宛ての通話・自分の伝言/写真削除に限定。 |
| **実家タブレット端末** | `X-Device-Token` / `Authorization: Device` ヘッダ（SHA-256 ハッシュ保存） | ダッシュボード取得・Heartbeat・おはよう確認・既読化・許可済み家族との通話・自身のプライバシー切替のみ。URL クエリでの端末トークン送信は禁止。 |
| **外部アプリ / AI エージェント** | `Authorization: Bearer ht_live_...`（SHA-256 ハッシュ保存） | 発行時に付与したスコープのみ許可。メディア配信（`/api/v1/media/*`）でも `photos:read` / `messages:read` を厳格検証。管理 API・通話 API へはアクセス不可。 |

### 一度限りの原子的消費と即時失効
* 6桁ペアリングコード（10分有効）、家族招待トークン（ハッシュ保存・7日有効）、Google OAuth `state`（10分有効）、WebSocket 接続チケット（30秒有効）はすべて SQLite の `UPDATE/DELETE ... RETURNING` で**原子的に1回限り消費**します。
* ログアウト・ユーザー削除・通話権限剥奪・端末解除時は、`RoomHub` Durable Object へ即時切断命令を送り、既存 WebSocket を `close(4001)` で強制終了します。

---

## 2. ビデオ通話と自動応答のプライバシー保護

* **当事者認可と承認前シグナル遮断**:
  * 通話開始時（`POST /api/v1/calls`）に登録済み・`canCall=true` の相手かを検証し、Durable Object の SQLite (`do_active_calls`) に発信者・着信者・未承認状態 (`accepted=0`) を登録します。
  * 着信当事者による `call:accept` が成立するまで、サーバ側で WebRTC `offer` / `answer` / `ice` を一切中継しません。
  * クライアント（`VideoCallModal`）側も明示的承認フラグが立つまで `offer` を無視し、`getUserMedia()` を呼びません。
* **見守り自動応答の多層ガード**:
  * 自動応答は **既定 OFF** です。
  * 「発信者の `canAutoAnswer=true`」「端末設定の `allowAutoAnswer=true`」「夜間おやすみ時間帯でないこと（`autoAnswerQuietDuringNight=true` 時）」の **3条件すべて** を満たすときだけ 3 秒カウントダウン付きで動作します。
  * 実家タブレット本体の画面下部にも **「自動応答ON / OFF」** ボタンを常設しており、ご本人がいつでも即座に停止できます。

---

## 3. 主要脆弱性への実装済み対策

* **本番初期セットアップ乗っ取り防止**: `localhost` 以外では環境変数 `SETUP_TOKEN` が未設定の場合 `/api/v1/setup` を `503` で拒否（fail-closed）し、家庭・管理者・セッションを D1 `batch` で原子的に初期化します。
* **CORS / CSRF / Origin 検証**: 任意 Origin 反射を行わず、同一オリジン（または `ALLOWED_ORIGINS` 完全一致）のみ許可。Cookie 認証の状態変更 API と `/ws` ハンドシェイクで `Origin` を検証します。
* **保存型 XSS 対策（メディア配信）**:
  * アップロードおよび Google ドライブ/LINE 取込時に実データの先頭バイト（マジックバイト）を検証し、許可された画像（JPEG/PNG/WebP/GIF）・音声（WebM/Ogg/M4A/WAV/MP3）以外（**SVG / HTML 含む**）を全面拒否します。
  * メディア配信時は DB レコード存在確認の上、`X-Content-Type-Options: nosniff`・`Content-Security-Policy: default-src 'none'; sandbox`・`Cache-Control: private, no-store` を付与します。
  * URL には無期限トークンを出さず、対象ファイル限定・30分有効の HMAC-SHA256 署名付き URL を使用します。
* **OAuth 2.0 CSRF 対策**: 256bit ランダム `state` を管理者 ID に紐付けて DB 保存し、callback で管理者セッションと `state` を照合・1回限り消費します。
* **Webhook 堅牢性 & 送信元認可**: LINE / Slack は最大 256KB で生ボディを読み取り、`crypto.subtle.verify()` で定時間検証を JSON パースより先に実行します。許可送信元リスト（`allowedSourceIds` / `allowedChannelIds`）で未許可の送信元を遮断し、`webhook_events` で再送重複を排除します。
* **SSRF 対策**: 外部 URL は HTTPS・443 番ポートのみ許可し、認証情報入り URL・プライベート IP・IPv4 射影 IPv6（`::ffff:...`）・メタデータ IP を拒否、サービス別ホスト許可リスト・`redirect: "error"`・タイムアウト・応答サイズ上限を適用します。
* **暗号鍵管理**: 外部連携設定は `APP_SECRET` から導出した AES-256-GCM で暗号化保存します。未設定・32文字未満・サンプル値（`REPLACE_WITH...` 等）は拒否します。
* **レート制限（永続・fail-closed）**: ログイン・ペアリング・招待・セットアップ・通話 API のレート制限を Durable Object SQLite (`do_rate_limits`) に永続化し、障害時は拒否側（fail-closed）に倒します。
* **ブラウザ防御ヘッダ**: `public/_headers` および Worker ミドルウェアで CSP、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Permissions-Policy` を付与します。`/api/docs` は外部 CDN スクリプトを一切読み込まない自前 HTML です。

---

## 4. 既知の制約と運用上の推奨事項

1. **PBKDF2 反復回数（100,000 回）**: Cloudflare Workers の Web Crypto API は PBKDF2 の上限が 100,000 回のため、同上限値＋ダミー KDF による時間差緩和＋128文字上限＋レート制限で防御しています。管理画面のさらなる強化には **Cloudflare Access（Zero Trust 無料枠）** の併用を推奨します。
2. **鍵ローテーション**: `APP_SECRET` を変更する場合は、変更後に管理画面から外部連携設定を再保存してください。
3. **依存関係の更新**: 本番バンドルに含まれない開発依存（`drizzle-kit` 等）を含め、定期的に `npm audit` とアップデート確認を行うことを推奨します。
4. **プライバシー同意**: 実家への設置前に、自動応答・音声自動再生・外部チャット通知の範囲について必ずご家族とご本人で合意のうえ運用してください。
