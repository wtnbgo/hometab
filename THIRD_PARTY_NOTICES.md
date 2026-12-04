# Third-Party Notices & Licenses

HomeTab 本体（このリポジトリ内のソースコード）は [MIT License](LICENSE) で提供されています。
本プロジェクトは以下のオープンソースライブラリおよび外部サービス・API を利用しています。各コンポーネントのライセンスはそれぞれの提供元に帰属します。

---

## 1. ランタイム依存ライブラリ（Production Dependencies）

| パッケージ | バージョン | ライセンス | リポジトリ |
| :--- | :--- | :--- | :--- |
| `drizzle-orm` | 0.41.0 | **Apache-2.0** | https://github.com/drizzle-team/drizzle-orm |
| `hono` | 4.13.23 | **MIT** | https://github.com/honojs/hono |
| `lucide-react` | 0.475.0 | **ISC** | https://github.com/lucide-icons/lucide |
| `react` | 19.3.1 | **MIT** | https://github.com/facebook/react |
| `react-dom` | 19.3.1 | **MIT** | https://github.com/facebook/react |
| `react-router-dom` | 7.18.7 | **MIT** | https://github.com/remix-run/react-router |
| `zod` | 3.25.76 | **MIT** | https://github.com/colinhacks/zod |

> **Apache-2.0 に関する注記**: `drizzle-orm` は Apache License 2.0 の下でライセンスされています。再配布時は同ライセンス条件（著作権表示・変更点の明示等）を遵守してください。

---

## 2. 開発・ビルド依存ライブラリ（Development Dependencies）

| パッケージ | バージョン | ライセンス | リポジトリ |
| :--- | :--- | :--- | :--- |
| `@cloudflare/vite-plugin` | 1.70.2 | **MIT** | https://github.com/cloudflare/workers-sdk |
| `@cloudflare/workers-types` | 5.20261127.1 | **MIT OR Apache-2.0** | https://github.com/cloudflare/workerd |
| `@tailwindcss/vite` | 4.3.5 | **MIT** | https://github.com/tailwindlabs/tailwindcss |
| `@types/react` | 19.3.3 | **MIT** | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | 19.3.0 | **MIT** | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@vitejs/plugin-react` | 4.3.4 | **MIT** | https://github.com/vitejs/vite-plugin-react |
| `drizzle-kit` | 0.30.6 | **MIT** | https://github.com/drizzle-team/drizzle-orm |
| `tailwindcss` | 4.3.5 | **MIT** | https://github.com/tailwindlabs/tailwindcss |
| `typescript` | 5.9.3 | **Apache-2.0** | https://github.com/microsoft/TypeScript |
| `vite` | 6.4.6 | **MIT** | https://github.com/vitejs/vite |
| `vitest` | 3.2.7 | **MIT** | https://github.com/vitest-dev/vitest |
| `wrangler` | 4.168.0 | **MIT OR Apache-2.0** | https://github.com/cloudflare/workers-sdk |

---

## 3. 利用する外部 API・クラウドサービスに関する注記

各自が自前設置・運用する際、以下の外部サービスおよびモデルの利用規約が適用されます。

* **Open-Meteo Weather API** (https://open-meteo.com/)
  * 個人・非商用利用は無料・API キー不要で利用可能です。データは **CC BY 4.0**（Attribution 4.0 International）で提供されているため、商用利用する場合は Open-Meteo の有料プランまたは利用規約をご確認ください。
* **Cloudflare Platform**（Workers / D1 / R2 / Durable Objects / Workers AI / Realtime TURN）
  * 各サービスの利用規約および無料枠条件に従います。音声文字起こしには Workers AI 上の OpenAI Whisper モデル（`@cf/openai/whisper-large-v3-turbo` / `@cf/openai/whisper`, MIT ベース）を利用しています。
* **Google Calendar API / Google Drive API**（任意連携）
  * Google API Services User Data Policy および利用規約に従います。
* **Discord / LINE Messaging API / Slack**（任意連携）
  * 各プラットフォームの開発者規約・Webhook/Bot 利用規約に従います。
* **Google Public STUN Server**（`stun.l.google.com:19302` 等、TURN 未設定時のフォールバック）
  * ベストエフォート提供のため、安定運用には自前の Cloudflare Realtime TURN 設定を推奨します。
