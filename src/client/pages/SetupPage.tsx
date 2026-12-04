import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Globe, Home, KeyRound, MapPin, ShieldCheck } from "lucide-react";
import type { AppLanguage } from "@shared/schemas";
import { JAPAN_CITY_PRESETS } from "@shared/weather";
import { apiFetch } from "../lib/api";
import { useI18n } from "../lib/i18n";

export function SetupPage() {
  const navigate = useNavigate();
  const { lang, setLang, tx } = useI18n();
  const [selectedLang, setSelectedLang] = useState<AppLanguage>("ja");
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

  const handleLanguageChange = (next: AppLanguage) => {
    setSelectedLang(next);
    setLang(next, false);
    if (next === "en") {
      if (householdName === "実家のHomeTab") setHouseholdName("Family HomeTab");
      const matched = JAPAN_CITY_PRESETS.find((c) => c.name === locationName);
      if (matched) setLocationName(matched.enName);
    } else {
      if (householdName === "Family HomeTab") setHouseholdName("実家のHomeTab");
      const matched = JAPAN_CITY_PRESETS.find((c) => c.enName === locationName);
      if (matched) setLocationName(matched.name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch("/api/v1/setup", {
        method: "POST",
        body: JSON.stringify({
          householdName,
          language: selectedLang,
          locationName,
          lat,
          lon,
          adminName,
          adminEmail,
          adminPassword,
          setupToken: setupToken.trim() || undefined,
        }),
      });
      setLang(selectedLang, false);
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("セットアップに失敗しました", "Setup failed"));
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
            <h1 className="text-2xl font-bold text-slate-900">
              {tx("HomeTab 初期セットアップ", "HomeTab Initial Setup")}
            </h1>
            <p className="text-sm text-slate-500">
              {tx(
                "実家見守りタブレットの言語・管理者・地域を設定します",
                "Configure language, administrator, and location for your family tablet"
              )}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          {/* 言語選択（デフォルト: 日本語） */}
          <div className="rounded-2xl border border-teal-200 bg-teal-50/60 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Globe className="h-4 w-4 text-teal-600" />
              {tx("表示言語 / Language（家庭の標準言語）", "Language / 表示言語 (Household Default)")}
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {tx(
                "実家タブレット・天気アドバイス・音声読み上げ・文字起こしの既定言語になります（既定は日本語・後から変更可能）。",
                "Default language for the tablet display, weather tips, voice read-aloud, and speech transcription (default: Japanese, changeable anytime)."
              )}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleLanguageChange("ja")}
                className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                  selectedLang === "ja"
                    ? "bg-teal-600 text-white shadow"
                    : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-teal-50"
                }`}
              >
                日本語（デフォルト）
              </button>
              <button
                type="button"
                onClick={() => handleLanguageChange("en")}
                className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                  selectedLang === "en"
                    ? "bg-teal-600 text-white shadow"
                    : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-teal-50"
                }`}
              >
                English
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700">
              {tx("家庭・タブレットの表示名", "Household / Tablet Name")}
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              {tx(
                "実家タブレット上部や管理画面に表示される名前です（あとから変更可能）。",
                "Shown at the top of the home tablet and admin console (can be changed later)."
              )}
            </p>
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
              {tx("実家の地域（天気予報の取得に使用）", "Home Location (for Weather Forecast)")}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {tx(
                "主要都市を選ぶと緯度・経度が自動入力されます。より正確な地域の天気を出したい場合は実家の緯度・経度へ調整してください。",
                "Pick a preset city or enter any city name with latitude/longitude for accurate local weather."
              )}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {JAPAN_CITY_PRESETS.map((city) => {
                const label = lang === "en" ? city.enName : city.name;
                const active = locationName === city.name || locationName === city.enName;
                return (
                  <button
                    key={city.name}
                    type="button"
                    onClick={() => {
                      setLocationName(label);
                      setLat(city.lat);
                      setLon(city.lon);
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      active
                        ? "bg-teal-600 text-white"
                        : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-teal-50"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                placeholder={tx("地域名", "City / Region")}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.0001"
                required
                value={lat}
                onChange={(e) => setLat(Number(e.target.value))}
                placeholder={tx("緯度", "Latitude")}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.0001"
                required
                value={lon}
                onChange={(e) => setLon(Number(e.target.value))}
                placeholder={tx("経度", "Longitude")}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              {tx("管理者アカウント（家族代表）", "Admin Account (Family Lead)")}
            </div>
            <p className="text-xs text-slate-500">
              {tx(
                "実家タブレットのペアリング・家族招待・見守り設定を行う最初の管理者を作成します。お名前は実家タブレットの伝言やテレビ電話ボタンにも表示されます。",
                "Create the first admin account to pair tablets, invite family, and manage alerts. Your name will appear on messages and call buttons."
              )}
            </p>
            <input
              type="text"
              required
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              placeholder={tx("お名前（例: 太郎）", "Your name (e.g., Alex)")}
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
            <input
              type="email"
              required
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder={tx("メールアドレス", "Email address")}
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder={tx("パスワード（8文字以上）", "Password (8+ characters)")}
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          {requiresSetupToken && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <KeyRound className="h-4 w-4" />
                {tx("初期セットアップトークン（SETUP_TOKEN）", "Initial Setup Token (SETUP_TOKEN)")}
              </div>
              <p className="mt-1 text-xs text-amber-900/80">
                {tx(
                  "公開直後に第三者が管理者を作成できないようにするための保護トークンです。デプロイ時に設定した SETUP_TOKEN を入力してください。",
                  "Protection token to prevent unauthorized setup after deployment. Enter the SETUP_TOKEN secret configured during deployment."
                )}
              </p>
              <input
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder={tx(
                  "wrangler secret put SETUP_TOKEN で登録したトークン",
                  "Token configured via wrangler secret put SETUP_TOKEN"
                )}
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
            {submitting
              ? tx("セットアップ中...", "Setting up...")
              : tx("セットアップを完了して管理画面へ", "Complete Setup & Open Admin")}
          </button>
        </form>
      </div>
    </div>
  );
}
