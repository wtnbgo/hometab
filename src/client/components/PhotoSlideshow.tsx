import { useEffect, useState } from "react";
import { Image as ImageIcon, Maximize2, X } from "lucide-react";
import type { PhotoItem } from "@shared/types";
import { withDeviceMediaUrl } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface PhotoSlideshowProps {
  photos: PhotoItem[];
  intervalSec: number;
  fullscreen: boolean;
  onToggleFullscreen: (full: boolean) => void;
  clockText: string;
  dateText: string;
}

export function PhotoSlideshow({
  photos,
  intervalSec,
  fullscreen,
  onToggleFullscreen,
  clockText,
  dateText,
}: PhotoSlideshowProps) {
  const { tx } = useI18n();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (photos.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % photos.length);
    }, Math.max(5, intervalSec) * 1000);
    return () => window.clearInterval(timer);
  }, [photos.length, intervalSec]);

  useEffect(() => {
    if (index >= photos.length && photos.length > 0) {
      setIndex(0);
    }
  }, [index, photos.length]);

  const current = photos[index];
  const imgUrl = current ? withDeviceMediaUrl(current.url) : null;

  if (fullscreen && current && imgUrl) {
    return (
      <div
        onClick={() => onToggleFullscreen(false)}
        className="fixed inset-0 z-40 flex cursor-pointer items-center justify-center bg-black"
      >
        <img
          src={imgUrl}
          alt={current.caption ?? tx("家族の写真", "Family photo")}
          className="h-full w-full object-contain transition-opacity duration-700"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-10 pb-8 pt-20 text-white">
          <div className="flex items-end justify-between gap-6">
            <div>
              {current.caption && <p className="text-3xl font-bold drop-shadow">{current.caption}</p>}
              <p className="mt-1 text-lg text-white/80">
                {tx("画面をタップするとホームに戻ります", "Tap anywhere to return home")}
              </p>
            </div>
            <div className="text-right">
              <div className="text-5xl font-bold tabular-nums drop-shadow">{clockText}</div>
              <div className="text-xl text-white/90">{dateText}</div>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFullscreen(false);
          }}
          className="absolute right-6 top-6 rounded-full bg-black/50 p-3 text-white hover:bg-black/70"
          aria-label={tx("閉じる", "Close")}
        >
          <X className="h-7 w-7" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden rounded-3xl bg-slate-900 shadow-lg">
      {current && imgUrl ? (
        <>
          <img
            src={imgUrl}
            alt={current.caption ?? tx("家族の写真", "Family photo")}
            onClick={() => onToggleFullscreen(true)}
            className="h-full w-full cursor-pointer object-cover transition-all duration-700"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent p-5 text-white">
            <p className="text-xl font-bold drop-shadow">
              {current.caption || tx("家族のアルバム", "Family Album")}
            </p>
            <div className="mt-1 flex items-center justify-between text-sm text-white/80">
              <span>
                {current.uploadedBy ? tx(`${current.uploadedBy}より`, `From ${current.uploadedBy}`) : ""}
              </span>
              <span>
                {index + 1} / {photos.length}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggleFullscreen(true)}
            className="absolute right-3 top-3 rounded-full bg-black/45 p-2.5 text-white backdrop-blur hover:bg-black/65"
            aria-label={tx("写真を大きく見る", "View photo fullscreen")}
          >
            <Maximize2 className="h-5 w-5" />
          </button>
        </>
      ) : (
        <div className="flex h-full min-h-[220px] flex-col items-center justify-center p-6 text-center text-slate-400">
          <ImageIcon className="h-14 w-14 opacity-50" />
          <p className="mt-3 text-lg font-medium text-slate-300">
            {tx("家族の写真がまだありません", "No family photos yet")}
          </p>
          <p className="mt-1 text-sm text-slate-400">
            {tx(
              "家族スマホから写真を追加するとここに表示されます",
              "Photos uploaded from the family app will appear here"
            )}
          </p>
        </div>
      )}
    </div>
  );
}
