import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Home, LogIn, Tablet, UserPlus } from "lucide-react";
import { apiFetch } from "../lib/api";
import { LanguageSwitcher, useI18n } from "../lib/i18n";

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite");
  const navigate = useNavigate();
  const { tx } = useI18n();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (inviteToken) {
        await apiFetch("/api/v1/auth/register-invite", {
          method: "POST",
          body: JSON.stringify({ token: inviteToken, name, email, password }),
        });
        navigate("/family", { replace: true });
      } else {
        const res = await apiFetch<{ user: { role: string } }>("/api/v1/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        navigate(res.user.role === "admin" ? "/family" : "/family", { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("認証に失敗しました", "Authentication failed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="safe-top safe-bottom flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-600 text-white">
              <Home className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                {inviteToken
                  ? tx("家族メンバー登録", "Join Family")
                  : tx("HomeTab ログイン", "HomeTab Sign In")}
              </h1>
              <p className="text-sm text-slate-500">
                {inviteToken
                  ? tx("招待リンクから家族アカウントを作成します", "Create your family account from the invite link")
                  : tx("家族スマホ・管理画面へログイン", "Sign in to Family App & Admin")}
              </p>
            </div>
          </div>
          <LanguageSwitcher variant="light" />
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {inviteToken && (
            <div>
              <label className="block text-sm font-semibold text-slate-700">
                {tx("お名前（実家タブレットに表示）", "Display name (shown on home tablet)")}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tx("例: 花子", "e.g., Sarah")}
                className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-slate-700">
              {tx("メールアドレス", "Email")}
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700">
              {tx("パスワード", "Password")}
            </label>
            <input
              type="password"
              required
              minLength={inviteToken ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          {error && <p className="rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 py-3 text-base font-bold text-white shadow transition hover:bg-teal-700 disabled:opacity-50"
          >
            {inviteToken ? <UserPlus className="h-5 w-5" /> : <LogIn className="h-5 w-5" />}
            {loading
              ? tx("処理中...", "Processing...")
              : inviteToken
                ? tx("登録してはじめる", "Register & Start")
                : tx("ログイン", "Sign In")}
          </button>
        </form>

        <div className="mt-6 border-t border-slate-200 pt-5 text-center">
          <Link
            to="/kiosk"
            className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200"
          >
            <Tablet className="h-4 w-4" />
            {tx("実家タブレット（キオスク）として開く", "Open as Home Tablet (Kiosk)")}
          </Link>
        </div>
      </div>
    </div>
  );
}
