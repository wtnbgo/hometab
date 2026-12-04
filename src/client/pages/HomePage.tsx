import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Home, Settings, Smartphone, Tablet } from "lucide-react";
import { apiFetch, getStoredDeviceToken } from "../lib/api";
import { LanguageSwitcher, useI18n } from "../lib/i18n";

export function HomePage() {
  const navigate = useNavigate();
  const { tx } = useI18n();
  const [householdName, setHouseholdName] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await apiFetch<{ initialized: boolean; householdName: string | null }>("/api/v1/setup/status");
        if (!active) return;
        if (!status.initialized) {
          navigate("/setup", { replace: true });
          return;
        }
        setHouseholdName(status.householdName);

        // ペアリング済みタブレットなら再起動時も自動でキオスク画面へ戻る
        if (getStoredDeviceToken()) {
          navigate("/kiosk", { replace: true });
          return;
        }

        const me = await apiFetch<{ authenticated: boolean; principal: { kind: string } | null }>("/api/v1/auth/me");
        if (!active) return;
        if (me.authenticated && me.principal?.kind === "user") {
          navigate("/family", { replace: true });
          return;
        }
      } catch {
        // ignore
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [navigate]);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 text-white">
        <p className="text-lg">{tx("読み込み中...", "Loading...")}</p>
      </div>
    );
  }

  return (
    <div className="safe-top safe-bottom relative flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-6 text-white">
      <div className="absolute right-4 top-4 safe-top">
        <LanguageSwitcher variant="dark" />
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-500 text-white shadow-lg">
          <Home className="h-8 w-8" />
        </div>
        <div>
          <h1 className="text-3xl font-bold">{householdName || "HomeTab"}</h1>
          <p className="text-sm text-teal-200">
            {tx("実家と家族をつなぐ見守りタブレット", "Family Care Tablet & Companion App")}
          </p>
        </div>
      </div>

      <div className="mt-10 grid w-full max-w-3xl gap-4 sm:grid-cols-3">
        <Link
          to="/kiosk"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Tablet className="h-12 w-12 text-amber-300" />
          <h2 className="mt-4 text-xl font-bold">{tx("実家タブレット", "Home Tablet")}</h2>
          <p className="mt-1 text-sm text-slate-200">
            {tx("キオスク表示・伝言・天気・写真", "Kiosk display, messages, weather & photos")}
          </p>
        </Link>

        <Link
          to="/login"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Smartphone className="h-12 w-12 text-teal-300" />
          <h2 className="mt-4 text-xl font-bold">{tx("家族スマホ", "Family App")}</h2>
          <p className="mt-1 text-sm text-slate-200">
            {tx("音声伝言・予定・写真・見守り確認", "Voice messages, schedule, photos & check-ins")}
          </p>
        </Link>

        <Link
          to="/admin"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Settings className="h-12 w-12 text-sky-300" />
          <h2 className="mt-4 text-xl font-bold">{tx("管理画面", "Admin Console")}</h2>
          <p className="mt-1 text-sm text-slate-200">
            {tx("端末ペアリング・設定・APIキー", "Device pairing, settings & API keys")}
          </p>
        </Link>
      </div>
    </div>
  );
}
