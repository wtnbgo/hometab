import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Home, Settings, Smartphone, Tablet } from "lucide-react";
import { apiFetch, getStoredDeviceToken } from "../lib/api";

export function HomePage() {
  const navigate = useNavigate();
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
        <p className="text-lg">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-6 text-white">
      <div className="flex items-center gap-3">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-500 text-white shadow-lg">
          <Home className="h-8 w-8" />
        </div>
        <div>
          <h1 className="text-3xl font-bold">{householdName || "HomeTab"}</h1>
          <p className="text-sm text-teal-200">実家と家族をつなぐ見守りタブレット</p>
        </div>
      </div>

      <div className="mt-10 grid w-full max-w-3xl gap-4 sm:grid-cols-3">
        <Link
          to="/kiosk"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Tablet className="h-12 w-12 text-amber-300" />
          <h2 className="mt-4 text-xl font-bold">実家タブレット</h2>
          <p className="mt-1 text-sm text-slate-200">キオスク表示・伝言・天気・写真</p>
        </Link>

        <Link
          to="/login"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Smartphone className="h-12 w-12 text-teal-300" />
          <h2 className="mt-4 text-xl font-bold">家族スマホ</h2>
          <p className="mt-1 text-sm text-slate-200">音声伝言・予定・写真・見守り確認</p>
        </Link>

        <Link
          to="/admin"
          className="flex flex-col items-center rounded-3xl bg-white/10 p-6 text-center backdrop-blur transition hover:bg-white/20"
        >
          <Settings className="h-12 w-12 text-sky-300" />
          <h2 className="mt-4 text-xl font-bold">管理画面</h2>
          <p className="mt-1 text-sm text-slate-200">端末ペアリング・設定・APIキー</p>
        </Link>
      </div>
    </div>
  );
}
