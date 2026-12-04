import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Home, LogIn, Tablet, UserPlus } from "lucide-react";
import { apiFetch } from "../lib/api";

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite");
  const navigate = useNavigate();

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
      setError(err instanceof Error ? err.message : "認証に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="safe-top safe-bottom flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-600 text-white">
            <Home className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {inviteToken ? "家族メンバー登録" : "HomeTab ログイン"}
            </h1>
            <p className="text-sm text-slate-500">
              {inviteToken ? "招待リンクから家族アカウントを作成します" : "家族スマホ・管理画面へログイン"}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {inviteToken && (
            <div>
              <label className="block text-sm font-semibold text-slate-700">お名前（実家タブレットに表示）</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例: 花子"
                className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-slate-700">メールアドレス</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700">パスワード</label>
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
            {loading ? "処理中..." : inviteToken ? "登録してはじめる" : "ログイン"}
          </button>
        </form>

        <div className="mt-6 border-t border-slate-200 pt-5 text-center">
          <Link
            to="/kiosk"
            className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200"
          >
            <Tablet className="h-4 w-4" />
            実家タブレット（キオスク）として開く
          </Link>
        </div>
      </div>
    </div>
  );
}
