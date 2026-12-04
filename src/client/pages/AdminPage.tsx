import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Link2,
  MapPin,
  Pencil,
  Plus,
  Save,
  Tablet,
  Trash2,
  Users,
} from "lucide-react";
import { API_SCOPES, type ApiScope, type AppLanguage, type KioskSettings } from "@shared/schemas";
import { JAPAN_CITY_PRESETS } from "@shared/weather";
import type { ApiKeySummary, DeviceSummary, HouseholdInfo, UserSummary } from "@shared/types";
import { apiFetch } from "../lib/api";
import { LanguageSwitcher, useI18n } from "../lib/i18n";
import { IntegrationsPanel } from "../components/IntegrationsPanel";
import { HelpBanner, HelpDetails } from "../components/HelpTip";

type AdminTab = "devices" | "members" | "apikeys" | "integrations";

const API_SCOPE_DESCRIPTIONS: Record<ApiScope, { ja: string; en: string }> = {
  "dashboard:read": {
    ja: "天気・予定・伝言・写真・端末状態をまとめて読み取る",
    en: "Read weather, events, messages, photos, and tablet status together",
  },
  "device:read": {
    ja: "実家タブレットのオンライン状態・本日のおはよう確認時刻を取得",
    en: "Read tablet online status and today's morning check-in time",
  },
  "messages:read": {
    ja: "伝言一覧と音声ファイルを読み取る",
    en: "Read messages and audio files",
  },
  "messages:write": {
    ja: "テキスト・音声伝言を登録・削除する（送信者名に【外部】を自動付与）",
    en: "Create or delete messages (automatically prefixed with 【外部】)",
  },
  "calendar:read": {
    ja: "共通カレンダーの予定一覧を読み取る",
    en: "Read shared calendar events",
  },
  "calendar:write": {
    ja: "共通カレンダーへ予定を登録・更新・削除する（Google連携時は双方向反映）",
    en: "Create, update, or delete shared calendar events (two-way sync with Google)",
  },
  "photos:read": {
    ja: "スライドショー対象の写真一覧と画像データを読み取る",
    en: "Read slideshow photo list and image files",
  },
  "photos:write": {
    ja: "スライドショーへ写真をアップロード・削除する",
    en: "Upload or delete slideshow photos",
  },
};

export function AdminPage() {
  const navigate = useNavigate();
  const { lang, locale, setLang, tx } = useI18n();
  const [searchParams] = useSearchParams();
  const initialTab = (searchParams.get("tab") as AdminTab) || "devices";
  const [tab, setTab] = useState<AdminTab>(
    ["devices", "members", "apikeys", "integrations"].includes(initialTab) ? initialTab : "devices"
  );
  const [household, setHousehold] = useState<HouseholdInfo | null>(null);
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [invites, setInvites] = useState<
    Array<{ id: string; email: string | null; role: string; expiresAt: string; createdAt: string }>
  >([]);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editingUserName, setEditingUserName] = useState("");
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);

  // ペアリングコード発行
  const [newDeviceName, setNewDeviceName] = useState(() =>
    lang === "en" ? "Living Room Tablet" : "実家のリビングタブレット"
  );
  const [issuedCode, setIssuedCode] = useState<{ code: string; expiresAt: string } | null>(null);

  // 招待リンク発行
  const [inviteEmail, setInviteEmail] = useState("");
  const [issuedInviteUrl, setIssuedInviteUrl] = useState<string | null>(null);

  // APIキー発行
  const [apiKeyName, setApiKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ApiScope[]>([
    "dashboard:read",
    "messages:read",
    "messages:write",
    "calendar:read",
    "calendar:write",
  ]);
  const [issuedApiKey, setIssuedApiKey] = useState<string | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 3500);
  };

  const loadAll = useCallback(async () => {
    try {
      const [me, h, d, u, inv, k] = await Promise.all([
        apiFetch<{ principal?: { kind: string; user?: { id: string } } }>("/api/v1/auth/me"),
        apiFetch<{ household: HouseholdInfo }>("/api/v1/admin/household"),
        apiFetch<{ devices: DeviceSummary[] }>("/api/v1/devices"),
        apiFetch<{ users: UserSummary[] }>("/api/v1/admin/users"),
        apiFetch<{
          invites: Array<{ id: string; email: string | null; role: string; expiresAt: string; createdAt: string }>;
        }>("/api/v1/admin/invites"),
        apiFetch<{ apiKeys: ApiKeySummary[] }>("/api/v1/admin/api-keys"),
      ]);
      if (me.principal?.kind === "user" && me.principal.user) {
        setCurrentUserId(me.principal.user.id);
      }
      setHousehold(h.household);
      setDevices(d.devices);
      setUsers(u.users);
      setInvites(inv.invites);
      setApiKeys(k.apiKeys);
    } catch {
      navigate("/login", { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleIssuePairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ code: string; expiresAt: string }>("/api/v1/devices/pairing-codes", {
      method: "POST",
      body: JSON.stringify({ deviceName: newDeviceName }),
    });
    setIssuedCode(res);
    notify(tx("6桁のペアリングコードを発行しました", "6-digit pairing code generated"));
  };

  const handleUpdateDeviceSettings = async (deviceId: string, patch: Partial<KioskSettings>) => {
    const res = await apiFetch<{ settings: KioskSettings }>(`/api/v1/devices/${deviceId}/settings`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setDevices((prev) => prev.map((d) => (d.id === deviceId ? { ...d, settings: res.settings } : d)));
    notify(
      tx(
        "見守り・キオスク設定を保存し、タブレットへ即時反映しました",
        "Tablet settings saved and pushed live"
      )
    );
  };

  const handleDeleteDevice = async (deviceId: string, deviceName: string) => {
    if (
      !window.confirm(
        tx(
          `タブレット「${deviceName}」を削除（ペアリング解除）しますか？\n解除するとタブレットは再ペアリング画面に戻ります。`,
          `Unpair and delete tablet "${deviceName}"?\nThe tablet will return to the pairing screen.`
        )
      )
    ) {
      return;
    }
    await apiFetch(`/api/v1/devices/${deviceId}`, { method: "DELETE" });
    setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    notify(tx(`タブレット「${deviceName}」を削除しました`, `Deleted tablet "${deviceName}"`));
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ inviteUrl: string }>("/api/v1/admin/invites", {
      method: "POST",
      body: JSON.stringify({ email: inviteEmail || undefined, role: "family" }),
    });
    setIssuedInviteUrl(res.inviteUrl);
    setInviteEmail("");
    await loadAll();
    notify(tx("家族招待リンクを発行しました", "Family invite link generated"));
  };

  const handleDeleteInvite = async (inviteId: string) => {
    await apiFetch(`/api/v1/admin/invites/${inviteId}`, { method: "DELETE" });
    setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    notify(tx("未使用の招待リンクを取り消しました", "Unused invite revoked"));
  };

  const handleToggleUserPerm = async (
    userId: string,
    patch: { canCall?: boolean; canAutoAnswer?: boolean }
  ) => {
    await apiFetch(`/api/v1/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...patch } : u)));
    notify(tx("権限を更新しました", "Permissions updated"));
  };

  const handleSaveUserName = async (userId: string) => {
    const trimmed = editingUserName.trim();
    if (!trimmed) return;
    await apiFetch(`/api/v1/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ name: trimmed }),
    });
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, name: trimmed } : u)));
    setEditingUserId(null);
    notify(tx(`表示名を「${trimmed}」に変更しました`, `Display name updated to "${trimmed}"`));
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    if (
      !window.confirm(
        tx(
          `家族メンバー「${userName}」を削除しますか？\n削除するとこのアカウントはログインできなくなります。`,
          `Remove family member "${userName}"?\nThey will no longer be able to sign in.`
        )
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/v1/admin/users/${userId}`, { method: "DELETE" });
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      notify(tx(`家族メンバー「${userName}」を削除しました`, `Removed member "${userName}"`));
    } catch (err) {
      notify(err instanceof Error ? err.message : tx("削除に失敗しました", "Failed to delete"));
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyName.trim() || selectedScopes.length === 0) return;
    const res = await apiFetch<{ key: string }>("/api/v1/admin/api-keys", {
      method: "POST",
      body: JSON.stringify({ name: apiKeyName.trim(), scopes: selectedScopes }),
    });
    setIssuedApiKey(res.key);
    setApiKeyName("");
    await loadAll();
    notify(
      tx(
        "新しい API キーを発行しました（今だけコピーできます）",
        "New API key created (copy it now — shown once)"
      )
    );
  };

  const handleRevokeApiKey = async (id: string) => {
    await apiFetch(`/api/v1/admin/api-keys/${id}`, { method: "DELETE" });
    await loadAll();
    notify(tx("API キーを失効しました", "API key revoked"));
  };

  const handleSaveHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!household) return;
    await apiFetch("/api/v1/admin/household", {
      method: "PATCH",
      body: JSON.stringify({
        householdName: household.householdName,
        language: household.language,
        locationName: household.locationName,
        lat: household.lat,
        lon: household.lon,
      }),
    });
    setLang(household.language, false);
    notify(tx("家庭・言語・地域設定を保存しました", "Household, language & location settings saved"));
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => notify(tx("クリップボードにコピーしました", "Copied to clipboard")));
  };

  return (
    <div className="safe-bottom min-h-screen bg-slate-100 pb-12">
      <header className="safe-header sticky top-0 z-20 bg-slate-900 px-4 pb-4 text-white shadow">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/family"
              className="shrink-0 rounded-xl bg-white/10 p-2 text-slate-200 hover:bg-white/20"
              title={tx("家族画面へ戻る", "Back to Family App")}
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold">{tx("HomeTab 管理画面", "HomeTab Admin")}</h1>
              <p className="truncate text-xs text-slate-300">{household?.householdName ?? ""}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LanguageSwitcher variant="dark" />
            <Link
              to="/kiosk"
              className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
            >
              <Tablet className="h-4 w-4" />
              <span className="hidden sm:inline">{tx("キオスク画面を開く", "Open Kiosk")}</span>
              <span className="sm:hidden">{tx("キオスク", "Kiosk")}</span>
            </Link>
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 sm:flex"
            >
              <ExternalLink className="h-4 w-4" />
              API Docs
            </a>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl p-4">
        {/* タブ切替 */}
        <div className="mb-6 flex flex-wrap gap-2">
          {[
            { key: "devices" as const, label: tx("端末・見守り設定", "Tablets & Care"), icon: Tablet },
            { key: "members" as const, label: tx("家族メンバー", "Family Members"), icon: Users },
            { key: "apikeys" as const, label: tx("API・エージェント連携", "API & Agents"), icon: KeyRound },
            { key: "integrations" as const, label: tx("言語・地域・外部連携", "Language, Region & Integrations"), icon: Link2 },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                  tab === item.key
                    ? "bg-teal-600 text-white shadow"
                    : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        {toast && (
          <div className="mb-4 rounded-xl bg-teal-600 px-4 py-3 text-sm font-bold text-white shadow">
            {toast}
          </div>
        )}

        {/* 1. 端末・見守り設定 */}
        {tab === "devices" && (
          <div className="space-y-6">
            <HelpBanner
              title={tx(
                "この画面でできること：実家タブレットの登録と、毎日の見守り動作の調整",
                "What you can do here: Pair home tablets and adjust daily care settings"
              )}
              summary={tx(
                "実家に置くタブレットをペアリングし、夜間減光・朝のおはようボタン・伝言の自動読み上げ・自動応答などの動作を遠隔から変更できます。変更は保存と同時にタブレットへ即時反映されます。",
                "Pair tablets and remotely adjust night dimming, morning check-in button, automatic message playback, and auto-answer privacy. Changes apply to the tablet immediately."
              )}
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>{tx("ペアリング手順：", "Pairing steps: ")}</strong>
                    {tx(
                      "下で「6桁コードを発行」し、実家タブレットで /kiosk を開いて入力します。一度登録すれば電源を入れ直しても自動でログイン状態を維持します。",
                      "Generate a 6-digit code below and enter it on the tablet at /kiosk. Once paired, it stays signed in across reboots."
                    )}
                  </li>
                  <li>
                    <strong>{tx("自動見守りアラート：", "Automatic safety alerts: ")}</strong>
                    {tx(
                      "15分ごとの定期チェックで「朝のおはよう確認期限を過ぎても未押下」「30分以上オフライン」を検知すると、家族スマホや連携チャットへ1日1回通知します。",
                      "Every 15 minutes, the server checks for missed morning check-ins or tablets offline over 30 min and sends a daily alert."
                    )}
                  </li>
                  <li>
                    <strong>{tx("端末を「削除」すると：", "Deleting a tablet: ")}</strong>
                    {tx(
                      "そのタブレットの接続が即時切断され、再ペアリング画面に戻ります（機種変更や撤去時に利用します）。",
                      "Immediately disconnects the tablet and returns it to the pairing screen (use when replacing or removing a device)."
                    )}
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-900">
                  {tx("新しい実家タブレットをペアリング", "Pair a New Home Tablet")}
                </h2>
                <HelpDetails label={tx("ペアリングとは？", "What is pairing?")}>
                  {tx(
                    "実家タブレットでパスワード入力をしなくて済むように、一時的な6桁番号で端末専用の認証キーを発行する仕組みです。コードは10分間・1回限り有効です。",
                    "Issues a dedicated device token using a temporary 6-digit code so you don't need to type passwords on the tablet. Each code is valid once for 10 minutes."
                  )}
                </HelpDetails>
              </div>
              <p className="mt-1 text-sm text-slate-500">
                {tx(
                  "発行した6桁コードを実家タブレットの /kiosk 画面で入力すると自動で常時接続されます。",
                  "Enter the generated 6-digit code on the tablet's /kiosk page to connect automatically."
                )}
              </p>
              <form onSubmit={handleIssuePairingCode} className="mt-4 flex flex-wrap gap-3">
                <input
                  type="text"
                  required
                  value={newDeviceName}
                  onChange={(e) => setNewDeviceName(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                  placeholder={tx("端末の名前（例: 実家の居間タブレット）", "Tablet name (e.g., Living Room Tablet)")}
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  <Plus className="h-4 w-4" />
                  {tx("6桁コードを発行", "Generate 6-Digit Code")}
                </button>
              </form>

              {issuedCode && (
                <div className="mt-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 text-center">
                  <p className="text-xs font-bold text-amber-800">
                    {tx(
                      "タブレットに入力する6桁ペアリングコード（10分間・1回限り有効）",
                      "Enter this 6-digit code on the tablet (valid once for 10 minutes)"
                    )}
                  </p>
                  <div className="mt-2 text-5xl font-extrabold tracking-[0.35em] text-slate-900">
                    {issuedCode.code}
                  </div>
                </div>
              )}
            </section>

            {/* 登録済みタブレットと細かい見守り設定 */}
            {devices.map((dev) => (
              <section key={dev.id} className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">{dev.name}</h3>
                    <p className="text-xs text-slate-500">
                      {tx("状態:", "Status:")} {dev.online ? tx("オンライン", "Online") : tx("オフライン", "Offline")} /{" "}
                      {tx("最終通信:", "Last seen:")}{" "}
                      {dev.lastSeenAt ? new Date(dev.lastSeenAt).toLocaleString(locale) : tx("未接続", "Never")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteDevice(dev.id, dev.name)}
                    className="flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    {tx("タブレットを削除", "Remove Tablet")}
                  </button>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {/* 伝言の自動再生・自動読み上げ */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">
                        {tx("伝言の自動再生・自動読み上げ", "Auto-Play & Read-Aloud")}
                      </h4>
                      <HelpDetails>
                        {tx(
                          "新しい伝言が届いた瞬間に、実家タブレット側でボタンを押さなくても音声を流す機能です。ブラウザ仕様上、タブレット起動後に画面上部の案内バーを1回タップ（または Fully Kiosk で自動再生許可）しておくと動作します。",
                          "Automatically plays incoming voice messages or reads text messages aloud without tapping. Tap the unlock banner once on the tablet (or enable autoplay in Fully Kiosk)."
                        )}
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>{tx("新着の音声伝言を自動再生", "Auto-play incoming voice messages")}</div>
                        <p className="text-[11px] text-slate-500">
                          {tx("家族が録音した声を到着後すぐ再生します", "Plays recorded family voices immediately on arrival")}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={dev.settings.autoPlayVoiceMessages}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { autoPlayVoiceMessages: e.target.checked })
                        }
                        className="h-5 w-5 shrink-0"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>{tx("新着のテキスト伝言を音声読み上げ", "Read incoming text messages aloud")}</div>
                        <p className="text-[11px] text-slate-500">
                          {tx("文字の伝言を合成音声で読み上げます", "Speaks text messages using browser speech synthesis")}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={dev.settings.autoReadTextMessages}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { autoReadTextMessages: e.target.checked })
                        }
                        className="h-5 w-5 shrink-0"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>{tx("夜間おやすみ時間帯は自動再生を控える", "Mute auto-play during night hours")}</div>
                        <p className="text-[11px] text-slate-500">
                          {tx("睡眠を妨げないよう夜間は画面表示のみにします", "Displays silently at night so sleep isn't disturbed")}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={dev.settings.quietDuringNight}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { quietDuringNight: e.target.checked })
                        }
                        className="h-5 w-5 shrink-0"
                      />
                    </label>
                  </div>

                  {/* 夜間おやすみ減光 */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">
                        {tx("夜間おやすみ減光（ナイトモード）", "Night Dimming Mode")}
                      </h4>
                      <HelpDetails>
                        {tx(
                          "就寝中に画面が眩しくならないよう、指定時間帯は暗い画面＋淡い時計表示へ自動切替します。画面をタップすれば3分間だけ元の明るさに戻ります。日をまたぐ設定（例: 22時〜6時）にも対応しています。",
                          "Automatically switches to a dark dim clock during sleep hours. Tapping wakes the screen for 3 minutes. Supports overnight ranges (e.g., 22:00 - 06:00)."
                        )}
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>{tx("夜間減光を有効にする", "Enable night dimming")}</span>
                      <input
                        type="checkbox"
                        checked={dev.settings.nightModeEnabled}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { nightModeEnabled: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                    <div className="flex items-center gap-2 text-sm">
                      <span>{tx("開始", "From")}</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={dev.settings.nightStartHour}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { nightStartHour: Number(e.target.value) })
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                      <span>{tx("時 〜 終了", ":00 to")}</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={dev.settings.nightEndHour}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { nightEndHour: Number(e.target.value) })
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                      <span>{tx("時", ":00")}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {tx(
                        "例：22時〜6時（夜10時から翌朝6時まで暗い画面になります）",
                        "Example: 22 to 6 (dims screen from 10 PM until 6 AM)"
                      )}
                    </p>
                  </div>

                  {/* 朝のおはようボタン */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">
                        {tx("朝のおはようボタン（安否確認）", "Morning Check-In Button")}
                      </h4>
                      <HelpDetails>
                        {tx(
                          "指定時間帯に大きな「おはよう！（今日も元気だよ）」ボタンを表示します。押されると家族アプリやチャットへ通知され、終了時刻を過ぎても押されなかった場合は自動で未確認アラートが届きます。",
                          "Displays a large Good Morning button during the configured hours. Sends a confirmation when tapped, or an alert if missed after the end hour."
                        )}
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>{tx("おはようボタンを表示する", "Show Morning Check-In button")}</span>
                      <input
                        type="checkbox"
                        checked={dev.settings.morningCheckinEnabled}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { morningCheckinEnabled: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                    <div className="flex items-center gap-2 text-sm">
                      <span>{tx("表示時間", "Hours")}</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={dev.settings.morningStartHour}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { morningStartHour: Number(e.target.value) })
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                      <span>{tx("時 〜", ":00 to")}</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={dev.settings.morningEndHour}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { morningEndHour: Number(e.target.value) })
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                      <span>{tx("時", ":00")}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {tx(
                        "終了時刻を過ぎても未確認の場合、家族へ自動アラートを送信します",
                        "Sends an automatic alert to family if not tapped by the end hour"
                      )}
                    </p>
                  </div>

                  {/* 写真スライドショー */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">
                        {tx("写真スライドショー & フォトフレーム", "Photo Slideshow & Frame")}
                      </h4>
                      <HelpDetails>
                        {tx(
                          "家族スマホや Google ドライブから追加された写真を順番に表示します。一定時間タブレットを触らないと全面フォトフレーム表示へ切り替わり、画面タップまたは新着伝言の到着で元のダッシュボードへ戻ります。",
                          "Cycles through family photos. After the idle timeout, switches to a fullscreen photo frame and returns on tap or incoming message."
                        )}
                      </HelpDetails>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>{tx("写真切替間隔（秒）", "Slideshow interval (sec)")}</div>
                        <p className="text-[11px] text-slate-500">
                          {tx("5〜300秒で次の写真へ切り替わります", "Advances to next photo every 5-300 seconds")}
                        </p>
                      </div>
                      <input
                        type="number"
                        min={5}
                        max={300}
                        value={dev.settings.slideshowIntervalSec}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, {
                            slideshowIntervalSec: Number(e.target.value),
                          })
                        }
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>{tx("無操作で全面フォトフレーム化（秒）", "Fullscreen photo frame idle timeout (sec)")}</div>
                        <p className="text-[11px] text-slate-500">
                          {tx("0 にすると常にダッシュボード表示を維持します", "Set to 0 to always keep the dashboard visible")}
                        </p>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={3600}
                        value={dev.settings.photoFrameIdleSec}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, {
                            photoFrameIdleSec: Number(e.target.value),
                          })
                        }
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center"
                      />
                    </div>
                  </div>

                  {/* M-11: ビデオ通話の自動応答プライバシー制御 */}
                  <div className="space-y-3 rounded-xl bg-amber-50/70 p-4 md:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">
                        {tx("見守り自動応答のプライバシー制御", "Drop-In Auto-Answer Privacy")}
                      </h4>
                      <HelpDetails label={tx("自動応答の条件", "How auto-answer works")}>
                        <p>
                          {tx(
                            "実家側で「でる」ボタンを押さなくても3秒カウントダウン後に自動でテレビ電話がつながる見守り機能です。プライバシー保護のため、以下の3条件すべてが揃ったときだけ発動します：",
                            "Automatically answers incoming video calls after a 3-second countdown. For privacy, ALL THREE conditions must be true:"
                          )}
                        </p>
                        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                          <li>
                            {tx(
                              "「家族メンバー」タブで発信者の「自動応答許可」が ON",
                              "Caller has Auto-Answer permission ON in Family Members"
                            )}
                          </li>
                          <li>
                            {tx(
                              "このタブレットの「自動応答を許可する」が ON（既定 OFF）",
                              "This tablet allows auto-answer (OFF by default)"
                            )}
                          </li>
                          <li>
                            {tx(
                              "夜間禁止が ON の場合はおやすみ時間帯外であること",
                              "Outside night hours when night restriction is ON"
                            )}
                          </li>
                        </ol>
                        <p className="mt-1">
                          {tx(
                            "※実家タブレット本体の画面下部にも「自動応答ON / OFF」ボタンがあり、ご本人がいつでも即停止できます。",
                            "Note: The tablet also has a local Auto-Answer ON/OFF button so the resident can pause it anytime."
                          )}
                        </p>
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>
                        {tx(
                          "このタブレットで自動応答を許可する（既定OFF・実家タブレット側からも一時停止可能）",
                          "Allow auto-answer on this tablet (OFF by default; toggleable on tablet)"
                        )}
                      </span>
                      <input
                        type="checkbox"
                        checked={dev.settings.allowAutoAnswer}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { allowAutoAnswer: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                    <label className="flex items-center justify-between text-sm">
                      <span>
                        {tx(
                          "夜間おやすみ時間帯は自動応答を禁止する",
                          "Disable auto-answer during night hours"
                        )}
                      </span>
                      <input
                        type="checkbox"
                        checked={dev.settings.autoAnswerQuietDuringNight}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, {
                            autoAnswerQuietDuringNight: e.target.checked,
                          })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}

        {/* 2. 家族メンバー */}
        {tab === "members" && (
          <div className="space-y-6">
            <HelpBanner
              title={tx(
                "この画面でできること：家族の招待と、ビデオ通話できる相手の管理",
                "What you can do here: Invite family members and manage video call permissions"
              )}
              summary={tx(
                "実家タブレットとやり取りできる家族メンバーを招待し、誰がテレビ電話や見守り自動応答を使えるかを個別に制御します。ここに登録されていない第三者は一切アクセス・通話できません。",
                "Invite trusted family members and individually control who can place video calls or trigger auto-answer. Unregistered outsiders cannot access or call the tablet."
              )}
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>{tx("招待リンク：", "Invite links: ")}</strong>
                    {tx(
                      "7日間・1回限り有効です。メールアドレスを指定するとそのアドレス専用になり、空欄にするとリンクを受け取った家族が好きなアドレスで登録できます。",
                      "Valid once for 7 days. Specify an email to lock the invite to that address, or leave blank for any family member receiving the link."
                    )}
                  </li>
                  <li>
                    <strong>{tx("通話許可：", "Allow Calls: ")}</strong>
                    {tx(
                      "ON のメンバーだけが実家タブレットの画面下部「テレビ電話」ボタンに表示され、双方向のビデオ通話が可能です。",
                      "Only enabled members appear on the tablet's Video Call buttons and can make/receive calls."
                    )}
                  </li>
                  <li>
                    <strong>{tx("自動応答許可：", "Allow Auto-Answer: ")}</strong>
                    {tx(
                      "ON にしたメンバーからの発信のみ、実家タブレット側も許可している場合に自動応答（3秒カウントダウン後に接続）が有効になります。",
                      "Calls from enabled members can auto-answer after 3 seconds if the tablet also has auto-answer ON."
                    )}
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-lg font-bold text-slate-900">
                {tx("家族メンバーを招待", "Invite Family Member")}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {tx(
                  "発行したリンクを LINE やメールで家族へ送ると、各自のスマホからアカウント作成できます（7日間・1回限り有効）。",
                  "Share the generated link via chat or email so family members can create an account (valid once for 7 days)."
                )}
              </p>
              <form onSubmit={handleCreateInvite} className="mt-3 flex flex-wrap gap-3">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder={tx(
                    "メールアドレス（空欄なら誰でも使える招待リンクを発行）",
                    "Email (optional — leave blank for open invite link)"
                  )}
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  {tx("招待リンクを発行", "Generate Invite Link")}
                </button>
              </form>
              {issuedInviteUrl && (
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-teal-50 p-3">
                  <code className="flex-1 truncate text-xs text-teal-900">{issuedInviteUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText(issuedInviteUrl)}
                    className="flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {tx("コピー", "Copy")}
                  </button>
                </div>
              )}
              {invites.length > 0 && (
                <div className="mt-4 border-t border-slate-200 pt-3">
                  <p className="text-xs font-bold text-slate-600">
                    {tx(`未使用の招待リンク（${invites.length}件）`, `Pending Invites (${invites.length})`)}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                      >
                        <span className="text-slate-700">
                          {inv.email ? inv.email : tx("メールアドレス指定なし", "Any email")}{" "}
                          ({tx("期限:", "Expires:")} {new Date(inv.expiresAt).toLocaleDateString(locale)})
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteInvite(inv.id)}
                          className="font-bold text-rose-600 hover:underline"
                        >
                          {tx("取消", "Revoke")}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-900">
                  {tx("登録済みメンバー（ビデオ通話許可リスト）", "Registered Members (Video Call Allowlist)")}
                </h2>
                <HelpDetails label={tx("権限の違い", "Permission guide")}>
                  <strong>{tx("通話許可", "Allow Calls")}</strong>
                  {tx("＝双方向ビデオ通話の発着信を許可。", " = Can place & receive video calls. ")}
                  <strong>{tx("自動応答許可", "Auto-Answer")}</strong>
                  {tx(
                    "＝端末側の自動応答も ON のとき、実家側がボタンを押さずに接続することを許可（信頼できる主要家族のみ推奨）。",
                    " = Allowed to trigger drop-in auto-answer when tablet permits it (recommended for primary caregivers only)."
                  )}
                </HelpDetails>
              </div>
              <div className="space-y-3">
                {users.map((u) => {
                  const isSelf = u.id === currentUserId;
                  const isEditing = editingUserId === u.id;
                  return (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              maxLength={60}
                              value={editingUserName}
                              onChange={(e) => setEditingUserName(e.target.value)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveUserName(u.id)}
                              className="rounded-lg bg-teal-600 px-3 py-1 text-xs font-bold text-white"
                            >
                              {tx("保存", "Save")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUserId(null)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                            >
                              {tx("取消", "Cancel")}
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                            <span>{u.name}</span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                              {u.role}
                            </span>
                            {isSelf && (
                              <span className="rounded bg-teal-100 px-2 py-0.5 text-xs text-teal-800">
                                {tx("自分", "You")}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUserId(u.id);
                                setEditingUserName(u.name);
                              }}
                              className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                            >
                              <Pencil className="h-3 w-3" />
                              {tx("名前変更", "Rename")}
                            </button>
                          </div>
                        )}
                        <div className="mt-0.5 text-xs text-slate-500">{u.email}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={u.canCall}
                            onChange={(e) => void handleToggleUserPerm(u.id, { canCall: e.target.checked })}
                          />
                          {tx("通話許可", "Allow Calls")}
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={u.canAutoAnswer}
                            onChange={(e) =>
                              void handleToggleUserPerm(u.id, { canAutoAnswer: e.target.checked })
                            }
                          />
                          {tx("自動応答許可", "Auto-Answer")}
                        </label>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id, u.name)}
                            className="flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {tx("削除", "Delete")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* 3. API & エージェント連携 */}
        {tab === "apikeys" && (
          <div className="space-y-6">
            <HelpBanner
              title={tx(
                "この画面でできること：外部アプリや AI エージェントからの自動連携",
                "What you can do here: Connect external apps & AI agents via REST API"
              )}
              summary={tx(
                "服薬リマインドやゴミ出し案内を自動送信する AI エージェント、スマートホーム（Home Assistant 等）、自作スクリプトから HomeTab の REST API を安全に呼び出すための専用キーを発行します。",
                "Issue scoped API keys for AI agents (medication/trash reminders), Home Assistant, or custom scripts to securely call the HomeTab REST API."
              )}
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>{tx("最小権限の原則：", "Least privilege: ")}</strong>
                    {tx(
                      "用途に必要なスコープだけを選んでキーを発行してください（管理画面やビデオ通話の操作は API キーからは行えません）。",
                      "Select only the scopes needed. Admin and video call controls cannot be accessed via API keys."
                    )}
                  </li>
                  <li>
                    <strong>{tx("なりすまし防止：", "Sender attribution: ")}</strong>
                    {tx(
                      "API キー経由で送られた伝言には、送信者名の先頭に【外部】が自動で付きます。",
                      "Messages sent via API keys are automatically tagged with 【外部】 on the sender name."
                    )}
                  </li>
                  <li>
                    <strong>{tx("漏洩時：", "If leaked: ")}</strong>
                    {tx(
                      "一覧の「失効する」を押すと即座にそのキーは無効になります。",
                      "Click Revoke below to immediately invalidate a compromised key."
                    )}
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {tx("外部アプリ・AIエージェント用 API キー発行", "Issue API Key for Apps & AI Agents")}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {tx(
                      "任意のアプリや AI エージェントから伝言・予定・写真・安否状態へアクセスできます。",
                      "Access messages, events, photos, and check-in status from any app or AI agent."
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <HelpDetails label={tx("各スコープの意味", "Scope guide")}>
                    <ul className="space-y-1">
                      {API_SCOPES.map((s) => (
                        <li key={s}>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-800">{s}</code>:{" "}
                          {API_SCOPE_DESCRIPTIONS[s][lang]}
                        </li>
                      ))}
                    </ul>
                  </HelpDetails>
                  <a
                    href="/api/docs"
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {tx("OpenAPI 仕様書", "OpenAPI Docs")}
                  </a>
                </div>
              </div>

              <form onSubmit={handleCreateApiKey} className="mt-4 space-y-4">
                <input
                  type="text"
                  required
                  value={apiKeyName}
                  onChange={(e) => setApiKeyName(e.target.value)}
                  placeholder={tx(
                    "用途名（例: 毎朝の服薬リマインドエージェント）",
                    "Key name (e.g., Morning Medication Reminder Agent)"
                  )}
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  {API_SCOPES.map((scope) => {
                    const checked = selectedScopes.includes(scope);
                    return (
                      <label
                        key={scope}
                        title={API_SCOPE_DESCRIPTIONS[scope][lang]}
                        className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${
                          checked
                            ? "bg-teal-600 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={checked}
                          onChange={() =>
                            setSelectedScopes((prev) =>
                              prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
                            )
                          }
                        />
                        {scope}
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  {tx("API キーを発行", "Generate API Key")}
                </button>
              </form>

              {issuedApiKey && (
                <div className="mt-4 space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
                  <p className="text-xs font-bold text-amber-900">
                    {tx(
                      "このキーは再表示できません。必ず今コピーして安全な場所へ保存してください。",
                      "This key will only be shown once. Copy and store it securely now."
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 break-all rounded bg-white p-2 text-xs font-bold text-slate-900">
                      {issuedApiKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(issuedApiKey)}
                      className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white"
                    >
                      {tx("コピー", "Copy")}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-teal-200">
{`curl -X POST ${window.location.origin}/api/v1/messages \\
  -H "Authorization: Bearer ${issuedApiKey}" \\
  -H "Content-Type: application/json" \\
  -d '${lang === "en" ? '{"text":"Time to take your morning medicine!","senderName":"Care AI"}' : '{"text":"今日は燃えるゴミの日だよ！","senderName":"見守りAI"}'}`}
                  </pre>
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h3 className="mb-3 font-bold text-slate-900">{tx("発行済み API キー", "Issued API Keys")}</h3>
              <div className="space-y-2">
                {apiKeys.map((k) => (
                  <div
                    key={k.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3.5"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {k.name}{" "}
                        <code className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs">{k.keyPrefix}...</code>
                        {k.revokedAt && (
                          <span className="ml-2 rounded bg-rose-100 px-2 py-0.5 text-xs text-rose-700">
                            {tx("失効済み", "Revoked")}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {tx("スコープ:", "Scopes:")} {k.scopes.join(", ")} / {tx("最終利用:", "Last used:")}{" "}
                        {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString(locale) : tx("未使用", "Never")}
                      </div>
                    </div>
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeApiKey(k.id)}
                        className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                      >
                        {tx("失効する", "Revoke")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* 4. 家庭・言語・地域設定 & 外部サービス連携 */}
        {tab === "integrations" && (
          <div className="space-y-6">
            <HelpBanner
              title={tx(
                "この画面でできること：家庭の標準言語・天気地域設定と、外部サービス連携",
                "What you can do here: Household default language, weather location & external integrations"
              )}
              summary={tx(
                "家庭の標準言語（日本語 / English）、実家の所在地（天気予報）、およびカレンダー（Google / Outlook）・写真（Google ドライブ / OneDrive）・チャット（Discord / LINE / Slack）連携を設定します。",
                "Configure the household default language (Japanese / English), weather location, and optional integrations with Calendar (Google / Outlook), Cloud Photos (Google Drive / OneDrive), Discord, LINE, and Slack."
              )}
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>{tx("標準言語：", "Default language: ")}</strong>
                    {tx(
                      "実家タブレット・天気アドバイス・音声文字起こしの既定言語になります。各スマホのヘッダーの EN / 日本語 ボタンで個人ごとに切り替えることも可能です。",
                      "Sets the default language for the tablet, weather tips, and Whisper transcription. Individual users can also switch via the header toggle."
                    )}
                  </li>
                  <li>
                    <strong>{tx("認証情報の保護：", "Secret protection: ")}</strong>
                    {tx(
                      "入力したシークレットや Webhook URL は AES-256-GCM で暗号化して保存され、再表示時はマスク（••••••）されます。",
                      "Secrets and webhook URLs are encrypted with AES-256-GCM and masked on display."
                    )}
                  </li>
                  <li>
                    <strong>{tx("自動同期：", "Auto-sync: ")}</strong>
                    {tx(
                      "Google カレンダーと Google ドライブは 15 分ごとに自動同期されます（「今すぐ同期」で即時反映も可能）。",
                      "Google Calendar and Google Drive sync every 15 minutes (or immediately via Sync Now)."
                    )}
                  </li>
                </ul>
              }
            />

            {household && (
              <form
                onSubmit={handleSaveHousehold}
                className="space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                    <MapPin className="h-5 w-5 text-teal-600" />
                    {tx("家庭名・標準言語・天気予報の地域設定", "Household Name, Language & Weather Location")}
                  </h2>
                  <HelpDetails label={tx("地域・緯度経度の意味", "Location & language guide")}>
                    {tx(
                      "実家タブレットの上部に表示する天気予報（Open-Meteo、無料・APIキー不要）の取得と、標準表示言語・文字起こし言語に使います。",
                      "Used for the free Open-Meteo weather forecast on the tablet and for the household's default UI & transcription language."
                    )}
                  </HelpDetails>
                </div>

                {/* 家庭の標準言語 */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <Globe className="h-4 w-4 text-teal-600" />
                    {tx("家庭の標準言語 / Default Language", "Default Language / 家庭の標準言語")}
                  </label>
                  <div className="mt-2 grid max-w-xs grid-cols-2 gap-2">
                    {(["ja", "en"] as AppLanguage[]).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setHousehold({ ...household, language: code })}
                        className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                          household.language === code
                            ? "bg-teal-600 text-white shadow"
                            : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-teal-50"
                        }`}
                      >
                        {code === "ja" ? "日本語 (Japanese)" : "English"}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">
                    {tx("家庭・タブレットの表示名", "Household / Tablet Name")}
                  </label>
                  <input
                    type="text"
                    value={household.householdName}
                    onChange={(e) => setHousehold({ ...household, householdName: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {JAPAN_CITY_PRESETS.map((city) => {
                    const label = lang === "en" ? city.enName : city.name;
                    return (
                      <button
                        key={city.name}
                        type="button"
                        onClick={() =>
                          setHousehold({ ...household, locationName: label, lat: city.lat, lon: city.lon })
                        }
                        className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-teal-100"
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                      {tx("地域名（表示用）", "City / Region")}
                    </label>
                    <input
                      type="text"
                      value={household.locationName}
                      onChange={(e) => setHousehold({ ...household, locationName: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                      {tx("緯度（Latitude）", "Latitude")}
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={household.lat}
                      onChange={(e) => setHousehold({ ...household, lat: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                      {tx("経度（Longitude）", "Longitude")}
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={household.lon}
                      onChange={(e) => setHousehold({ ...household, lon: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  <Save className="h-4 w-4" />
                  {tx("保存する", "Save Settings")}
                </button>
              </form>
            )}

            <IntegrationsPanel onNotify={notify} />
          </div>
        )}
      </div>
    </div>
  );
}
