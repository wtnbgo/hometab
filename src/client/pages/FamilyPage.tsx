import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Image as ImageIcon,
  LogOut,
  MessageSquare,
  Mic,
  Pencil,
  Phone,
  Plus,
  Send,
  Settings,
  Sun,
  Trash2,
  Type,
  Upload,
  Video,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  CalendarEventItem,
  CallLogItem,
  CallSessionInfo,
  DeviceSummary,
  MessageItem,
  PhotoItem,
  RealtimeEvent,
} from "@shared/types";
import { apiFetch } from "../lib/api";
import { useRealtime } from "../lib/realtime";
import { subscribeWebPush, unsubscribeWebPush } from "../lib/push";
import { VoiceRecorder } from "../components/VoiceRecorder";
import { VideoCallModal, type ActiveCallState } from "../components/VideoCallModal";

type TabKey = "messages" | "calendar" | "photos" | "call";

interface AuthMeResponse {
  authenticated: boolean;
  principal: {
    kind: "user";
    user: { id: string; name: string; email: string; role: "admin" | "family" };
  } | null;
}

export function FamilyPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [user, setUser] = useState<AuthMeResponse["principal"] | null>(null);
  const [tab, setTab] = useState<TabKey>("messages");
  const [messageMode, setMessageMode] = useState<"voice" | "text">("voice");

  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [callLogs, setCallLogs] = useState<CallLogItem[]>([]);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [callingBusy, setCallingBusy] = useState(false);
  const callSignalHandlerRef = useRef<((event: RealtimeEvent) => void) | null>(null);

  // テキスト伝言フォーム
  const [textBody, setTextBody] = useState("");
  const [sendingText, setSendingText] = useState(false);

  // 予定登録フォーム
  const [evTitle, setEvTitle] = useState("");
  const [evStart, setEvStart] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [evAllDay, setEvAllDay] = useState(false);
  const [evDesc, setEvDesc] = useState("");
  const [savingEvent, setSavingEvent] = useState(false);

  // 写真アップロードフォーム
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoCaption, setPhotoCaption] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [savingName, setSavingName] = useState(false);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((p) => (p === msg ? null : p)), 3500);
  };

  const loadAll = useCallback(async () => {
    try {
      const [devRes, msgRes, evRes, phRes, calRes] = await Promise.all([
        apiFetch<{ devices: DeviceSummary[] }>("/api/v1/devices"),
        apiFetch<{ messages: MessageItem[] }>("/api/v1/messages?limit=30"),
        apiFetch<{ events: CalendarEventItem[] }>("/api/v1/calendar/events"),
        apiFetch<{ photos: PhotoItem[] }>("/api/v1/photos"),
        apiFetch<{ calls: CallLogItem[] }>("/api/v1/calls"),
      ]);
      setDevices(devRes.devices);
      setMessages(msgRes.messages);
      setEvents(evRes.events);
      setPhotos(phRes.photos);
      setCallLogs(calRes.calls);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    (async () => {
      const me = await apiFetch<AuthMeResponse>("/api/v1/auth/me").catch(() => null);
      if (!me?.authenticated || me.principal?.kind !== "user") {
        navigate("/login", { replace: true });
        return;
      }
      setUser(me.principal);
      await loadAll();

      // 通知リンク (?call=cal_xxx) または H-2: 自分宛ての呼び出し中着信 (/calls/pending) をチェック
      const incomingCallId = searchParams.get("call");
      if (incomingCallId) {
        const res = await apiFetch<{ call: CallSessionInfo; status: string }>(
          `/api/v1/calls/${encodeURIComponent(incomingCallId)}`
        ).catch(() => null);
        if (res && res.status === "ringing") {
          setActiveCall({ session: res.call, direction: "incoming" });
        }
        setSearchParams({}, { replace: true });
      } else {
        const pending = await apiFetch<{ call: CallSessionInfo | null }>("/api/v1/calls/pending").catch(
          () => null
        );
        if (pending?.call) {
          setActiveCall({ session: pending.call, direction: "incoming" });
        }
      }
    })();
  }, [loadAll, navigate, searchParams, setSearchParams]);

  // H-2: バックグラウンドから復帰したときも未応答の着信を確認
  useEffect(() => {
    if (!user) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void apiFetch<{ call: CallSessionInfo | null }>("/api/v1/calls/pending")
        .then((res) => {
          if (res.call) {
            setActiveCall((prev) => prev ?? { session: res.call!, direction: "incoming" });
          }
        })
        .catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [user]);

  const handleRealtime = useCallback(
    (event: RealtimeEvent) => {
      if (event.type === "message:new") {
        setMessages((prev) => (prev.some((m) => m.id === event.message.id) ? prev : [event.message, ...prev]));
      } else if (event.type === "message:read") {
        setMessages((prev) =>
          prev.map((m) => (m.id === event.messageId ? { ...m, readAt: event.readAt } : m))
        );
      } else if (event.type === "checkin:new") {
        setDevices((prev) =>
          prev.map((d) => (d.id === event.checkin.deviceId ? { ...d, todayCheckin: event.checkin } : d))
        );
        flash("実家タブレットから「おはよう！」が届きました！");
      } else if (event.type === "presence:update") {
        setDevices((prev) =>
          prev.map((d) =>
            d.id === event.deviceId ? { ...d, online: event.online, lastSeenAt: event.lastSeenAt } : d
          )
        );
      } else if (event.type === "calendar:changed" || event.type === "photos:changed") {
        void loadAll();
      } else if (event.type === "call:ring") {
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
    [loadAll]
  );

  const { send: sendRealtime } = useRealtime(Boolean(user), "user", handleRealtime);

  const handleStartVideoCall = async (deviceId: string) => {
    setCallingBusy(true);
    try {
      const res = await apiFetch<{ call: CallSessionInfo }>("/api/v1/calls", {
        method: "POST",
        body: JSON.stringify({ targetDeviceId: deviceId }),
      });
      setActiveCall({ session: res.call, direction: "outgoing" });
    } catch (err) {
      flash(err instanceof Error ? err.message : "発信に失敗しました");
    } finally {
      setCallingBusy(false);
    }
  };

  const handleEnablePush = async () => {
    const res = await subscribeWebPush();
    flash(res.message);
  };

  const handleSendVoice = async (blob: Blob, durationSec: number, fallbackTranscript: string) => {
    const fd = new FormData();
    const ext = blob.type.includes("mp4") ? "m4a" : "webm";
    fd.append("audio", new File([blob], `voice.${ext}`, { type: blob.type || "audio/webm" }));
    fd.append("durationSec", String(durationSec));
    if (fallbackTranscript.trim()) {
      fd.append("transcript", fallbackTranscript.trim());
    }
    const res = await apiFetch<{ message: MessageItem }>("/api/v1/messages", {
      method: "POST",
      body: fd,
    });
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [res.message, ...prev]));
    flash("音声伝言を送信しました（自動テキスト化完了）");
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textBody.trim()) return;
    setSendingText(true);
    try {
      const res = await apiFetch<{ message: MessageItem }>("/api/v1/messages", {
        method: "POST",
        body: JSON.stringify({ text: textBody.trim() }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [res.message, ...prev]));
      setTextBody("");
      flash("テキスト伝言を送信しました");
    } finally {
      setSendingText(false);
    }
  };

  const handleDeleteMessage = async (id: string) => {
    await apiFetch(`/api/v1/messages/${id}`, { method: "DELETE" });
    setMessages((prev) => prev.filter((m) => m.id !== id));
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim()) return;
    setSavingEvent(true);
    try {
      const isoStart = new Date(evStart).toISOString();
      await apiFetch("/api/v1/calendar/events", {
        method: "POST",
        body: JSON.stringify({
          title: evTitle.trim(),
          startAt: isoStart,
          allDay: evAllDay,
          description: evDesc.trim() || null,
        }),
      });
      setEvTitle("");
      setEvDesc("");
      await loadAll();
      flash("共通カレンダーに予定を登録しました");
    } finally {
      setSavingEvent(false);
    }
  };

  const handleDeleteEvent = async (id: string) => {
    await apiFetch(`/api/v1/calendar/events/${id}`, { method: "DELETE" });
    setEvents((prev) => prev.filter((e) => e.id !== id));
  };

  const handleUploadPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!photoFile) return;
    setUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append("photo", photoFile);
      if (photoCaption.trim()) fd.append("caption", photoCaption.trim());
      await apiFetch("/api/v1/photos", { method: "POST", body: fd });
      setPhotoFile(null);
      setPhotoCaption("");
      await loadAll();
      flash("写真をスライドショーに追加しました");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeletePhoto = async (id: string) => {
    await apiFetch(`/api/v1/photos/${id}`, { method: "DELETE" });
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  const handleLogout = async () => {
    await unsubscribeWebPush();
    await apiFetch("/api/v1/auth/logout", { method: "POST" });
    navigate("/login", { replace: true });
  };

  const handleOpenNameEdit = () => {
    setNameInput(user?.user.name ?? "");
    setEditingName(true);
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setSavingName(true);
    try {
      const res = await apiFetch<{ name: string }>("/api/v1/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ name: trimmed }),
      });
      setUser((prev) => (prev ? { ...prev, user: { ...prev.user, name: res.name } } : prev));
      setEditingName(false);
      flash(`表示名を「${res.name}」に変更しました`);
    } catch (err) {
      flash(err instanceof Error ? err.message : "名前の変更に失敗しました");
    } finally {
      setSavingName(false);
    }
  };

  const primaryDevice = devices[0] ?? null;

  return (
    <div className="min-h-screen bg-slate-100 pb-28">
      {/* ヘッダー（iPhone Dynamic Island / ノッチ回避の safe-header 対応） */}
      <header className="safe-header sticky top-0 z-20 bg-slate-900 px-4 pb-3.5 text-white shadow">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-lg font-bold">HomeTab 家族アプリ</h1>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300">
              <span className="truncate">{user?.user.name ?? ""} としてログイン中</span>
              <button
                type="button"
                onClick={handleOpenNameEdit}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold text-teal-200 hover:bg-white/20"
                title="自分の表示名を変更"
              >
                <Pencil className="h-3 w-3" />
                名前変更
              </button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {user?.user.role === "admin" && (
              <Link
                to="/admin"
                className="flex items-center gap-1 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20"
              >
                <Settings className="h-4 w-4" />
                管理画面
              </Link>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl bg-white/10 p-2 text-slate-200 hover:bg-white/20"
              aria-label="ログアウト"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* 自分の表示名変更モーダル */}
      {editingName && (
        <div
          onClick={() => setEditingName(false)}
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveName}
            className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">自分の表示名を変更</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                実家タブレットの伝言やテレビ電話ボタンに表示される名前です。
              </p>
            </div>
            <input
              type="text"
              required
              maxLength={60}
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="例: 太郎、お兄ちゃん"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base focus:border-teal-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingName(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={savingName}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {savingName ? "保存中..." : "保存する"}
              </button>
            </div>
          </form>
        </div>
      )}

      <main className="mx-auto max-w-2xl space-y-5 p-4">
        {/* 実家タブレット見守りステータスカード */}
        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-500">実家タブレットの見守り状況</p>
              <h2 className="text-base font-bold text-slate-900">
                {primaryDevice ? primaryDevice.name : "まだタブレットが登録されていません"}
              </h2>
            </div>
            {primaryDevice && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${
                  primaryDevice.online
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-200 text-slate-600"
                }`}
              >
                {primaryDevice.online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                {primaryDevice.online ? "オンライン" : "オフライン"}
              </span>
            )}
          </div>

          {primaryDevice && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${
                  primaryDevice.todayCheckin
                    ? "bg-amber-50 text-amber-900"
                    : "bg-slate-50 text-slate-600"
                }`}
              >
                <Sun className="h-4 w-4 text-amber-500" />
                {primaryDevice.todayCheckin
                  ? `今日のおはよう確認済み (${new Date(primaryDevice.todayCheckin.createdAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })})`
                  : "今日のおはよう：まだ押されていません"}
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <CheckCircle2 className="h-4 w-4 text-teal-600" />
                最終操作:{" "}
                {primaryDevice.lastInteractionAt
                  ? new Date(primaryDevice.lastInteractionAt).toLocaleString("ja-JP")
                  : "記録なし"}
              </div>
            </div>
          )}
        </section>

        {notice && (
          <div className="rounded-xl bg-teal-600 px-4 py-3 text-sm font-bold text-white shadow">
            {notice}
          </div>
        )}

        {/* タブ1: 伝言（音声がデフォルト） */}
        {tab === "messages" && (
          <section className="space-y-4">
            <div className="flex rounded-xl bg-slate-200 p-1">
              <button
                type="button"
                onClick={() => setMessageMode("voice")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-bold transition ${
                  messageMode === "voice" ? "bg-white text-teal-700 shadow" : "text-slate-600"
                }`}
              >
                <Mic className="h-4 w-4" />
                音声で送る（おすすめ）
              </button>
              <button
                type="button"
                onClick={() => setMessageMode("text")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-bold transition ${
                  messageMode === "text" ? "bg-white text-teal-700 shadow" : "text-slate-600"
                }`}
              >
                <Type className="h-4 w-4" />
                テキストで送る
              </button>
            </div>

            {messageMode === "voice" ? (
              <VoiceRecorder onSend={handleSendVoice} />
            ) : (
              <form
                onSubmit={handleSendText}
                className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
              >
                <textarea
                  rows={3}
                  required
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                  placeholder="実家へ伝えたいメッセージを入力（タブレットで自動読み上げも可能です）"
                  className="w-full rounded-xl border border-slate-300 p-3 text-base focus:border-teal-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingText}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 py-3 font-bold text-white shadow hover:bg-teal-700 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {sendingText ? "送信中..." : "テキスト伝言を送る"}
                </button>
              </form>
            )}

            <div className="space-y-2.5">
              <h3 className="text-sm font-bold text-slate-600">最近の伝言</h3>
              {messages.map((m) => (
                <div key={m.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{m.senderName}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                        {m.type === "audio" ? "音声" : "テキスト"}
                      </span>
                      {m.readAt ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-600">
                          <Check className="h-3.5 w-3.5" />
                          既読
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-orange-600">未読</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {new Date(m.createdAt).toLocaleString("ja-JP", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMessage(m.id)}
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="削除"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {m.transcriptText && (
                    <p className="mt-2 text-base font-medium text-slate-800">{m.transcriptText}</p>
                  )}
                  {m.audioUrl && <audio controls src={m.audioUrl} className="mt-2 w-full" />}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* タブ2: 共通カレンダー予定 */}
        {tab === "calendar" && (
          <section className="space-y-4">
            <form
              onSubmit={handleCreateEvent}
              className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
            >
              <h3 className="flex items-center gap-1.5 font-bold text-slate-800">
                <Plus className="h-4 w-4 text-teal-600" />
                予定を登録
              </h3>
              <input
                type="text"
                required
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="予定タイトル（例: 病院の予約、孫が遊びに行くよ）"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="datetime-local"
                  required
                  value={evStart}
                  onChange={(e) => setEvStart(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <label className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={evAllDay}
                    onChange={(e) => setEvAllDay(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  終日
                </label>
              </div>
              <input
                type="text"
                value={evDesc}
                onChange={(e) => setEvDesc(e.target.value)}
                placeholder="メモ（任意）"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={savingEvent}
                className="w-full rounded-xl bg-teal-600 py-2.5 font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {savingEvent ? "登録中..." : "共通カレンダーに追加"}
              </button>
            </form>

            <div className="space-y-2">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
                >
                  <div>
                    <div className="text-xs font-semibold text-teal-700">
                      {new Date(ev.startAt).toLocaleString("ja-JP", {
                        month: "numeric",
                        day: "numeric",
                        weekday: "short",
                        hour: ev.allDay ? undefined : "2-digit",
                        minute: ev.allDay ? undefined : "2-digit",
                      })}
                      {ev.allDay ? " 終日" : ""}
                    </div>
                    <div className="font-bold text-slate-900">{ev.title}</div>
                    {ev.description && <div className="text-xs text-slate-500">{ev.description}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteEvent(ev.id)}
                    className="text-slate-400 hover:text-rose-600"
                    aria-label="予定を削除"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* タブ3: 写真スライドショー */}
        {tab === "photos" && (
          <section className="space-y-4">
            <form
              onSubmit={handleUploadPhoto}
              className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
            >
              <h3 className="flex items-center gap-1.5 font-bold text-slate-800">
                <Upload className="h-4 w-4 text-teal-600" />
                実家スライドショーへ写真を追加
              </h3>
              <input
                type="file"
                accept="image/*"
                required
                onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-teal-50 file:px-4 file:py-2 file:font-semibold file:text-teal-700 hover:file:bg-teal-100"
              />
              <input
                type="text"
                value={photoCaption}
                onChange={(e) => setPhotoCaption(e.target.value)}
                placeholder="写真の一言コメント（任意）"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={uploadingPhoto || !photoFile}
                className="w-full rounded-xl bg-teal-600 py-2.5 font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {uploadingPhoto ? "アップロード中..." : "写真を送る"}
              </button>
            </form>

            <div className="grid grid-cols-2 gap-3">
              {photos.map((p) => (
                <div key={p.id} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
                  <img src={p.url} alt={p.caption ?? ""} className="h-36 w-full object-cover" />
                  <div className="flex items-center justify-between p-2.5">
                    <span className="truncate text-xs font-medium text-slate-700">
                      {p.caption || "キャプションなし"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeletePhoto(p.id)}
                      className="text-slate-400 hover:text-rose-600"
                      aria-label="削除"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* タブ4: ビデオ通話（WebRTC） */}
        {tab === "call" && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <Video className="h-8 w-8" />
              </div>
              <h3 className="mt-4 text-lg font-bold text-slate-900">実家とテレビ電話（WebRTC）</h3>
              <p className="mt-1 text-sm text-slate-600">
                登録済み家族メンバーだけが実家のタブレットと安全に通話できます。
              </p>

              <div className="mt-5 space-y-2.5">
                {devices.length === 0 ? (
                  <p className="text-sm text-slate-500">管理画面から実家タブレットを登録すると発信できます。</p>
                ) : (
                  devices.map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      disabled={callingBusy}
                      onClick={() => void handleStartVideoCall(dev.id)}
                      className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-4 text-lg font-extrabold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-700 active:scale-95 disabled:opacity-50"
                    >
                      <Phone className="h-6 w-6" />
                      {dev.name} へかける（{dev.online ? "オンライン" : "オフライン"}）
                    </button>
                  ))
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleEnablePush()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                <Bell className="h-4 w-4 text-teal-600" />
                実家からの着信プッシュ通知を有効にする
              </button>
            </div>

            {callLogs.length > 0 && (
              <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <h4 className="mb-2 text-sm font-bold text-slate-700">最近の通話履歴</h4>
                <div className="space-y-2">
                  {callLogs.slice(0, 8).map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-slate-800">
                        {log.callerType === "device" ? "実家 → 家族" : "家族 → 実家"}（{log.status}）
                      </span>
                      <span className="text-slate-500">
                        {new Date(log.startedAt).toLocaleString("ja-JP", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* WebRTC ビデオ通話モーダル */}
      <VideoCallModal
        activeCall={activeCall}
        selfKind="user"
        sendRealtime={sendRealtime}
        signalHandlerRef={callSignalHandlerRef}
        onClose={(reason) => {
          setActiveCall(null);
          void loadAll();
          if (reason) flash(reason);
        }}
      />

      {/* モバイル下部ナビゲーション（iPhone ホームバー回避の safe-bottom 対応） */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto grid max-w-2xl grid-cols-4">
          {[
            { key: "messages" as const, label: "伝言", icon: MessageSquare },
            { key: "calendar" as const, label: "予定", icon: Calendar },
            { key: "photos" as const, label: "写真", icon: ImageIcon },
            { key: "call" as const, label: "通話", icon: Phone },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex flex-col items-center py-2.5 text-xs font-bold transition ${
                  active ? "text-teal-600" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Icon className="mb-1 h-5 w-5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
