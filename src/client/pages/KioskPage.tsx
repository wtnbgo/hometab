import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Maximize,
  MessageSquare,
  Moon,
  Phone,
  RefreshCw,
  Shield,
  ShieldOff,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import { DEFAULT_KIOSK_SETTINGS, type AppLanguage, type KioskSettings } from "@shared/schemas";
import { getLocalHourInZone, isMorningCheckinWindow, isNightTime, shouldAutoAnnounce } from "@shared/kiosk";
import { buildWeatherAdvice, describeWeatherCode } from "@shared/weather";
import type { CallSessionInfo, DashboardPayload, MessageItem, RealtimeEvent } from "@shared/types";
import {
  ApiError,
  apiFetch,
  getStoredDeviceToken,
  setStoredDeviceToken,
  withDeviceMediaUrl,
} from "../lib/api";
import { playAudioUrl, speakText, stopAudio, stopSpeaking } from "../lib/speech";
import { useWakeLock } from "../lib/wake-lock";
import { useRealtime } from "../lib/realtime";
import { LanguageSwitcher, useI18n } from "../lib/i18n";
import { PhotoSlideshow } from "../components/PhotoSlideshow";
import { NightOverlay } from "../components/NightOverlay";
import { VideoCallModal, type ActiveCallState } from "../components/VideoCallModal";

function formatClock(d: Date, locale: "ja-JP" | "en-US") {
  return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatDate(d: Date, locale: "ja-JP" | "en-US") {
  return d.toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    weekday: "short",
  });
}

function formatEventTime(iso: string, allDay: boolean, locale: "ja-JP" | "en-US", lang: AppLanguage) {
  const d = new Date(iso);
  const datePart = d.toLocaleDateString(locale, { month: "numeric", day: "numeric", weekday: "short" });
  if (allDay) return `${datePart} ${lang === "en" ? "All day" : "終日"}`;
  const timePart = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${datePart} ${timePart}`;
}

export function KioskPage() {
  const { lang, locale, syncHouseholdLang, tx } = useI18n();
  const [paired, setPaired] = useState<boolean>(() => Boolean(getStoredDeviceToken()));
  const [pairingCode, setPairingCode] = useState("");
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const [photoFullscreen, setPhotoFullscreen] = useState(false);
  const [manualNight, setManualNight] = useState(false);
  const [nightWakeUntil, setNightWakeUntil] = useState<number>(0);
  const [toast, setToast] = useState<string | null>(null);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);

  const lastInteractionRef = useRef<number>(Date.now());
  const announcedIdsRef = useRef<Set<string>>(new Set());
  const callSignalHandlerRef = useRef<((event: RealtimeEvent) => void) | null>(null);

  useWakeLock(paired);

  const settings: KioskSettings = dashboard?.device?.settings ?? DEFAULT_KIOSK_SETTINGS;

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => {
      setToast((prev) => (prev === text ? null : prev));
    }, 4000);
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!getStoredDeviceToken()) return;
    try {
      const data = await apiFetch<DashboardPayload>("/api/v1/dashboard", { useDeviceToken: true });
      setDashboard(data);
      syncHouseholdLang(data.household.language);
      // 既存メッセージは自動再生対象から除外（新規到着のみ自動再生）
      if (announcedIdsRef.current.size === 0) {
        for (const m of data.messages) {
          announcedIdsRef.current.add(m.id);
        }
      }
    } catch (err) {
      // M-4: 日本語メッセージではなく HTTP ステータスコードで 401 を判定し、確実に再ペアリング画面へ戻す
      if (err instanceof ApiError && err.status === 401) {
        setStoredDeviceToken(null);
        setPaired(false);
      }
    }
  }, [syncHouseholdLang]);

  const markMessageRead = useCallback(async (messageId: string) => {
    try {
      const res = await apiFetch<{ readAt: string }>(`/api/v1/messages/${messageId}/read`, {
        method: "POST",
        useDeviceToken: true,
      });
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === messageId ? { ...m, readAt: res.readAt } : m)),
            }
          : prev
      );
    } catch {
      // ignore
    }
  }, []);

  const playMessage = useCallback(
    async (msg: MessageItem) => {
      setAudioUnlocked(true);
      if (playingMessageId === msg.id) {
        stopAudio();
        stopSpeaking();
        setPlayingMessageId(null);
        return;
      }

      stopAudio();
      stopSpeaking();
      setPlayingMessageId(msg.id);

      const finish = () => {
        setPlayingMessageId((cur) => (cur === msg.id ? null : cur));
        if (!msg.readAt) {
          markMessageRead(msg.id);
        }
      };

      if (msg.type === "audio" && msg.audioUrl) {
        const mediaUrl = withDeviceMediaUrl(msg.audioUrl);
        if (mediaUrl) {
          const ok = await playAudioUrl(mediaUrl, finish);
          if (ok) return;
        }
      }

      const speechBody =
        lang === "en"
          ? `Message from ${msg.senderName}. ${msg.transcriptText || "You have a voice message."}`
          : `${msg.senderName}さんからの伝言です。${msg.transcriptText || "音声メッセージが届いています"}`;
      speakText(speechBody, lang, finish);
    },
    [lang, markMessageRead, playingMessageId]
  );

  const handleRealtimeEvent = useCallback(
    (event: RealtimeEvent) => {
      if (event.type === "message:new") {
        const msg = event.message;
        setDashboard((prev) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m.id === msg.id)) return prev;
          return { ...prev, messages: [msg, ...prev.messages].slice(0, 20) };
        });

        // フォトフレーム中なら解除して伝言を見せる
        setPhotoFullscreen(false);

        if (!announcedIdsRef.current.has(msg.id)) {
          announcedIdsRef.current.add(msg.id);
          const hour = getLocalHourInZone(new Date(), dashboard?.household.timezone);
          if (shouldAutoAnnounce(hour, msg.type, settings)) {
            showToast(
              tx(
                `${msg.senderName}さんから新しい伝言が届きました`,
                `New message from ${msg.senderName}`
              )
            );
            if (audioUnlocked) {
              void playMessage(msg);
            }
          } else {
            showToast(
              tx(
                `${msg.senderName}さんから伝言が届きました（おやすみ時間のため静音）`,
                `New message from ${msg.senderName} (muted during night hours)`
              )
            );
          }
        }
      } else if (event.type === "message:read") {
        setDashboard((prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === event.messageId ? { ...m, readAt: event.readAt } : m
                ),
              }
            : prev
        );
      } else if (event.type === "checkin:new") {
        setDashboard((prev) =>
          prev && prev.device
            ? { ...prev, device: { ...prev.device, todayCheckin: event.checkin } }
            : prev
        );
      } else if (event.type === "device:settings") {
        setDashboard((prev) =>
          prev && prev.device && prev.device.id === event.deviceId
            ? { ...prev, device: { ...prev.device, settings: event.settings } }
            : prev
        );
      } else if (event.type === "calendar:changed" || event.type === "photos:changed") {
        void loadDashboard();
      } else if (event.type === "call:ring") {
        setPhotoFullscreen(false);
        setManualNight(false);
        setNightWakeUntil(Date.now() + 10 * 60 * 1000);
        stopAudio();
        stopSpeaking();
        setActiveCall({ session: event.call, direction: "incoming" });
      } else if (
        event.type === "call:accept" ||
        event.type === "call:reject" ||
        event.type === "call:hangup" ||
        event.type === "call:signal"
      ) {
        callSignalHandlerRef.current?.(event);
      }
    },
    [audioUnlocked, dashboard?.household.timezone, loadDashboard, playMessage, settings, showToast, tx]
  );

  const handleDeviceRevoked = useCallback(() => {
    setStoredDeviceToken(null);
    setPaired(false);
  }, []);

  const { connected, send: sendRealtime } = useRealtime(
    paired,
    "device",
    handleRealtimeEvent,
    handleDeviceRevoked
  );

  const handleStartCall = async (targetUserId: string, contactName: string) => {
    recordInteraction();
    try {
      const res = await apiFetch<{ call: CallSessionInfo }>("/api/v1/calls", {
        method: "POST",
        useDeviceToken: true,
        body: JSON.stringify({ targetUserId }),
      });
      setActiveCall({ session: res.call, direction: "outgoing" });
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : tx(`${contactName}さんへの発信に失敗しました`, `Failed to call ${contactName}`)
      );
    }
  };

  const handleToggleAutoAnswer = async () => {
    recordInteraction();
    const next = !settings.allowAutoAnswer;
    try {
      const res = await apiFetch<{ settings: KioskSettings }>("/api/v1/devices/self/privacy", {
        method: "PATCH",
        useDeviceToken: true,
        body: JSON.stringify({ allowAutoAnswer: next }),
      });
      setDashboard((prev) =>
        prev && prev.device ? { ...prev, device: { ...prev.device, settings: res.settings } } : prev
      );
      showToast(
        next
          ? tx("見守り自動応答をオンにしました", "Auto-answer turned ON")
          : tx(
              "自動応答を停止しました（ボタンを押した時だけつながります）",
              "Auto-answer turned OFF (calls require pressing Answer)"
            )
      );
    } catch {
      showToast(tx("設定の変更に失敗しました", "Failed to update setting"));
    }
  };

  // 初期ロード＆定期リフレッシュ（5分ごと）
  useEffect(() => {
    if (!paired) return;
    void loadDashboard();
    const refreshTimer = window.setInterval(() => void loadDashboard(), 5 * 60 * 1000);
    return () => window.clearInterval(refreshTimer);
  }, [paired, loadDashboard]);

  // 時計更新（1秒ごと）＆ 無操作フォトフレーム判定
  useEffect(() => {
    const t = window.setInterval(() => {
      const current = new Date();
      setNow(current);
      if (
        paired &&
        settings.slideshowEnabled &&
        settings.photoFrameIdleSec > 0 &&
        (dashboard?.photos.length ?? 0) > 0 &&
        !photoFullscreen
      ) {
        const idleSec = (Date.now() - lastInteractionRef.current) / 1000;
        const autoNight = isNightTime(current.getHours(), settings) && Date.now() > nightWakeUntil;
        if (!autoNight && !manualNight && idleSec >= settings.photoFrameIdleSec) {
          setPhotoFullscreen(true);
        }
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [dashboard?.photos.length, manualNight, nightWakeUntil, paired, photoFullscreen, settings]);

  // 定期 Heartbeat（60秒ごと）
  useEffect(() => {
    if (!paired) return;
    const t = window.setInterval(() => {
      void apiFetch("/api/v1/devices/heartbeat", {
        method: "POST",
        useDeviceToken: true,
        body: JSON.stringify({ interacted: false }),
      }).catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(t);
  }, [paired]);

  const recordInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
    if (!audioUnlocked) {
      setAudioUnlocked(true);
    }
  }, [audioUnlocked]);

  const handleMorningCheckin = async () => {
    recordInteraction();
    setCheckinBusy(true);
    try {
      const res = await apiFetch<{ checkin: NonNullable<DashboardPayload["device"]>["todayCheckin"] }>(
        "/api/v1/devices/checkin",
        {
          method: "POST",
          useDeviceToken: true,
          body: JSON.stringify({ kind: "morning" }),
        }
      );
      setDashboard((prev) =>
        prev && prev.device ? { ...prev, device: { ...prev.device, todayCheckin: res.checkin } } : prev
      );
      showToast(
        tx("おはようございます！家族へ元気を伝えました", "Good morning! Your family has been notified.")
      );
      if (audioUnlocked) {
        speakText(
          tx(
            "おはようございます。家族へお知らせしました。今日も良い一日になりますように。",
            "Good morning! I let your family know you are doing well. Have a wonderful day!"
          ),
          lang
        );
      }
    } catch {
      showToast(tx("送信に失敗しました。もう一度押してください", "Failed to send. Please try again."));
    } finally {
      setCheckinBusy(false);
    }
  };

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingLoading(true);
    setPairingError(null);
    try {
      const res = await apiFetch<{ deviceToken: string }>("/api/v1/devices/pair", {
        method: "POST",
        body: JSON.stringify({ code: pairingCode.trim() }),
      });
      setStoredDeviceToken(res.deviceToken);
      setPaired(true);
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : tx("ペアリングに失敗しました", "Pairing failed"));
    } finally {
      setPairingLoading(false);
    }
  };

  const currentHour = getLocalHourInZone(now, dashboard?.household.timezone);
  const clockText = formatClock(now, locale);
  const dateText = formatDate(now, locale);

  const weatherDisplay = useMemo(() => {
    const w = dashboard?.weather;
    if (!w) return null;
    const desc = describeWeatherCode(w.current.weatherCode, lang);
    const today = w.daily[0];
    const advice = buildWeatherAdvice(
      today?.tempMax ?? w.current.temperature,
      today?.tempMin ?? w.current.temperature,
      today?.precipProbability ?? 0,
      w.current.weatherCode,
      lang
    );
    return {
      ...w,
      current: { ...w.current, icon: desc.icon, label: desc.label },
      advice,
    };
  }, [dashboard?.weather, lang]);

  const showNightOverlay = useMemo(() => {
    if (manualNight) return true;
    if (Date.now() < nightWakeUntil) return false;
    return isNightTime(currentHour, settings);
  }, [currentHour, manualNight, nightWakeUntil, settings]);

  const showMorningButton = useMemo(() => {
    if (!dashboard?.device) return false;
    if (dashboard.device.todayCheckin) return false;
    return isMorningCheckinWindow(currentHour, settings);
  }, [currentHour, dashboard?.device, settings]);

  const unreadMessages = useMemo(
    () => (dashboard?.messages ?? []).filter((m) => !m.readAt),
    [dashboard?.messages]
  );

  // 未ペアリング画面
  if (!paired) {
    return (
      <div className="safe-top safe-bottom relative flex min-h-screen items-center justify-center bg-slate-900 p-6 text-white">
        <div className="absolute right-4 top-4 safe-top">
          <LanguageSwitcher variant="dark" />
        </div>
        <div className="w-full max-w-lg rounded-3xl bg-slate-800 p-8 shadow-2xl ring-1 ring-white/10">
          <h1 className="text-3xl font-bold">
            {tx("実家タブレットの初期登録", "Pair Home Tablet")}
          </h1>
          <p className="mt-2 text-lg text-slate-300">
            {tx(
              "管理画面（/admin）で発行した6桁のペアリングコードを入力してください。",
              "Enter the 6-digit pairing code generated in the Admin Console (/admin)."
            )}
          </p>
          <form onSubmit={handlePairSubmit} className="mt-6 space-y-5">
            <input
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              className="w-full rounded-2xl border-2 border-slate-600 bg-slate-900 px-6 py-5 text-center text-5xl font-bold tracking-[0.4em] text-amber-300 focus:border-teal-400 focus:outline-none"
            />
            {pairingError && (
              <p className="rounded-xl bg-rose-500/20 px-4 py-3 text-base text-rose-200">{pairingError}</p>
            )}
            <button
              type="submit"
              disabled={pairingLoading || pairingCode.length !== 6}
              className="w-full rounded-2xl bg-teal-500 py-4 text-2xl font-bold text-slate-950 shadow-lg hover:bg-teal-400 disabled:opacity-40"
            >
              {pairingLoading
                ? tx("接続中...", "Connecting...")
                : tx("タブレットを登録する", "Register Tablet")}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={recordInteraction}
      className="flex min-h-screen flex-col bg-slate-100 text-slate-900 select-none lg:h-screen lg:overflow-hidden"
    >
      {/* 音声自動再生アンロック案内（ブラウザ制限対策・1回タップで消える） */}
      {!audioUnlocked && (settings.autoPlayVoiceMessages || settings.autoReadTextMessages) && (
        <button
          type="button"
          onClick={() => {
            setAudioUnlocked(true);
            showToast(
              tx(
                "音声の自動再生・読み上げが有効になりました",
                "Automatic voice playback & read-aloud enabled"
              )
            );
          }}
          className="safe-header flex w-full items-center justify-center gap-3 bg-amber-400 px-4 pb-3 text-xl font-bold text-slate-950 shadow"
        >
          <Volume2 className="h-7 w-7" />
          {tx(
            "ここを1回タップすると、伝言の自動読み上げ・自動再生が有効になります",
            "Tap once here to enable automatic voice playback & message read-aloud"
          )}
        </button>
      )}

      {/* 上部ヘッダー: 特大時計 + 天気予報 */}
      <header className="safe-header grid gap-4 bg-gradient-to-r from-slate-900 via-slate-800 to-teal-900 px-6 pb-5 text-white shadow-lg lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-5">
          <div className="flex items-center gap-3 text-teal-200">
            <span className="text-lg font-semibold">{dashboard?.household.householdName ?? "HomeTab"}</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                connected ? "bg-emerald-500/25 text-emerald-200" : "bg-amber-500/25 text-amber-200"
              }`}
            >
              {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {connected ? tx("オンライン", "Online") : tx("再接続中", "Reconnecting")}
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-4">
            <span className="text-6xl font-extrabold tracking-tight tabular-nums sm:text-7xl">{clockText}</span>
            <span className="text-2xl font-bold text-slate-200 sm:text-3xl">{dateText}</span>
          </div>
        </div>

        {/* 天気予報カード */}
        <div className="rounded-2xl bg-white/10 px-5 py-3.5 backdrop-blur lg:col-span-7">
          {weatherDisplay ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <span className="text-5xl">{weatherDisplay.current.icon}</span>
                <div>
                  <div className="text-sm font-medium text-teal-200">
                    {tx(`${weatherDisplay.locationName}の天気`, `Weather in ${weatherDisplay.locationName}`)}
                  </div>
                  <div className="flex items-baseline gap-3">
                    <span className="text-4xl font-extrabold">{weatherDisplay.current.temperature}°C</span>
                    <span className="text-xl font-bold">{weatherDisplay.current.label}</span>
                  </div>
                </div>
              </div>
              <div className="flex-1 text-right">
                {weatherDisplay.daily[0] && (
                  <div className="text-lg font-semibold text-slate-100">
                    {tx("最高", "High")}{" "}
                    <span className="text-amber-300">{weatherDisplay.daily[0].tempMax}°</span> /{" "}
                    {tx("最低", "Low")}{" "}
                    <span className="text-sky-300">{weatherDisplay.daily[0].tempMin}°</span> ・{" "}
                    {tx("降水確率", "Rain")} {weatherDisplay.daily[0].precipProbability}%
                  </div>
                )}
                <p className="mt-1 text-base font-medium text-amber-200">{weatherDisplay.advice}</p>
              </div>
            </div>
          ) : (
            <p className="text-lg text-slate-300">
              {tx("天気情報を読み込み中...", "Loading weather...")}
            </p>
          )}
        </div>
      </header>

      {/* 朝のおはようボタン（安否確認チェックイン） */}
      {showMorningButton && (
        <div className="px-6 pt-4">
          <button
            type="button"
            disabled={checkinBusy}
            onClick={handleMorningCheckin}
            className="animate-soft-pulse flex w-full items-center justify-center gap-4 rounded-3xl bg-gradient-to-r from-amber-400 via-orange-400 to-amber-500 px-8 py-6 text-3xl font-extrabold text-slate-950 shadow-xl transition active:scale-[0.99]"
          >
            <Sun className="h-11 w-11" />
            {tx("おはよう！（今日も元気だよ）", "Good Morning! (I'm Doing Well)")}
          </button>
        </div>
      )}

      {dashboard?.device?.todayCheckin && (
        <div className="px-6 pt-3">
          <div className="flex items-center gap-2 rounded-2xl bg-emerald-100 px-5 py-2.5 text-lg font-bold text-emerald-900">
            <CheckCircle2 className="h-6 w-6 text-emerald-600" />
            {tx("きょうのおはよう確認ずみ（", "Today's check-in complete (")}
            {new Date(dashboard.device.todayCheckin.createdAt).toLocaleTimeString(locale, {
              hour: "2-digit",
              minute: "2-digit",
            })}
            {tx("）", ")")}
          </div>
        </div>
      )}

      {/* メインダッシュボード: 伝言 + 予定 + 写真スライドショー */}
      <main className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-12">
        {/* 伝言メッセージエリア */}
        <section className="flex min-h-0 flex-col rounded-3xl bg-white p-4 shadow-md ring-1 ring-slate-200 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900">
              <MessageSquare className="h-7 w-7 text-teal-600" />
              {tx("家族からの伝言", "Family Messages")}
            </h2>
            {unreadMessages.length > 0 && (
              <span className="rounded-full bg-orange-500 px-3.5 py-1 text-lg font-extrabold text-white">
                {tx(`新着 ${unreadMessages.length}件`, `${unreadMessages.length} New`)}
              </span>
            )}
          </div>

          <div className="mt-4 flex-1 space-y-3 overflow-y-auto pr-1">
            {(dashboard?.messages ?? []).length === 0 ? (
              <p className="py-10 text-center text-xl text-slate-400">
                {tx("まだ伝言はありません", "No messages yet")}
              </p>
            ) : (
              (dashboard?.messages ?? []).slice(0, 6).map((msg) => {
                const isUnread = !msg.readAt;
                const isPlaying = playingMessageId === msg.id;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-2xl border-2 p-4 transition ${
                      isUnread
                        ? "border-orange-400 bg-orange-50/70 shadow-sm"
                        : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xl font-extrabold text-slate-900">{msg.senderName}</span>
                        {isUnread && (
                          <span className="rounded-md bg-orange-500 px-2 py-0.5 text-sm font-bold text-white">
                            NEW
                          </span>
                        )}
                        <span className="text-sm text-slate-500">
                          {new Date(msg.createdAt).toLocaleString(locale, {
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void playMessage(msg)}
                        className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-lg font-extrabold shadow transition active:scale-95 ${
                          isPlaying
                            ? "bg-rose-600 text-white"
                            : "bg-teal-600 text-white hover:bg-teal-700"
                        }`}
                      >
                        {isPlaying ? <VolumeX className="h-6 w-6" /> : <Volume2 className="h-6 w-6" />}
                        {isPlaying ? tx("とめる", "Stop") : tx("きく", "Play")}
                      </button>
                    </div>
                    <p className="mt-2.5 text-2xl font-bold leading-relaxed text-slate-900">
                      {msg.transcriptText ||
                        (msg.type === "audio"
                          ? tx(
                              "（音声メッセージ —「きく」を押して再生）",
                              "(Voice message — Tap Play to listen)"
                            )
                          : "")}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 共有カレンダー予定 */}
        <section className="flex min-h-0 flex-col rounded-3xl bg-white p-4 shadow-md ring-1 ring-slate-200 lg:col-span-3">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Calendar className="h-7 w-7 text-sky-600" />
            <h2 className="text-2xl font-extrabold text-slate-900">
              {tx("これからの予定", "Upcoming Events")}
            </h2>
          </div>

          <div className="mt-4 flex-1 space-y-3 overflow-y-auto">
            {(dashboard?.events ?? []).length === 0 ? (
              <p className="py-10 text-center text-xl text-slate-400">
                {tx("予定はありません", "No upcoming events")}
              </p>
            ) : (
              (dashboard?.events ?? []).slice(0, 6).map((ev) => (
                <div
                  key={ev.id}
                  style={{ borderLeftColor: ev.color || "#0f766e" }}
                  className="rounded-2xl border border-slate-200 border-l-8 bg-slate-50 p-3.5"
                >
                  <div className="text-base font-bold text-slate-600">
                    {formatEventTime(ev.startAt, ev.allDay, locale, lang)}
                  </div>
                  <div className="mt-1 text-xl font-extrabold text-slate-900">{ev.title}</div>
                  {ev.description && <p className="mt-1 text-base text-slate-600">{ev.description}</p>}
                </div>
              ))
            )}
          </div>
        </section>

        {/* 写真スライドショー */}
        <section className="min-h-[240px] lg:col-span-4 lg:h-full lg:min-h-0">
          <PhotoSlideshow
            photos={dashboard?.photos ?? []}
            intervalSec={settings.slideshowIntervalSec}
            fullscreen={photoFullscreen}
            onToggleFullscreen={(full) => {
              recordInteraction();
              setPhotoFullscreen(full);
            }}
            clockText={clockText}
            dateText={dateText}
          />
        </section>
      </main>

      {/* 下部アクションバー: 登録済み家族との通話 & 操作 */}
      <footer className="safe-bottom flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-6 py-4 shadow-inner">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-lg font-bold text-slate-600">{tx("テレビ電話:", "Video Call:")}</span>
          {(dashboard?.contacts ?? []).map((contact) => (
            <button
              key={contact.id}
              type="button"
              onClick={() => void handleStartCall(contact.id, contact.name)}
              className="flex items-center gap-2.5 rounded-2xl bg-emerald-600 px-5 py-3 text-xl font-extrabold text-white shadow transition hover:bg-emerald-700 active:scale-95"
            >
              <Phone className="h-6 w-6" />
              {contact.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleAutoAnswer()}
            className={`flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-base font-bold transition ${
              settings.allowAutoAnswer
                ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {settings.allowAutoAnswer ? <Shield className="h-5 w-5" /> : <ShieldOff className="h-5 w-5" />}
            {settings.allowAutoAnswer ? tx("自動応答ON", "Auto-Answer ON") : tx("自動応答OFF", "Auto-Answer OFF")}
          </button>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-base font-bold text-slate-700 hover:bg-slate-200"
          >
            <RefreshCw className="h-5 w-5" />
            {tx("更新", "Refresh")}
          </button>
          <button
            type="button"
            onClick={() => setManualNight(true)}
            className="flex items-center gap-1.5 rounded-xl bg-slate-800 px-4 py-2.5 text-base font-bold text-amber-200 hover:bg-slate-700"
          >
            <Moon className="h-5 w-5" />
            {tx("おやすみ画面", "Night Mode")}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen?.().catch(() => undefined);
              } else {
                document.exitFullscreen?.().catch(() => undefined);
              }
            }}
            className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-base font-bold text-slate-700 hover:bg-slate-200"
          >
            <Maximize className="h-5 w-5" />
            {tx("全画面", "Fullscreen")}
          </button>
        </div>
      </footer>

      {/* トースト通知 */}
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-slate-900/95 px-6 py-4 text-xl font-bold text-white shadow-2xl">
          {toast}
        </div>
      )}

      {/* 夜間おやすみ減光オーバーレイ */}
      <NightOverlay
        visible={showNightOverlay && !activeCall}
        opacity={settings.nightDimOpacity}
        clockText={clockText}
        dateText={dateText}
        onWake={() => {
          recordInteraction();
          setManualNight(false);
          setNightWakeUntil(Date.now() + 3 * 60 * 1000);
        }}
      />

      {/* WebRTC ビデオ通話モーダル */}
      <VideoCallModal
        activeCall={activeCall}
        selfKind="device"
        sendRealtime={sendRealtime}
        signalHandlerRef={callSignalHandlerRef}
        onClose={(reason) => {
          setActiveCall(null);
          if (reason) showToast(reason);
        }}
      />
    </div>
  );
}
