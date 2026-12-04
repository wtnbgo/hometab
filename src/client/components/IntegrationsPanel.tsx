import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, RefreshCw, Save } from "lucide-react";
import { apiFetch } from "../lib/api";
import { HelpDetails } from "./HelpTip";

interface IntegrationsApiResponse {
  oauthCallbackUrl: string;
  webhooks: { line: string; slack: string; discord: string };
  integrations: {
    google_calendar: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: { icalUrl: string; clientId: string; clientSecret: string; calendarId: string };
    };
    google_drive: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: { clientId: string; clientSecret: string; folderId: string };
    };
    discord: {
      enabled: boolean;
      config: {
        webhookUrl: string;
        inboundToken: string;
        notifyOnCheckin: boolean;
        notifyOnCall: boolean;
        notifyOnMessage: boolean;
        includeMessageBody: boolean;
      };
    };
    line: {
      enabled: boolean;
      config: {
        channelAccessToken: string;
        channelSecret: string;
        targetId: string;
        allowedSourceIds: string;
        notifyOnCheckin: boolean;
        notifyOnCall: boolean;
        notifyOnMessage: boolean;
        includeMessageBody: boolean;
      };
    };
    slack: {
      enabled: boolean;
      config: {
        webhookUrl: string;
        signingSecret: string;
        allowedChannelIds: string;
        notifyOnCheckin: boolean;
        notifyOnCall: boolean;
        notifyOnMessage: boolean;
        includeMessageBody: boolean;
      };
    };
  };
}

interface IntegrationsPanelProps {
  onNotify: (msg: string) => void;
}

export function IntegrationsPanel({ onNotify }: IntegrationsPanelProps) {
  const [data, setData] = useState<IntegrationsApiResponse | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<IntegrationsApiResponse>("/api/v1/admin/integrations");
    setData(res);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (provider: keyof IntegrationsApiResponse["integrations"]) => {
    if (!data) return;
    setBusyProvider(provider);
    try {
      const target = data.integrations[provider];
      await apiFetch(`/api/v1/admin/integrations/${provider}`, {
        method: "PUT",
        body: JSON.stringify({ enabled: target.enabled, config: target.config }),
      });
      await load();
      onNotify("連携設定を暗号化して保存しました");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setBusyProvider(null);
    }
  };

  const syncOrTest = async (provider: keyof IntegrationsApiResponse["integrations"]) => {
    setBusyProvider(provider);
    try {
      const res = await apiFetch<{ message: string }>(`/api/v1/admin/integrations/${provider}/sync`, {
        method: "POST",
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "実行に失敗しました");
    } finally {
      setBusyProvider(null);
    }
  };

  const startGoogleOAuth = async (target: "google_calendar" | "google_drive") => {
    try {
      const res = await apiFetch<{ url: string }>(`/api/v1/admin/integrations/google/oauth-url?target=${target}`);
      window.location.href = res.url;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "OAuth 開始に失敗しました");
    }
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => onNotify("コピーしました"));
  };

  if (!data) {
    return <p className="text-sm text-slate-500">連携設定を読み込み中...</p>;
  }

  const { google_calendar: gcal, google_drive: gdrive, discord, line, slack } = data.integrations;

  return (
    <div className="space-y-6">
      {/* 1. Google カレンダー */}
      <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">Google カレンダー連携</h3>
              <HelpDetails label="設定方法・各項目の意味">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>方式A（非公開 iCal URL）：</strong>Google カレンダーの「設定と共有」→「iCal 形式の非公開アドレス」を貼るだけで、予定を実家タブレットへ自動表示できます（読み取り専用・GCP 設定不要）。
                  </li>
                  <li>
                    <strong>方式B（Google OAuth 2.0）：</strong>HomeTab 側から登録した予定も Google カレンダーへ書き込める双方向同期です。Google Cloud Console で OAuth クライアントを作成し、表示されているリダイレクト URI を登録してから Client ID / Secret を保存 →「Google で認可」を押します。
                  </li>
                  <li>
                    <strong>Calendar ID：</strong>自分のメインカレンダーなら <code>primary</code>、家族共有カレンダーを使う場合はカレンダー設定画面の「カレンダー ID（<code>...@group.calendar.google.com</code>）」を入力します。
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <p className="text-xs text-slate-500">
              手軽な「非公開 iCal URL（読取同期）」または「Google OAuth2（双方向同期）」を選択できます（15分ごとに自動同期）。
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-bold">
            <input
              type="checkbox"
              checked={gcal.enabled}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: { ...data.integrations, google_calendar: { ...gcal, enabled: e.target.checked } },
                })
              }
              className="h-5 w-5"
            />
            有効
          </label>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-600">
              方式A（かんたん読取）: 非公開 iCal (.ics) URL
            </label>
            <input
              type="url"
              value={gcal.config.icalUrl}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    google_calendar: { ...gcal, config: { ...gcal.config, icalUrl: e.target.value } },
                  },
                })
              }
              placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-xl bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">方式B（双方向同期）: Google OAuth 2.0</span>
              {gcal.hasOAuthToken && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  OAuth 接続済み
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              リダイレクト URI: <code>{data.oauthCallbackUrl}</code>
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={gcal.config.clientId}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      google_calendar: { ...gcal, config: { ...gcal.config, clientId: e.target.value } },
                    },
                  })
                }
                placeholder="Client ID"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={gcal.config.clientSecret}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      google_calendar: { ...gcal, config: { ...gcal.config, clientSecret: e.target.value } },
                    },
                  })
                }
                placeholder="Client Secret"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={gcal.config.calendarId}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      google_calendar: { ...gcal, config: { ...gcal.config, calendarId: e.target.value } },
                    },
                  })
                }
                placeholder="Calendar ID (例: primary)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyProvider === "google_calendar"}
              onClick={() => void save("google_calendar")}
              className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-700"
            >
              <Save className="h-4 w-4" />
              保存
            </button>
            <button
              type="button"
              onClick={() => void startGoogleOAuth("google_calendar")}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
            >
              <ExternalLink className="h-4 w-4" />
              Google で認可
            </button>
            <button
              type="button"
              disabled={busyProvider === "google_calendar"}
              onClick={() => void syncOrTest("google_calendar")}
              className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              <RefreshCw className="h-4 w-4" />
              今すぐ同期
            </button>
          </div>
        </div>
      </section>

      {/* 2. Google ドライブ（写真スライドショー） */}
      <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">Google ドライブ共有フォルダ連携（写真）</h3>
              <HelpDetails label="設定方法・各項目の意味">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>目的：</strong>家族が Google ドライブの共有フォルダへ写真を入れるだけで、自動的に実家タブレットのスライドショーへ反映します（Google フォト API の自動列挙制限を回避する推奨方式です）。
                  </li>
                  <li>
                    <strong>共有フォルダ ID の調べ方：</strong>Google ドライブで対象フォルダを開いたときの URL <code>https://drive.google.com/drive/folders/<b>ここの文字列</b></code> を貼り付けます。
                  </li>
                  <li>
                    <strong>Client ID / Secret：</strong>Google カレンダーと同じ OAuth クライアントを利用でき、Google Cloud で「Google Drive API」を有効化してから「Google で認可」を押します。
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <p className="text-xs text-slate-500">
              家族共有フォルダに追加した写真を自動で R2 へキャッシュし、実家スライドショーへ表示します。
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-bold">
            <input
              type="checkbox"
              checked={gdrive.enabled}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: { ...data.integrations, google_drive: { ...gdrive, enabled: e.target.checked } },
                })
              }
              className="h-5 w-5"
            />
            有効
          </label>
        </div>

        <div className="mt-4 space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={gdrive.config.clientId}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    google_drive: { ...gdrive, config: { ...gdrive.config, clientId: e.target.value } },
                  },
                })
              }
              placeholder="Google Client ID"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={gdrive.config.clientSecret}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    google_drive: { ...gdrive, config: { ...gdrive.config, clientSecret: e.target.value } },
                  },
                })
              }
              placeholder="Google Client Secret"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={gdrive.config.folderId}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    google_drive: { ...gdrive, config: { ...gdrive.config, folderId: e.target.value } },
                  },
                })
              }
              placeholder="共有フォルダ ID"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void save("google_drive")}
              className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white"
            >
              <Save className="h-4 w-4" />
              保存
            </button>
            <button
              type="button"
              onClick={() => void startGoogleOAuth("google_drive")}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white"
            >
              <ExternalLink className="h-4 w-4" />
              Google で認可 {gdrive.hasOAuthToken ? "(接続済)" : ""}
            </button>
            <button
              type="button"
              onClick={() => void syncOrTest("google_drive")}
              className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
            >
              <RefreshCw className="h-4 w-4" />
              今すぐ写真を同期
            </button>
          </div>
        </div>
      </section>

      {/* 3. Discord / LINE / Slack 通知＆双方向取り込み */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Discord */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">Discord 連携</h3>
              <HelpDetails label="?">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>Webhook URL：</strong>チャンネル設定 → 連携サービス → ウェブフックで発行した URL。実家からの着信・おはよう確認・見守りアラートを投稿します。
                  </li>
                  <li>
                    <strong>受信用トークン：</strong>Bot や自動化ツールから受信 URL へ伝言を送る際に <code>X-HomeTab-Token</code> ヘッダへ付ける合言葉（任意・ランダム文字列推奨）。
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <input
              type="checkbox"
              checked={discord.enabled}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: { ...data.integrations, discord: { ...discord, enabled: e.target.checked } },
                })
              }
              className="h-5 w-5"
            />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <input
              type="text"
              value={discord.config.webhookUrl}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    discord: { ...discord, config: { ...discord.config, webhookUrl: e.target.value } },
                  },
                })
              }
              placeholder="Discord Webhook URL（通知の送信先）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={discord.config.inboundToken}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    discord: { ...discord, config: { ...discord.config, inboundToken: e.target.value } },
                  },
                })
              }
              placeholder="受信用トークン（X-HomeTab-Token ヘッダ用・任意）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={discord.config.includeMessageBody}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      discord: {
                        ...discord,
                        config: { ...discord.config, includeMessageBody: e.target.checked },
                      },
                    },
                  })
                }
              />
              通知に伝言本文を含める（既定OFF）
            </label>
            <button
              type="button"
              onClick={() => copy(data.webhooks.discord)}
              className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
            >
              <span className="truncate">受信URL: {data.webhooks.discord}</span>
              <Copy className="ml-1 h-3.5 w-3.5 shrink-0" />
            </button>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void save("discord")}
                className="flex-1 rounded-lg bg-teal-600 py-2 font-bold text-white"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("discord")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                テスト
              </button>
            </div>
          </div>
        </section>

        {/* LINE */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">LINE Messaging API</h3>
              <HelpDetails label="?">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>Access Token / Secret：</strong>LINE Developers の Messaging API チャネルから取得します。
                  </li>
                  <li>
                    <strong>通知先 Group / User ID：</strong>着信・おはよう確認・見守りアラートを Push 送信する相手 ID。
                  </li>
                  <li>
                    <strong>受信許可する送信元 ID：</strong>第三者からの誤送信を防ぐため、ここで許可した ID（空欄時は通知先 ID のみ）からのテキスト・音声メッセージだけを実家伝言へ取り込みます。
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <input
              type="checkbox"
              checked={line.enabled}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: { ...data.integrations, line: { ...line, enabled: e.target.checked } },
                })
              }
              className="h-5 w-5"
            />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <input
              type="text"
              value={line.config.channelAccessToken}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    line: { ...line, config: { ...line.config, channelAccessToken: e.target.value } },
                  },
                })
              }
              placeholder="Channel Access Token"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={line.config.channelSecret}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    line: { ...line, config: { ...line.config, channelSecret: e.target.value } },
                  },
                })
              }
              placeholder="Channel Secret"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={line.config.targetId}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    line: { ...line, config: { ...line.config, targetId: e.target.value } },
                  },
                })
              }
              placeholder="通知先 Group ID / User ID"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={line.config.allowedSourceIds}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    line: { ...line, config: { ...line.config, allowedSourceIds: e.target.value } },
                  },
                })
              }
              placeholder="受信許可する送信元ID (カンマ区切り・空欄は通知先IDのみ)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={line.config.includeMessageBody}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      line: { ...line, config: { ...line.config, includeMessageBody: e.target.checked } },
                    },
                  })
                }
              />
              通知に伝言本文を含める（既定OFF）
            </label>
            <button
              type="button"
              onClick={() => copy(data.webhooks.line)}
              className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
            >
              <span className="truncate">Webhook: {data.webhooks.line}</span>
              <Copy className="ml-1 h-3.5 w-3.5 shrink-0" />
            </button>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void save("line")}
                className="flex-1 rounded-lg bg-teal-600 py-2 font-bold text-white"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("line")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                テスト
              </button>
            </div>
          </div>
        </section>

        {/* Slack */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">Slack 連携</h3>
              <HelpDetails label="?">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>Incoming Webhook URL：</strong>通知を送るチャンネルの Webhook URL（<code>https://hooks.slack.com/...</code>）。
                  </li>
                  <li>
                    <strong>Signing Secret：</strong>Slack App の Basic Information にある署名検証シークレット（Events API で投稿を取り込む際に必須）。
                  </li>
                  <li>
                    <strong>受信許可チャンネル ID：</strong>安全のため、ここに登録したチャンネル（例: <code>C01234567</code>）の投稿のみ実家伝言へ取り込みます（空欄時は受信しません）。
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <input
              type="checkbox"
              checked={slack.enabled}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: { ...data.integrations, slack: { ...slack, enabled: e.target.checked } },
                })
              }
              className="h-5 w-5"
            />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <input
              type="text"
              value={slack.config.webhookUrl}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    slack: { ...slack, config: { ...slack.config, webhookUrl: e.target.value } },
                  },
                })
              }
              placeholder="Incoming Webhook URL"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={slack.config.signingSecret}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    slack: { ...slack, config: { ...slack.config, signingSecret: e.target.value } },
                  },
                })
              }
              placeholder="Signing Secret (Events API用)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              type="text"
              value={slack.config.allowedChannelIds}
              onChange={(e) =>
                setData({
                  ...data,
                  integrations: {
                    ...data.integrations,
                    slack: { ...slack, config: { ...slack.config, allowedChannelIds: e.target.value } },
                  },
                })
              }
              placeholder="受信許可する Slack チャンネルID (例: C0123456)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={slack.config.includeMessageBody}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      slack: { ...slack, config: { ...slack.config, includeMessageBody: e.target.checked } },
                    },
                  })
                }
              />
              通知に伝言本文を含める（既定OFF）
            </label>
            <button
              type="button"
              onClick={() => copy(data.webhooks.slack)}
              className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
            >
              <span className="truncate">Events URL: {data.webhooks.slack}</span>
              <Copy className="ml-1 h-3.5 w-3.5 shrink-0" />
            </button>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void save("slack")}
                className="flex-1 rounded-lg bg-teal-600 py-2 font-bold text-white"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("slack")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                テスト
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
