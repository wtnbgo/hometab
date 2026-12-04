import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Home, KeyRound, MapPin, ShieldCheck } from "lucide-react";
import { JAPAN_CITY_PRESETS } from "@shared/weather";
import { apiFetch } from "../lib/api";

export function SetupPage() {
  const navigate = useNavigate();
  const [householdName, setHouseholdName] = useState("実家のHomeTab");
  const [locationName, setLocationName] = useState("東京都");
  const [lat, setLat] = useState(35.6895);
  const [lon, setLon] = useState(139.6917);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [requiresSetupToken, setRequiresSetupToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ requiresSetupToken?: boolean }>("/api/v1/setup/status")
      .then((res) => setRequiresSetupToken(Boolean(res.requiresSetupToken)))
      .catch(() => undefined);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch("/api/v1/setup", {
        method: "POST",
        body: JSON.stringify({
          householdName,
          locationName,
          lat,
          lon,
          adminName,
          adminEmail,
          adminPassword,
          setupToken: setupToken.trim() || undefined,
        }),
      });
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "セットアップに失敗しました");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="safe-top safe-bottom flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-4">
      <div className="w-full max-w-xl rounded-3xl bg-white p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-600 text-white">
            <Home className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">HomeTab 初期セットアップ</h1>
            <p className="text-sm text-slate-500">実家見守りタブレットの管理者と地域を設定します</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div>
            <label className="block text-sm font-semibold text-slate-700">家庭・タブレットの表示名</label>
            <p className="mt-0.5 text-xs text-slate-500">実家タブレット上部や管理画面に表示される名前です（あとから変更可能）。</p>
            <input
              type="text"
              required
              value={householdName}
              onChange={(e) => setHouseholdName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-slate-900 focus:border-teal-500 focus:outline-none"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <MapPin className="h-4 w-4 text-teal-600" />
              実家の地域（天気予報の取得に使用）
            </div>
            <p className="mt-1 text-xs text-slate-500">
              主要都市を選ぶと緯度・経度が自動入力されます。より正確な地域の天気を出したい場合は実家の緯度・経度へ調整してください。
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {JAPAN_CITY_PRESETS.map((city) => (
                <button
                  key={city.name}
                  type="button"
                  onClick={() => {
                    setLocationName(city.name);
                    setLat(city.lat);
                    setLon(city.lon);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    locationName === city.name
                      ? "bg-teal-600 text-white"
                      : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-teal-50"
                  }`}
                >
                  {city.name}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                placeholder="地域名"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.0001"
                required
                value={lat}
                onChange={(e) => setLat(Number(e.target.value))}
                placeholder="緯度"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.0001"
                required
                value={lon}
                onChange={(e) => setLon(Number(e.target.value))}
                placeholder="経度"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              管理者アカウント（家族代表）
            </div>
            <p className="text-xs text-slate-500">
              実家タブレットのペアリング・家族招待・見守り設定を行う最初の管理者を作成します。お名前は実家タブレットの伝言やテレビ電話ボタンにも表示されます。
            </p>
            <input
              type="text"
              required
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              placeholder="お名前（例: 太郎）"
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
            <input
              type="email"
              required
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder="メールアドレス"
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="パスワード（8文字以上）"
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          {requiresSetupToken && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <KeyRound className="h-4 w-4" />
                初期セットアップトークン（SETUP_TOKEN）
              </div>
              <p className="mt-1 text-xs text-amber-900/80">
                公開直後に第三者が管理者を作成できないようにするための保護トークンです。デプロイ時に設定した <code>SETUP_TOKEN</code> を入力してください。
              </p>
              <input
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="wrangler secret put SETUP_TOKEN で登録したトークン"
                className="mt-2 w-full rounded-xl border border-amber-300 bg-white px-4 py-2.5 text-sm"
              />
            </div>
          )}

          {error && <p className="rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-teal-600 py-3.5 text-base font-bold text-white shadow-lg shadow-teal-600/20 transition hover:bg-teal-700 disabled:opacity-50"
          >
            {submitting ? "セットアップ中..." : "セットアップを完了して管理画面へ"}
          </button>
        </form>
      </div>
    </div>
  );
}
