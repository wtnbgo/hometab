import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Globe } from "lucide-react";
import type { AppLanguage } from "@shared/schemas";
import { apiFetch } from "./api";

const LANG_STORAGE_KEY = "hometab_lang";

function getStoredLang(): AppLanguage | null {
  try {
    const v = localStorage.getItem(LANG_STORAGE_KEY);
    return v === "ja" || v === "en" ? v : null;
  } catch {
    return null;
  }
}

interface I18nContextValue {
  lang: AppLanguage;
  locale: "ja-JP" | "en-US";
  setLang: (next: AppLanguage, persist?: boolean) => void;
  /** 個人設定が保存されていない場合のみ家庭のデフォルト言語を反映 */
  syncHouseholdLang: (next: AppLanguage | undefined | null) => void;
  /** 日英バイリンガル文字列ヘルパー */
  tx: (ja: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "ja",
  locale: "ja-JP",
  setLang: () => undefined,
  syncHouseholdLang: () => undefined,
  tx: (ja) => ja,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => getStoredLang() ?? "ja");

  const setLang = useCallback((next: AppLanguage, persist = true) => {
    setLangState(next);
    if (persist) {
      try {
        localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // ignore
      }
    }
  }, []);

  const syncHouseholdLang = useCallback((next: AppLanguage | undefined | null) => {
    if (getStoredLang()) return;
    if (next === "en" || next === "ja") {
      setLangState(next);
    }
  }, []);

  // ローカルに個人言語設定がなければ、家庭のデフォルト言語を自動適用
  useEffect(() => {
    if (getStoredLang()) return;
    void apiFetch<{ language?: AppLanguage }>("/api/v1/setup/status")
      .then((res) => {
        if (res.language === "en" || res.language === "ja") {
          setLangState(res.language);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      locale: lang === "en" ? "en-US" : "ja-JP",
      setLang,
      syncHouseholdLang,
      tx: (ja, en) => (lang === "en" ? en : ja),
    }),
    [lang, setLang, syncHouseholdLang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

interface LanguageSwitcherProps {
  variant?: "dark" | "light";
  onChange?: (next: AppLanguage) => void;
}

export function LanguageSwitcher({ variant = "dark", onChange }: LanguageSwitcherProps) {
  const { lang, setLang } = useI18n();
  const toggle = () => {
    const next: AppLanguage = lang === "ja" ? "en" : "ja";
    setLang(next, true);
    onChange?.(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
        variant === "dark"
          ? "bg-white/10 text-slate-100 hover:bg-white/20"
          : "bg-slate-100 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-200"
      }`}
      title="Switch language / 言語を切り替え"
    >
      <Globe className="h-3.5 w-3.5" />
      <span>{lang === "ja" ? "EN" : "日本語"}</span>
    </button>
  );
}
