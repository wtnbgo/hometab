import { Moon } from "lucide-react";
import { useI18n } from "../lib/i18n";

interface NightOverlayProps {
  visible: boolean;
  opacity: number;
  clockText: string;
  dateText: string;
  onWake: () => void;
}

/**
 * 夜間おやすみ減光オーバーレイ。
 * 眩しさを抑えつつ時刻だけを淡く表示し、画面タップで一時的に通常表示へ復帰できる。
 */
export function NightOverlay({ visible, opacity, clockText, dateText, onWake }: NightOverlayProps) {
  const { tx } = useI18n();
  if (!visible) return null;

  return (
    <div
      onClick={onWake}
      style={{ backgroundColor: `rgba(2, 6, 23, ${opacity})` }}
      className="fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center select-none transition-opacity duration-700"
    >
      <div className="flex flex-col items-center text-slate-300/65">
        <Moon className="mb-4 h-10 w-10 text-amber-200/50" />
        <div className="text-8xl font-light tracking-wider tabular-nums">{clockText}</div>
        <div className="mt-3 text-2xl">{dateText}</div>
        <p className="mt-10 rounded-full border border-slate-500/30 px-5 py-2 text-base text-slate-400/75">
          {tx(
            "おやすみモード中 — 画面をタップすると明るくなります",
            "Night mode — Tap anywhere to wake"
          )}
        </p>
      </div>
    </div>
  );
}
