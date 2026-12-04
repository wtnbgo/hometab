import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, HelpCircle, Info } from "lucide-react";
import { useI18n } from "../lib/i18n";

interface HelpBannerProps {
  title: string;
  summary: string;
  details?: ReactNode;
}

/**
 * 各設定タブの上部に表示する「この画面でできること」案内＋折りたたみ詳細ヘルプ
 */
export function HelpBanner({ title, summary, details }: HelpBannerProps) {
  const { tx } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50/80 p-4 text-sky-950">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" />
          <div>
            <p className="text-sm font-bold text-sky-950">{title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-sky-900/85">{summary}</p>
          </div>
        </div>
        {details && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            {open ? tx("ヘルプを閉じる", "Hide help") : tx("詳しい見方", "Details")}
            {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
      {details && open && (
        <div className="mt-3 border-t border-sky-200/80 pt-3 text-xs leading-relaxed text-sky-950/90">
          {details}
        </div>
      )}
    </div>
  );
}

interface HelpDetailsProps {
  label?: string;
  children: ReactNode;
}

/**
 * 各設定カードやセクションに添えるクリック開閉式の「？」ヘルプパネル
 */
export function HelpDetails({ label, children }: HelpDetailsProps) {
  const { tx } = useI18n();
  const [open, setOpen] = useState(false);
  const resolvedLabel = label ?? tx("項目の説明", "Field guide");

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 rounded-full bg-slate-200/75 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 transition hover:bg-teal-100 hover:text-teal-800"
        aria-expanded={open}
      >
        <HelpCircle className="h-3.5 w-3.5" />
        {resolvedLabel}
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-700 shadow-sm">
          {children}
        </div>
      )}
    </div>
  );
}
