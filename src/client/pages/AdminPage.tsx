import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  ExternalLink,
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
import { API_SCOPES, type ApiScope, type KioskSettings } from "@shared/schemas";
import { JAPAN_CITY_PRESETS } from "@shared/weather";
import type { ApiKeySummary, DeviceSummary, HouseholdInfo, UserSummary } from "@shared/types";
import { apiFetch } from "../lib/api";
import { IntegrationsPanel } from "../components/IntegrationsPanel";
import { HelpBanner, HelpDetails } from "../components/HelpTip";

type AdminTab = "devices" | "members" | "apikeys" | "integrations";

const API_SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  "dashboard:read": "天気・予定・伝言・写真・端末状態をまとめて読み取る",
  "device:read": "実家タブレットのオンライン状態・本日のおはよう確認時刻を取得",
  "messages:read": "伝言一覧と音声ファイルを読み取る",
  "messages:write": "テキスト・音声伝言を登録・削除する（送信者名に【外部】を自動付与）",
  "calendar:read": "共通カレンダーの予定一覧を読み取る",
  "calendar:write": "共通カレンダーへ予定を登録・更新・削除する（Google連携時は双方向反映）",
  "photos:read": "スライドショー対象の写真一覧と画像データを読み取る",
  "photos:write": "スライドショーへ写真をアップロード・削除する",
};

export function AdminPage() {
  const navigate = useNavigate();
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
  const [newDeviceName, setNewDeviceName] = useState("実家のリビングタブレット");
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
    notify("6桁のペアリングコードを発行しました");
  };

  const handleUpdateDeviceSettings = async (deviceId: string, patch: Partial<KioskSettings>) => {
    const res = await apiFetch<{ settings: KioskSettings }>(`/api/v1/devices/${deviceId}/settings`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setDevices((prev) => prev.map((d) => (d.id === deviceId ? { ...d, settings: res.settings } : d)));
    notify("見守り・キオスク設定を保存し、タブレットへ即時反映しました");
  };

  const handleDeleteDevice = async (deviceId: string, deviceName: string) => {
    if (!window.confirm(`タブレット「${deviceName}」を削除（ペアリング解除）しますか？\n解除するとタブレットは再ペアリング画面に戻ります。`)) {
      return;
    }
    await apiFetch(`/api/v1/devices/${deviceId}`, { method: "DELETE" });
    setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    notify(`タブレット「${deviceName}」を削除しました`);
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
    notify("家族招待リンクを発行しました");
  };

  const handleDeleteInvite = async (inviteId: string) => {
    await apiFetch(`/api/v1/admin/invites/${inviteId}`, { method: "DELETE" });
    setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    notify("未使用の招待リンクを取り消しました");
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
    notify("権限を更新しました");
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
    notify(`表示名を「${trimmed}」に変更しました`);
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    if (!window.confirm(`家族メンバー「${userName}」を削除しますか？\n削除するとこのアカウントはログインできなくなります。`)) {
      return;
    }
    try {
      await apiFetch(`/api/v1/admin/users/${userId}`, { method: "DELETE" });
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      notify(`家族メンバー「${userName}」を削除しました`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "削除に失敗しました");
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
    notify("新しい API キーを発行しました（今だけコピーできます）");
  };

  const handleRevokeApiKey = async (id: string) => {
    await apiFetch(`/api/v1/admin/api-keys/${id}`, { method: "DELETE" });
    await loadAll();
    notify("API キーを失効しました");
  };

  const handleSaveHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!household) return;
    await apiFetch("/api/v1/admin/household", {
      method: "PATCH",
      body: JSON.stringify({
        householdName: household.householdName,
        locationName: household.locationName,
        lat: household.lat,
        lon: household.lon,
      }),
    });
    notify("家庭・地域設定を保存しました");
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => notify("クリップボードにコピーしました"));
  };

  return (
    <div className="safe-bottom min-h-screen bg-slate-100 pb-12">
      <header className="safe-header sticky top-0 z-20 bg-slate-900 px-4 pb-4 text-white shadow">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              to="/family"
              className="rounded-xl bg-white/10 p-2 text-slate-200 hover:bg-white/20"
              title="家族画面へ戻る"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">HomeTab 管理画面</h1>
              <p className="text-xs text-slate-300">{household?.householdName ?? ""}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/kiosk"
              className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
            >
              <Tablet className="h-4 w-4" />
              キオスク画面を開く
            </Link>
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20"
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
            { key: "devices" as const, label: "端末・見守り設定", icon: Tablet },
            { key: "members" as const, label: "家族メンバー", icon: Users },
            { key: "apikeys" as const, label: "API・エージェント連携", icon: KeyRound },
            { key: "integrations" as const, label: "地域・外部サービス", icon: Link2 },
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
              title="この画面でできること：実家タブレットの登録と、毎日の見守り動作の調整"
              summary="実家に置くタブレットをペアリングし、夜間減光・朝のおはようボタン・伝言の自動読み上げ・自動応答などの動作を遠隔から変更できます。変更は保存と同時にタブレットへ即時反映されます。"
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>ペアリング手順：</strong>下で「6桁コードを発行」し、実家タブレットで <code>/kiosk</code> を開いて入力します。一度登録すれば電源を入れ直しても自動でログイン状態を維持します。
                  </li>
                  <li>
                    <strong>自動見守りアラート：</strong>15分ごとの定期チェックで「朝のおはよう確認期限を過ぎても未押下」「30分以上オフライン」を検知すると、家族スマホや連携チャットへ1日1回通知します。
                  </li>
                  <li>
                    <strong>端末を「解除」すると：</strong>そのタブレットの接続が即時切断され、再ペアリング画面に戻ります（機種変更や撤去時に利用します）。
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-900">新しい実家タブレットをペアリング</h2>
                <HelpDetails label="ペアリングとは？">
                  実家タブレットでパスワード入力をしなくて済むように、一時的な6桁番号で端末専用の認証キーを発行する仕組みです。コードは<strong>10分間・1回限り</strong>有効です。
                </HelpDetails>
              </div>
              <p className="mt-1 text-sm text-slate-500">
                発行した6桁コードを実家タブレットの <code>/kiosk</code> 画面で入力すると自動で常時接続されます。
              </p>
              <form onSubmit={handleIssuePairingCode} className="mt-4 flex flex-wrap gap-3">
                <input
                  type="text"
                  required
                  value={newDeviceName}
                  onChange={(e) => setNewDeviceName(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                  placeholder="端末の名前（例: 実家の居間タブレット）"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  <Plus className="h-4 w-4" />
                  6桁コードを発行
                </button>
              </form>

              {issuedCode && (
                <div className="mt-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 text-center">
                  <p className="text-xs font-bold text-amber-800">タブレットに入力する6桁ペアリングコード（10分間・1回限り有効）</p>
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
                      状態: {dev.online ? "オンライン" : "オフライン"} / 最終通信:{" "}
                      {dev.lastSeenAt ? new Date(dev.lastSeenAt).toLocaleString("ja-JP") : "未接続"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteDevice(dev.id, dev.name)}
                    className="flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    タブレットを削除
                  </button>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {/* 伝言の自動再生・自動読み上げ */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">伝言の自動再生・自動読み上げ</h4>
                      <HelpDetails>
                        新しい伝言が届いた瞬間に、実家タブレット側でボタンを押さなくても音声を流す機能です。ブラウザ仕様上、タブレット起動後に画面上部の案内バーを1回タップ（または Fully Kiosk で自動再生許可）しておくと動作します。
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>新着の音声伝言を自動再生</div>
                        <p className="text-[11px] text-slate-500">家族が録音した声を到着後すぐ再生します</p>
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
                        <div>新着のテキスト伝言を音声読み上げ</div>
                        <p className="text-[11px] text-slate-500">文字の伝言を日本語の合成音声で読み上げます</p>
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
                        <div>夜間おやすみ時間帯は自動再生を控える</div>
                        <p className="text-[11px] text-slate-500">睡眠を妨げないよう夜間は画面表示のみにします</p>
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
                      <h4 className="font-bold text-slate-800">夜間おやすみ減光（ナイトモード）</h4>
                      <HelpDetails>
                        就寝中に画面が眩しくならないよう、指定時間帯は暗い画面＋淡い時計表示へ自動切替します。画面をタップすれば3分間だけ元の明るさに戻ります。日をまたぐ設定（例: 22時〜6時）にも対応しています。
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>夜間減光を有効にする</span>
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
                      <span>開始</span>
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
                      <span>時 〜 終了</span>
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
                      <span>時</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      例：22時〜6時（夜10時から翌朝6時まで暗い画面になります）
                    </p>
                  </div>

                  {/* 朝のおはようボタン */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">朝のおはようボタン（安否確認）</h4>
                      <HelpDetails>
                        指定時間帯に大きな「おはよう！（今日も元気だよ）」ボタンを表示します。押されると家族アプリやチャットへ通知され、終了時刻を過ぎても押されなかった場合は自動で未確認アラートが届きます。
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>おはようボタンを表示する</span>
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
                      <span>表示時間</span>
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
                      <span>時 〜</span>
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
                      <span>時</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      終了時刻を過ぎても未確認の場合、家族へ自動アラートを送信します
                    </p>
                  </div>

                  {/* 写真スライドショー */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-800">写真スライドショー & フォトフレーム</h4>
                      <HelpDetails>
                        家族スマホや Google ドライブから追加された写真を順番に表示します。一定時間タブレットを触らないと全面フォトフレーム表示へ切り替わり、画面タップまたは新着伝言の到着で元のダッシュボードへ戻ります。
                      </HelpDetails>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <div>
                        <div>写真切替間隔（秒）</div>
                        <p className="text-[11px] text-slate-500">5〜300秒で次の写真へ切り替わります</p>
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
                        <div>無操作で全面フォトフレーム化（秒）</div>
                        <p className="text-[11px] text-slate-500">0 にすると常にダッシュボード表示を維持します</p>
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
                      <h4 className="font-bold text-slate-800">見守り自動応答のプライバシー制御</h4>
                      <HelpDetails label="自動応答の条件">
                        <p>
                          実家側で「でる」ボタンを押さなくても3秒カウントダウン後に自動でテレビ電話がつながる見守り機能です。プライバシー保護のため、以下の<strong>3条件すべて</strong>が揃ったときだけ発動します：
                        </p>
                        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                          <li>「家族メンバー」タブで発信者の「自動応答許可」が ON</li>
                          <li>このタブレットの「自動応答を許可する」が ON（既定 OFF）</li>
                          <li>夜間禁止が ON の場合はおやすみ時間帯外であること</li>
                        </ol>
                        <p className="mt-1">
                          ※実家タブレット本体の画面下部にも「自動応答ON / OFF」ボタンがあり、ご本人がいつでも即停止できます。
                        </p>
                      </HelpDetails>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      <span>このタブレットで自動応答を許可する（既定OFF・実家タブレット側からも一時停止可能）</span>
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
                      <span>夜間おやすみ時間帯は自動応答を禁止する</span>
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
              title="この画面でできること：家族の招待と、ビデオ通話できる相手の管理"
              summary="実家タブレットとやり取りできる家族メンバーを招待し、誰がテレビ電話や見守り自動応答を使えるかを個別に制御します。ここに登録されていない第三者は一切アクセス・通話できません。"
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>招待リンク：</strong>7日間・1回限り有効です。メールアドレスを指定するとそのアドレス専用になり、空欄にするとリンクを受け取った家族が好きなアドレスで登録できます。
                  </li>
                  <li>
                    <strong>通話許可：</strong>ON のメンバーだけが実家タブレットの画面下部「テレビ電話」ボタンに表示され、双方向のビデオ通話が可能です。
                  </li>
                  <li>
                    <strong>自動応答許可：</strong>ON にしたメンバーからの発信のみ、実家タブレット側も許可している場合に自動応答（3秒カウントダウン後に接続）が有効になります。
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-lg font-bold text-slate-900">家族メンバーを招待</h2>
              <p className="mt-1 text-xs text-slate-500">
                発行したリンクを LINE やメールで家族へ送ると、各自のスマホからアカウント作成できます（7日間・1回限り有効）。
              </p>
              <form onSubmit={handleCreateInvite} className="mt-3 flex flex-wrap gap-3">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="メールアドレス（空欄なら誰でも使える招待リンクを発行）"
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
                >
                  招待リンクを発行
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
                    コピー
                  </button>
                </div>
              )}
              {invites.length > 0 && (
                <div className="mt-4 border-t border-slate-200 pt-3">
                  <p className="text-xs font-bold text-slate-600">未使用の招待リンク（{invites.length}件）</p>
                  <div className="mt-2 space-y-1.5">
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                      >
                        <span className="text-slate-700">
                          {inv.email ? inv.email : "メールアドレス指定なし"}（期限:{" "}
                          {new Date(inv.expiresAt).toLocaleDateString("ja-JP")}）
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteInvite(inv.id)}
                          className="font-bold text-rose-600 hover:underline"
                        >
                          取消
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-900">登録済みメンバー（ビデオ通話許可リスト）</h2>
                <HelpDetails label="権限の違い">
                  <strong>通話許可</strong>＝双方向ビデオ通話の発着信を許可。
                  <strong>自動応答許可</strong>＝端末側の自動応答も ON のとき、実家側がボタンを押さずに接続することを許可（信頼できる主要家族のみ推奨）。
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
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUserId(null)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                            >
                              取消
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
                                自分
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
                              名前変更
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
                          通話許可
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={u.canAutoAnswer}
                            onChange={(e) =>
                              void handleToggleUserPerm(u.id, { canAutoAnswer: e.target.checked })
                            }
                          />
                          自動応答許可
                        </label>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id, u.name)}
                            className="flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            削除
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
              title="この画面でできること：外部アプリや AI エージェントからの自動連携"
              summary="服薬リマインドやゴミ出し案内を自動送信する AI エージェント、スマートホーム（Home Assistant 等）、自作スクリプトから HomeTab の REST API を安全に呼び出すための専用キーを発行します。"
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>最小権限の原則：</strong>用途に必要なスコープだけを選んでキーを発行してください（管理画面やビデオ通話の操作は API キーからは行えません）。
                  </li>
                  <li>
                    <strong>なりすまし防止：</strong>API キー経由で送られた伝言には、送信者名の先頭に <code>【外部】</code> が自動で付きます。
                  </li>
                  <li>
                    <strong>漏洩時：</strong>一覧の「失効する」を押すと即座にそのキーは無効になります。
                  </li>
                </ul>
              }
            />

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">外部アプリ・AIエージェント用 API キー発行</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    任意のアプリや AI エージェントから伝言・予定・写真・安否状態へアクセスできます。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <HelpDetails label="各スコープの意味">
                    <ul className="space-y-1">
                      {API_SCOPES.map((s) => (
                        <li key={s}>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-800">{s}</code>：
                          {API_SCOPE_DESCRIPTIONS[s]}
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
                    OpenAPI 仕様書
                  </a>
                </div>
              </div>

              <form onSubmit={handleCreateApiKey} className="mt-4 space-y-4">
                <input
                  type="text"
                  required
                  value={apiKeyName}
                  onChange={(e) => setApiKeyName(e.target.value)}
                  placeholder="用途名（例: 毎朝の服薬リマインドエージェント）"
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  {API_SCOPES.map((scope) => {
                    const checked = selectedScopes.includes(scope);
                    return (
                      <label
                        key={scope}
                        title={API_SCOPE_DESCRIPTIONS[scope]}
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
                  API キーを発行
                </button>
              </form>

              {issuedApiKey && (
                <div className="mt-4 space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
                  <p className="text-xs font-bold text-amber-900">
                    このキーは再表示できません。必ず今コピーして安全な場所へ保存してください。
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
                      コピー
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-teal-200">
{`curl -X POST ${window.location.origin}/api/v1/messages \\
  -H "Authorization: Bearer ${issuedApiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"今日は燃えるゴミの日だよ！","senderName":"見守りAI"}'`}
                  </pre>
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h3 className="mb-3 font-bold text-slate-900">発行済み API キー</h3>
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
                            失効済み
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        スコープ: {k.scopes.join(", ")} / 最終利用:{" "}
                        {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString("ja-JP") : "未使用"}
                      </div>
                    </div>
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeApiKey(k.id)}
                        className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                      >
                        失効する
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* 4. 家庭・地域設定 & 外部サービス連携 */}
        {tab === "integrations" && (
          <div className="space-y-6">
            <HelpBanner
              title="この画面でできること：天気予報の地域設定と、普段使っている外部サービスとの連携"
              summary="実家の所在地（天気予報）と、Google カレンダー・Google ドライブ・Discord・LINE・Slack の連携を設定します。すべての連携は任意で、必要なものだけ ON にできます。"
              details={
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <strong>認証情報の保護：</strong>入力したシークレットや Webhook URL は AES-256-GCM で暗号化して保存され、再表示時はマスク（<code>••••••</code>）されます。
                  </li>
                  <li>
                    <strong>自動同期：</strong>Google カレンダーと Google ドライブは 15 分ごとに自動同期されます（「今すぐ同期」で即時反映も可能）。
                  </li>
                  <li>
                    <strong>プライバシー：</strong>チャット通知は既定で「到着のお知らせのみ」を送り、伝言本文は送信しません（必要な場合のみ各カードのチェックを ON にしてください）。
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
                    家庭名・天気予報の地域設定
                  </h2>
                  <HelpDetails label="地域・緯度経度の意味">
                    実家タブレットの上部に表示する天気予報（Open-Meteo、無料・APIキー不要）の取得に使います。近い主要都市を選ぶか、Google マップ等で調べた実家の緯度・経度を入力してください。
                  </HelpDetails>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600">家庭・タブレットの表示名</label>
                  <input
                    type="text"
                    value={household.householdName}
                    onChange={(e) => setHousehold({ ...household, householdName: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {JAPAN_CITY_PRESETS.map((city) => (
                    <button
                      key={city.name}
                      type="button"
                      onClick={() =>
                        setHousehold({ ...household, locationName: city.name, lat: city.lat, lon: city.lon })
                      }
                      className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-teal-100"
                    >
                      {city.name}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">地域名（表示用）</label>
                    <input
                      type="text"
                      value={household.locationName}
                      onChange={(e) => setHousehold({ ...household, locationName: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">緯度（Latitude）</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={household.lat}
                      onChange={(e) => setHousehold({ ...household, lat: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">経度（Longitude）</label>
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
                  保存する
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
