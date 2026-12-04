import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  MapPin,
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

type AdminTab = "devices" | "members" | "apikeys" | "integrations";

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
      const [h, d, u, k] = await Promise.all([
        apiFetch<{ household: HouseholdInfo }>("/api/v1/admin/household"),
        apiFetch<{ devices: DeviceSummary[] }>("/api/v1/devices"),
        apiFetch<{ users: UserSummary[] }>("/api/v1/admin/users"),
        apiFetch<{ apiKeys: ApiKeySummary[] }>("/api/v1/admin/api-keys"),
      ]);
      setHousehold(h.household);
      setDevices(d.devices);
      setUsers(u.users);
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

  const handleDeleteDevice = async (deviceId: string) => {
    await apiFetch(`/api/v1/devices/${deviceId}`, { method: "DELETE" });
    setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    notify("端末の登録を解除しました");
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ inviteUrl: string }>("/api/v1/admin/invites", {
      method: "POST",
      body: JSON.stringify({ email: inviteEmail || undefined, role: "family" }),
    });
    setIssuedInviteUrl(res.inviteUrl);
    setInviteEmail("");
    notify("家族招待リンクを発行しました");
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
    <div className="min-h-screen bg-slate-100 pb-12">
      <header className="bg-slate-900 px-4 py-4 text-white shadow">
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
            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-lg font-bold text-slate-900">新しい実家タブレットをペアリング</h2>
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
                  <p className="text-xs font-bold text-amber-800">タブレットに入力する6桁ペアリングコード（15分間有効）</p>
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
                    onClick={() => void handleDeleteDevice(dev.id)}
                    className="flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    解除
                  </button>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {/* 伝言の自動再生・自動読み上げ */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <h4 className="font-bold text-slate-800">伝言の自動再生・自動読み上げ</h4>
                    <label className="flex items-center justify-between text-sm">
                      <span>新着の音声伝言を自動再生</span>
                      <input
                        type="checkbox"
                        checked={dev.settings.autoPlayVoiceMessages}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { autoPlayVoiceMessages: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                    <label className="flex items-center justify-between text-sm">
                      <span>新着のテキスト伝言を音声読み上げ</span>
                      <input
                        type="checkbox"
                        checked={dev.settings.autoReadTextMessages}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { autoReadTextMessages: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                    <label className="flex items-center justify-between text-sm">
                      <span>夜間おやすみ時間帯は自動再生を控える</span>
                      <input
                        type="checkbox"
                        checked={dev.settings.quietDuringNight}
                        onChange={(e) =>
                          void handleUpdateDeviceSettings(dev.id, { quietDuringNight: e.target.checked })
                        }
                        className="h-5 w-5"
                      />
                    </label>
                  </div>

                  {/* 夜間おやすみ減光 */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <h4 className="font-bold text-slate-800">夜間おやすみ減光（ナイトモード）</h4>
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
                  </div>

                  {/* 朝のおはようボタン */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <h4 className="font-bold text-slate-800">朝のおはようボタン（安否確認）</h4>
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
                  </div>

                  {/* 写真スライドショー */}
                  <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                    <h4 className="font-bold text-slate-800">写真スライドショー & フォトフレーム</h4>
                    <div className="flex items-center justify-between text-sm">
                      <span>写真切替間隔（秒）</span>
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
                    <div className="flex items-center justify-between text-sm">
                      <span>無操作で全面フォトフレーム化（秒・0で無効）</span>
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
                    <h4 className="font-bold text-slate-800">見守り自動応答のプライバシー制御</h4>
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
            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="text-lg font-bold text-slate-900">家族メンバーを招待</h2>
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
            </section>

            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-4 text-lg font-bold text-slate-900">登録済みメンバー（ビデオ通話許可リスト）</h2>
              <div className="space-y-3">
                {users.map((u) => (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {u.name}{" "}
                        <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                          {u.role}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </div>
                    <div className="flex items-center gap-4 text-xs font-semibold">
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
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* 3. API & エージェント連携 */}
        {tab === "apikeys" && (
          <div className="space-y-6">
            <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">外部アプリ・AIエージェント用 API キー発行</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    任意のアプリや AI エージェントから伝言・予定・写真・安否状態へアクセスできます。
                  </p>
                </div>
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
            {household && (
              <form
                onSubmit={handleSaveHousehold}
                className="space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200"
              >
                <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                  <MapPin className="h-5 w-5 text-teal-600" />
                  家庭名・天気予報の地域設定
                </h2>
                <input
                  type="text"
                  value={household.householdName}
                  onChange={(e) => setHousehold({ ...household, householdName: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
                />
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
                  <input
                    type="text"
                    value={household.locationName}
                    onChange={(e) => setHousehold({ ...household, locationName: e.target.value })}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={household.lat}
                    onChange={(e) => setHousehold({ ...household, lat: Number(e.target.value) })}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={household.lon}
                    onChange={(e) => setHousehold({ ...household, lon: Number(e.target.value) })}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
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
