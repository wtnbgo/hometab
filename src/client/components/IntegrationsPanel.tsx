import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, RefreshCw, Save } from "lucide-react";
import { apiFetch } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { HelpDetails } from "./HelpTip";

interface IntegrationsApiResponse {
  oauthCallbackUrl: string;
  microsoftOauthCallbackUrl: string;
  webhooks: { line: string; slack: string; discord: string };
  integrations: {
    google_calendar: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: { icalUrl: string; clientId: string; clientSecret: string; calendarId: string };
    };
    outlook_calendar: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: {
        icalUrl: string;
        tenantId: string;
        clientId: string;
        clientSecret: string;
        calendarId: string;
      };
    };
    google_drive: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: { clientId: string; clientSecret: string; folderId: string };
    };
    onedrive: {
      enabled: boolean;
      hasOAuthToken: boolean;
      config: { tenantId: string; clientId: string; clientSecret: string; folderPath: string };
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
  const { tx } = useI18n();
  const [data, setData] = useState<IntegrationsApiResponse | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [calendarProvider, setCalendarProvider] = useState<"google_calendar" | "outlook_calendar">(
    "google_calendar"
  );
  const [photoProvider, setPhotoProvider] = useState<"google_drive" | "onedrive">("google_drive");
  const [initializedTabs, setInitializedTabs] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<IntegrationsApiResponse>("/api/v1/admin/integrations");
    setData(res);
    if (!initializedTabs) {
      if (res.integrations.outlook_calendar.enabled && !res.integrations.google_calendar.enabled) {
        setCalendarProvider("outlook_calendar");
      }
      if (res.integrations.onedrive.enabled && !res.integrations.google_drive.enabled) {
        setPhotoProvider("onedrive");
      }
      setInitializedTabs(true);
    }
  }, [initializedTabs]);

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
      onNotify(tx("連携設定を暗号化して保存しました", "Integration settings encrypted and saved"));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tx("保存に失敗しました", "Failed to save"));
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
      onNotify(err instanceof Error ? err.message : tx("実行に失敗しました", "Execution failed"));
    } finally {
      setBusyProvider(null);
    }
  };

  const startGoogleOAuth = async (target: "google_calendar" | "google_drive") => {
    try {
      const res = await apiFetch<{ url: string }>(`/api/v1/admin/integrations/google/oauth-url?target=${target}`);
      window.location.href = res.url;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tx("OAuth 開始に失敗しました", "Failed to start OAuth"));
    }
  };

  const startMicrosoftOAuth = async (target: "outlook_calendar" | "onedrive") => {
    try {
      const res = await apiFetch<{ url: string }>(`/api/v1/admin/integrations/microsoft/oauth-url?target=${target}`);
      window.location.href = res.url;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tx("OAuth 開始に失敗しました", "Failed to start OAuth"));
    }
  };

  const disconnectOAuth = async (
    target: "google_calendar" | "outlook_calendar" | "google_drive" | "onedrive"
  ) => {
    if (
      !window.confirm(
        tx(
          "保存済みの OAuth 認証トークンを削除して連携を切断しますか？",
          "Revoke the stored OAuth token and disconnect this integration?"
        )
      )
    ) {
      return;
    }
    setBusyProvider(target);
    try {
      await apiFetch(`/api/v1/admin/integrations/${target}/disconnect`, { method: "POST" });
      await load();
      onNotify(tx("OAuth 連携を切断しました", "OAuth integration disconnected"));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tx("切断に失敗しました", "Failed to disconnect"));
    } finally {
      setBusyProvider(null);
    }
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => onNotify(tx("コピーしました", "Copied")));
  };

  if (!data) {
    return <p className="text-sm text-slate-500">{tx("連携設定を読み込み中...", "Loading integrations...")}</p>;
  }

  const {
    google_calendar: gcal,
    outlook_calendar: outlook,
    google_drive: gdrive,
    onedrive,
    discord,
    line,
    slack,
  } = data.integrations;

  return (
    <div className="space-y-6">
      {/* 1. カレンダー連携（Google カレンダー / Microsoft Outlook 排他切替） */}
      <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">
                {tx("カレンダー連携（Google / Outlook）", "Calendar Integration (Google / Outlook)")}
              </h3>
              <HelpDetails label={tx("設定方法・各項目の意味", "Setup & field guide")}>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>{tx("排他仕様：", "Mutually exclusive: ")}</strong>
                    {tx(
                      "Google カレンダーと Microsoft Outlook のどちらか一方を有効にして利用します（片方を有効保存すると、もう片方は設定を保持したまま自動で OFF になります）。",
                      "Use either Google Calendar or Microsoft Outlook. Enabling one automatically pauses the other while keeping its saved settings."
                    )}
                  </li>
                  <li>
                    <strong>{tx("方式A（ICS / iCal URL）：", "Option A (ICS / iCal URL): ")}</strong>
                    {tx(
                      "Google の「iCal 形式の非公開アドレス」または Outlook Web の「カレンダーの公開 → ICS リンク」を貼るだけで、クラウドアプリ登録不要で予定を読み取れます（読取専用）。",
                      "Paste a Google Secret iCal URL or an Outlook published ICS link for quick read-only sync without cloud app setup."
                    )}
                  </li>
                  <li>
                    <strong>{tx("方式B（OAuth 2.0 双方向同期）：", "Option B (OAuth 2.0 Two-Way Sync): ")}</strong>
                    {tx(
                      "HomeTab で登録した予定も相手側カレンダーへ書き込めます。Outlook の場合、Microsoft Entra 管理センターでアプリ登録し（アカウント種類は「組織＋個人」推奨）、リダイレクト URI を登録してから Client ID / Secret を保存 →「Microsoft で認可」を押します。",
                      "Syncs events both ways. For Outlook, register an app in Microsoft Entra (choose accounts in any org + personal Microsoft accounts), add the Redirect URI below, save Client ID & Secret, and click Authorize."
                    )}
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <p className="text-xs text-slate-500">
              {tx(
                "Google または Outlook のどちらかを選択できます（15分ごとに自動同期・ICS 読取または OAuth 双方向）。",
                "Choose either Google Calendar or Microsoft Outlook (auto-syncs every 15 min via ICS or OAuth 2.0)."
              )}
            </p>
          </div>
        </div>

        {/* プロバイダ切替タブ */}
        <div className="mt-4 flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setCalendarProvider("google_calendar")}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              calendarProvider === "google_calendar" ? "bg-white text-slate-900 shadow" : "text-slate-600"
            }`}
          >
            <span>{tx("Google カレンダー", "Google Calendar")}</span>
            {gcal.enabled && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                {tx("使用中", "Active")}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCalendarProvider("outlook_calendar")}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              calendarProvider === "outlook_calendar" ? "bg-white text-slate-900 shadow" : "text-slate-600"
            }`}
          >
            <span>Microsoft Outlook</span>
            {outlook.enabled && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                {tx("使用中", "Active")}
              </span>
            )}
          </button>
        </div>

        {calendarProvider === "google_calendar" ? (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {tx("Google カレンダーを有効にする（Outlook は自動OFF）", "Enable Google Calendar (auto-disables Outlook)")}
              </span>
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
                {tx("有効", "Enabled")}
              </label>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600">
                {tx("方式A（かんたん読取）: 非公開 iCal (.ics) URL", "Option A (Read-only): Secret iCal (.ics) URL")}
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
                <span className="text-xs font-bold text-slate-700">
                  {tx("方式B（双方向同期）: Google OAuth 2.0", "Option B (Two-way sync): Google OAuth 2.0")}
                </span>
                {gcal.hasOAuthToken && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {tx("OAuth 接続済み", "OAuth Connected")}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate">
                  {tx("リダイレクト URI:", "Redirect URI:")} <code>{data.oauthCallbackUrl}</code>
                </span>
                <button
                  type="button"
                  onClick={() => copy(data.oauthCallbackUrl)}
                  className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-slate-200 hover:bg-slate-100"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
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
                  placeholder={tx("Calendar ID (例: primary)", "Calendar ID (e.g., primary)")}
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
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void startGoogleOAuth("google_calendar")}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                <ExternalLink className="h-4 w-4" />
                {tx("Google で認可", "Authorize with Google")}
              </button>
              <button
                type="button"
                disabled={busyProvider === "google_calendar"}
                onClick={() => void syncOrTest("google_calendar")}
                className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                <RefreshCw className="h-4 w-4" />
                {tx("今すぐ同期", "Sync Now")}
              </button>
              {gcal.hasOAuthToken && (
                <button
                  type="button"
                  disabled={busyProvider === "google_calendar"}
                  onClick={() => void disconnectOAuth("google_calendar")}
                  className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                >
                  {tx("OAuth 切断", "Disconnect")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {tx(
                  "Outlook カレンダーを有効にする（Google カレンダーは自動OFF）",
                  "Enable Outlook Calendar (auto-disables Google Calendar)"
                )}
              </span>
              <label className="flex items-center gap-2 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={outlook.enabled}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: { ...data.integrations, outlook_calendar: { ...outlook, enabled: e.target.checked } },
                    })
                  }
                  className="h-5 w-5"
                />
                {tx("有効", "Enabled")}
              </label>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600">
                {tx("方式A（かんたん読取）: Outlook 公開 ICS (.ics) URL", "Option A (Read-only): Outlook Published ICS (.ics) URL")}
              </label>
              <input
                type="url"
                value={outlook.config.icalUrl}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      outlook_calendar: { ...outlook, config: { ...outlook.config, icalUrl: e.target.value } },
                    },
                  })
                }
                placeholder="https://outlook.live.com/owa/calendar/.../calendar.ics"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="rounded-xl bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  {tx("方式B（双方向同期）: Microsoft Graph OAuth 2.0", "Option B (Two-way sync): Microsoft Graph OAuth 2.0")}
                </span>
                {outlook.hasOAuthToken && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {tx("OAuth 接続済み", "OAuth Connected")}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate">
                  {tx("リダイレクト URI:", "Redirect URI:")} <code>{data.microsoftOauthCallbackUrl}</code>
                </span>
                <button
                  type="button"
                  onClick={() => copy(data.microsoftOauthCallbackUrl)}
                  className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-slate-200 hover:bg-slate-100"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={outlook.config.clientId}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: {
                        ...data.integrations,
                        outlook_calendar: { ...outlook, config: { ...outlook.config, clientId: e.target.value } },
                      },
                    })
                  }
                  placeholder={tx("Application (Client) ID", "Application (Client) ID")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={outlook.config.clientSecret}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: {
                        ...data.integrations,
                        outlook_calendar: { ...outlook, config: { ...outlook.config, clientSecret: e.target.value } },
                      },
                    })
                  }
                  placeholder={tx("Client Secret 値（最大24ヶ月有効）", "Client Secret Value (max 24 mo expiry)")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={outlook.config.tenantId}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: {
                        ...data.integrations,
                        outlook_calendar: { ...outlook, config: { ...outlook.config, tenantId: e.target.value } },
                      },
                    })
                  }
                  placeholder={tx("Tenant ID（通常は common のまま）", "Tenant ID (usually 'common')")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={outlook.config.calendarId}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: {
                        ...data.integrations,
                        outlook_calendar: { ...outlook, config: { ...outlook.config, calendarId: e.target.value } },
                      },
                    })
                  }
                  placeholder={tx("Calendar ID（空欄でメインカレンダー）", "Calendar ID (blank = primary)")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyProvider === "outlook_calendar"}
                onClick={() => void save("outlook_calendar")}
                className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-700"
              >
                <Save className="h-4 w-4" />
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void startMicrosoftOAuth("outlook_calendar")}
                className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700"
              >
                <ExternalLink className="h-4 w-4" />
                {tx("Microsoft で認可", "Authorize with Microsoft")}
              </button>
              <button
                type="button"
                disabled={busyProvider === "outlook_calendar"}
                onClick={() => void syncOrTest("outlook_calendar")}
                className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                <RefreshCw className="h-4 w-4" />
                {tx("今すぐ同期", "Sync Now")}
              </button>
              {outlook.hasOAuthToken && (
                <button
                  type="button"
                  disabled={busyProvider === "outlook_calendar"}
                  onClick={() => void disconnectOAuth("outlook_calendar")}
                  className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                >
                  {tx("OAuth 切断", "Disconnect")}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. クラウド写真連携（Google ドライブ / Microsoft OneDrive 排他切替） */}
      <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">
                {tx("クラウド写真フォルダ連携（Google ドライブ / OneDrive）", "Cloud Photo Folder (Google Drive / OneDrive)")}
              </h3>
              <HelpDetails label={tx("設定方法・各項目の意味", "Setup & field guide")}>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>{tx("排他仕様：", "Mutually exclusive: ")}</strong>
                    {tx(
                      "Google ドライブと Microsoft OneDrive のどちらか一方を有効にして利用します（片方を有効保存すると、もう片方は自動で OFF になります）。",
                      "Use either Google Drive or Microsoft OneDrive. Enabling one automatically pauses the other."
                    )}
                  </li>
                  <li>
                    <strong>{tx("Google ドライブ：", "Google Drive: ")}</strong>
                    {tx(
                      "共有フォルダ URL の /drive/folders/ 以降のフォルダ ID を入力し、Google で認可します。",
                      "Paste the Folder ID from the Google Drive URL after /drive/folders/ and click Authorize."
                    )}
                  </li>
                  <li>
                    <strong>{tx("Microsoft OneDrive：", "Microsoft OneDrive: ")}</strong>
                    {tx(
                      "フォルダパス（例: /Pictures/HomeTab）を指定します。iPhone の HEIC 写真も OneDrive 側で自動生成される高画質 JPEG サムネイル経由でスライドショー表示できます。",
                      "Specify a folder path (e.g., /Pictures/HomeTab). iPhone HEIC photos are automatically fetched as JPEG via OneDrive thumbnails."
                    )}
                  </li>
                </ul>
              </HelpDetails>
            </div>
            <p className="text-xs text-slate-500">
              {tx(
                "指定フォルダに追加した写真を自動で R2 へキャッシュし、実家スライドショーへ表示します（15分ごとに自動同期）。",
                "Caches photos from your chosen cloud folder to R2 for the tablet slideshow (auto-syncs every 15 min)."
              )}
            </p>
          </div>
        </div>

        {/* プロバイダ切替タブ */}
        <div className="mt-4 flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setPhotoProvider("google_drive")}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              photoProvider === "google_drive" ? "bg-white text-slate-900 shadow" : "text-slate-600"
            }`}
          >
            <span>{tx("Google ドライブ", "Google Drive")}</span>
            {gdrive.enabled && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                {tx("使用中", "Active")}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setPhotoProvider("onedrive")}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
              photoProvider === "onedrive" ? "bg-white text-slate-900 shadow" : "text-slate-600"
            }`}
          >
            <span>Microsoft OneDrive</span>
            {onedrive.enabled && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                {tx("使用中", "Active")}
              </span>
            )}
          </button>
        </div>

        {photoProvider === "google_drive" ? (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {tx("Google ドライブを有効にする（OneDrive は自動OFF）", "Enable Google Drive (auto-disables OneDrive)")}
              </span>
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
                {tx("有効", "Enabled")}
              </label>
            </div>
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
                placeholder={tx("共有フォルダ ID", "Shared Folder ID")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyProvider === "google_drive"}
                onClick={() => void save("google_drive")}
                className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white"
              >
                <Save className="h-4 w-4" />
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void startGoogleOAuth("google_drive")}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white"
              >
                <ExternalLink className="h-4 w-4" />
                {tx("Google で認可", "Authorize with Google")}{" "}
                {gdrive.hasOAuthToken ? tx("(接続済)", "(Connected)") : ""}
              </button>
              <button
                type="button"
                disabled={busyProvider === "google_drive"}
                onClick={() => void syncOrTest("google_drive")}
                className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
              >
                <RefreshCw className="h-4 w-4" />
                {tx("今すぐ写真を同期", "Sync Photos Now")}
              </button>
              {gdrive.hasOAuthToken && (
                <button
                  type="button"
                  disabled={busyProvider === "google_drive"}
                  onClick={() => void disconnectOAuth("google_drive")}
                  className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                >
                  {tx("OAuth 切断", "Disconnect")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {tx("OneDrive を有効にする（Google ドライブは自動OFF）", "Enable OneDrive (auto-disables Google Drive)")}
              </span>
              <label className="flex items-center gap-2 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={onedrive.enabled}
                  onChange={(e) =>
                    setData({
                      ...data,
                      integrations: { ...data.integrations, onedrive: { ...onedrive, enabled: e.target.checked } },
                    })
                  }
                  className="h-5 w-5"
                />
                {tx("有効", "Enabled")}
              </label>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="truncate">
                {tx("リダイレクト URI:", "Redirect URI:")} <code>{data.microsoftOauthCallbackUrl}</code>
              </span>
              <button
                type="button"
                onClick={() => copy(data.microsoftOauthCallbackUrl)}
                className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold hover:bg-slate-200"
              >
                <Copy className="h-3 w-3" />
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={onedrive.config.clientId}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      onedrive: { ...onedrive, config: { ...onedrive.config, clientId: e.target.value } },
                    },
                  })
                }
                placeholder="Microsoft Application (Client) ID"
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={onedrive.config.clientSecret}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      onedrive: { ...onedrive, config: { ...onedrive.config, clientSecret: e.target.value } },
                    },
                  })
                }
                placeholder={tx("Client Secret 値（Outlook と同じアプリ可）", "Client Secret (can reuse Outlook app)")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={onedrive.config.tenantId}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      onedrive: { ...onedrive, config: { ...onedrive.config, tenantId: e.target.value } },
                    },
                  })
                }
                placeholder={tx("Tenant ID（通常は common のまま）", "Tenant ID (usually 'common')")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={onedrive.config.folderPath}
                onChange={(e) =>
                  setData({
                    ...data,
                    integrations: {
                      ...data.integrations,
                      onedrive: { ...onedrive, config: { ...onedrive.config, folderPath: e.target.value } },
                    },
                  })
                }
                placeholder={tx("フォルダパス (例: /Pictures/HomeTab)", "Folder path (e.g., /Pictures/HomeTab)")}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyProvider === "onedrive"}
                onClick={() => void save("onedrive")}
                className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white"
              >
                <Save className="h-4 w-4" />
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void startMicrosoftOAuth("onedrive")}
                className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white"
              >
                <ExternalLink className="h-4 w-4" />
                {tx("Microsoft で認可", "Authorize with Microsoft")}{" "}
                {onedrive.hasOAuthToken ? tx("(接続済)", "(Connected)") : ""}
              </button>
              <button
                type="button"
                disabled={busyProvider === "onedrive"}
                onClick={() => void syncOrTest("onedrive")}
                className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
              >
                <RefreshCw className="h-4 w-4" />
                {tx("今すぐ写真を同期", "Sync Photos Now")}
              </button>
              {onedrive.hasOAuthToken && (
                <button
                  type="button"
                  disabled={busyProvider === "onedrive"}
                  onClick={() => void disconnectOAuth("onedrive")}
                  className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                >
                  {tx("OAuth 切断", "Disconnect")}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Discord / LINE / Slack 通知＆双方向取り込み */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Discord */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">{tx("Discord 連携", "Discord")}</h3>
              <HelpDetails label="?">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>Webhook URL: </strong>
                    {tx(
                      "チャンネル設定 → 連携サービス → ウェブフックで発行した URL。実家からの着信・おはよう確認・見守りアラートを投稿します。",
                      "Channel Settings -> Integrations -> Webhooks URL. Receives incoming call, check-in, and safety alerts."
                    )}
                  </li>
                  <li>
                    <strong>{tx("受信用トークン：", "Inbound Token: ")}</strong>
                    {tx(
                      "Bot や自動化ツールから受信 URL へ伝言を送る際に X-HomeTab-Token ヘッダへ付ける合言葉（任意・ランダム文字列推奨）。",
                      "Secret value sent in X-HomeTab-Token header when posting messages from bots/automations."
                    )}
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
              placeholder={tx("Discord Webhook URL（通知の送信先）", "Discord Webhook URL (for alerts)")}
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
              placeholder={tx("受信用トークン（X-HomeTab-Token ヘッダ用・任意）", "Inbound Token (X-HomeTab-Token header)")}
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
              {tx("通知に伝言本文を含める（既定OFF）", "Include message body in alerts (default OFF)")}
            </label>
            <button
              type="button"
              onClick={() => copy(data.webhooks.discord)}
              className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
            >
              <span className="truncate">{tx("受信URL:", "Inbound URL:")} {data.webhooks.discord}</span>
              <Copy className="ml-1 h-3.5 w-3.5 shrink-0" />
            </button>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void save("discord")}
                className="flex-1 rounded-lg bg-teal-600 py-2 font-bold text-white"
              >
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("discord")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                {tx("テスト", "Test")}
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
                    <strong>Access Token / Secret: </strong>
                    {tx(
                      "LINE Developers の Messaging API チャネルから取得します。",
                      "Obtain from your LINE Developers Messaging API channel."
                    )}
                  </li>
                  <li>
                    <strong>{tx("通知先 Group / User ID：", "Target Group / User ID: ")}</strong>
                    {tx(
                      "着信・おはよう確認・見守りアラートを Push 送信する相手 ID。",
                      "Destination group or user ID for push alerts."
                    )}
                  </li>
                  <li>
                    <strong>{tx("受信許可する送信元 ID：", "Allowed Source IDs: ")}</strong>
                    {tx(
                      "第三者からの誤送信を防ぐため、ここで許可した ID（空欄時は通知先 ID のみ）からのテキスト・音声メッセージだけを実家伝言へ取り込みます。",
                      "Only messages from these IDs (or Target ID when blank) are accepted into the tablet."
                    )}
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
              placeholder={tx("通知先 Group ID / User ID", "Target Group ID / User ID")}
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
              placeholder={tx(
                "受信許可する送信元ID (カンマ区切り・空欄は通知先IDのみ)",
                "Allowed source IDs (comma-separated; blank = Target ID only)"
              )}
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
              {tx("通知に伝言本文を含める（既定OFF）", "Include message body in alerts (default OFF)")}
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
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("line")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                {tx("テスト", "Test")}
              </button>
            </div>
          </div>
        </section>

        {/* Slack */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">{tx("Slack 連携", "Slack")}</h3>
              <HelpDetails label="?">
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>Incoming Webhook URL: </strong>
                    {tx(
                      "通知を送るチャンネルの Webhook URL（https://hooks.slack.com/...）。",
                      "Channel Incoming Webhook URL (https://hooks.slack.com/...)."
                    )}
                  </li>
                  <li>
                    <strong>Signing Secret: </strong>
                    {tx(
                      "Slack App の Basic Information にある署名検証シークレット（Events API で投稿を取り込む際に必須）。",
                      "From Slack App Basic Information (required to verify Events API requests)."
                    )}
                  </li>
                  <li>
                    <strong>{tx("受信許可チャンネル ID：", "Allowed Channel IDs: ")}</strong>
                    {tx(
                      "安全のため、ここに登録したチャンネル（例: C01234567）の投稿のみ実家伝言へ取り込みます（空欄時は受信しません）。",
                      "Only posts from listed channel IDs (e.g., C01234567) are imported (blank = disabled)."
                    )}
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
              placeholder={tx("Signing Secret (Events API用)", "Signing Secret (for Events API)")}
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
              placeholder={tx("受信許可する Slack チャンネルID (例: C0123456)", "Allowed Slack Channel IDs (e.g., C0123456)")}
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
              {tx("通知に伝言本文を含める（既定OFF）", "Include message body in alerts (default OFF)")}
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
                {tx("保存", "Save")}
              </button>
              <button
                type="button"
                onClick={() => void syncOrTest("slack")}
                className="rounded-lg bg-slate-100 px-3 py-2 font-bold text-slate-700"
              >
                {tx("テスト", "Test")}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
