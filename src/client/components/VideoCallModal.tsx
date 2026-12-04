import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import type { CallSessionInfo, RealtimeEvent } from "@shared/types";
import { apiFetch } from "../lib/api";
import { useI18n } from "../lib/i18n";

export type CallDirection = "outgoing" | "incoming";

export interface ActiveCallState {
  session: CallSessionInfo;
  direction: CallDirection;
}

interface VideoCallModalProps {
  activeCall: ActiveCallState | null;
  selfKind: "device" | "user";
  sendRealtime: (payload: Record<string, unknown>) => boolean;
  /** M-3: useState バッチによる ICE 取りこぼしを防ぐため同期ハンドラを ref 経由で登録 */
  signalHandlerRef: React.MutableRefObject<((event: RealtimeEvent) => void) | null>;
  onClose: (reason?: string) => void;
}

const RING_TIMEOUT_MS = 75_000;

/**
 * Web Audio API で優しいチャイム音を鳴らす（外部音声ファイル不要）
 */
function playGentleRingTone(): () => void {
  let timer: number | null = null;
  let ctx: AudioContext | null = null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AudioCtx();
    const chime = () => {
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.16 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.5);
      });
    };
    chime();
    timer = window.setInterval(chime, 2400);
  } catch {
    // autoplay blocked
  }

  return () => {
    if (timer) window.clearInterval(timer);
    ctx?.close().catch(() => undefined);
  };
}

export function VideoCallModal({
  activeCall,
  selfKind,
  sendRealtime,
  signalHandlerRef,
  onClose,
}: VideoCallModalProps) {
  const { tx } = useI18n();
  const [phase, setPhase] = useState<"ringing" | "connecting" | "connected">("ringing");
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoCountdown, setAutoCountdown] = useState<number | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pcInitPromiseRef = useRef<Promise<RTCPeerConnection | null> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  // C-1: 明示的承認フラグ（着信側は応答操作または正当な自動応答成立まで false を維持）
  const approvedRef = useRef<boolean>(false);

  const peerTarget = activeCall
    ? activeCall.direction === "outgoing"
      ? { kind: activeCall.session.calleeKind, id: activeCall.session.calleeId }
      : { kind: activeCall.session.callerKind, id: activeCall.session.callerId }
    : null;

  const peerName = activeCall
    ? activeCall.direction === "outgoing"
      ? activeCall.session.calleeName
      : activeCall.session.callerName
    : "";

  const cleanupMedia = useCallback(() => {
    pcInitPromiseRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pendingIceRef.current = [];
  }, []);

  const handleHangup = useCallback(
    async (status: "ended" | "rejected" | "missed" = "ended", closeMessage?: string) => {
      if (activeCall) {
        sendRealtime({
          type: status === "rejected" ? "call:reject" : "call:hangup",
          callId: activeCall.session.callId,
        });
        await apiFetch(`/api/v1/calls/${activeCall.session.callId}/end`, {
          method: "POST",
          useDeviceToken: selfKind === "device",
          body: JSON.stringify({ status }),
        }).catch(() => undefined);
      }
      cleanupMedia();
      onClose(closeMessage);
    },
    [activeCall, cleanupMedia, onClose, selfKind, sendRealtime]
  );

  // M-3: 進行中の初期化 Promise を共有し、PeerConnection / MediaStream の二重生成を防止
  const ensurePeerConnection = useCallback(async () => {
    if (!activeCall) return null;
    if (pcRef.current) return pcRef.current;
    if (pcInitPromiseRef.current) return pcInitPromiseRef.current;

    const initPromise = (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      const pc = new RTCPeerConnection({
        iceServers: activeCall.session.iceServers as RTCIceServer[],
      });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
        }
        setPhase("connected");
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && peerTarget) {
          sendRealtime({
            type: "call:signal",
            callId: activeCall.session.callId,
            targetKind: peerTarget.kind,
            targetId: peerTarget.id,
            signal: { kind: "ice", candidate: ev.candidate.toJSON() },
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          setPhase("connected");
        } else if (pc.connectionState === "failed") {
          // M-2: 接続失敗時に自動で画面を閉じてクリーンアップ
          void handleHangup("ended", tx("通話接続に失敗しました", "Call connection failed"));
        } else if (pc.connectionState === "closed") {
          cleanupMedia();
        }
      };

      return pc;
    })();

    pcInitPromiseRef.current = initPromise;
    try {
      return await initPromise;
    } catch (err) {
      pcInitPromiseRef.current = null;
      throw err;
    }
  }, [activeCall, cleanupMedia, handleHangup, peerTarget, sendRealtime, tx]);

  const startOffer = useCallback(async () => {
    if (!activeCall || !peerTarget) return;
    try {
      setPhase("connecting");
      const pc = await ensurePeerConnection();
      if (!pc) return;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendRealtime({
        type: "call:signal",
        callId: activeCall.session.callId,
        targetKind: peerTarget.kind,
        targetId: peerTarget.id,
        signal: { kind: "offer", sdp: offer.sdp ?? "" },
      });
    } catch {
      setError(
        tx(
          "カメラ・マイクの起動に失敗しました。権限を確認してください。",
          "Failed to start camera or microphone. Please check permissions."
        )
      );
    }
  }, [activeCall, ensurePeerConnection, peerTarget, sendRealtime, tx]);

  const handleAccept = useCallback(async () => {
    if (!activeCall) return;
    approvedRef.current = true;
    setAutoCountdown(null);
    setPhase("connecting");
    try {
      await ensurePeerConnection();
      sendRealtime({
        type: "call:accept",
        callId: activeCall.session.callId,
      });
    } catch {
      approvedRef.current = false;
      setError(
        tx(
          "カメラ・マイクの起動に失敗しました。権限を確認してください。",
          "Failed to start camera or microphone. Please check permissions."
        )
      );
    }
  }, [activeCall, ensurePeerConnection, sendRealtime, tx]);

  // 初期化・自動応答カウントダウン・呼び出しタイムアウト
  useEffect(() => {
    if (!activeCall) {
      approvedRef.current = false;
      cleanupMedia();
      setPhase("ringing");
      setError(null);
      setAutoCountdown(null);
      return;
    }

    approvedRef.current = activeCall.direction === "outgoing";
    setPhase("ringing");
    setError(null);

    if (activeCall.direction === "outgoing") {
      void ensurePeerConnection().catch(() => {
        setError(tx("カメラ・マイクの使用を許可してください", "Please allow camera and microphone access"));
      });
    }

    let autoTimer: number | null = null;
    if (activeCall.direction === "incoming" && activeCall.session.autoAnswer && selfKind === "device") {
      setAutoCountdown(3);
      autoTimer = window.setInterval(() => {
        setAutoCountdown((prev) => {
          if (prev === null) return null;
          if (prev <= 1) {
            if (autoTimer) window.clearInterval(autoTimer);
            void handleAccept();
            return null;
          }
          return prev - 1;
        });
      }, 1000);
    }

    return () => {
      if (autoTimer) window.clearInterval(autoTimer);
    };
  }, [activeCall?.session.callId]);

  // M-2: 呼び出し中 (phase === "ringing") の間だけチャイムを鳴らし、75秒で自動タイムアウト終了
  useEffect(() => {
    if (!activeCall || phase !== "ringing") return;
    const stopRing = playGentleRingTone();
    const timeoutId = window.setTimeout(() => {
      void handleHangup("missed", tx("呼び出しがタイムアウトしました", "Call timed out"));
    }, RING_TIMEOUT_MS);

    return () => {
      stopRing();
      window.clearTimeout(timeoutId);
    };
  }, [activeCall, phase, handleHangup, tx]);

  // M-3: 全 WebRTC シグナルを ref 経由で同期キュー処理（ICE 候補取りこぼしゼロ）
  useEffect(() => {
    if (!activeCall) {
      signalHandlerRef.current = null;
      return;
    }

    signalHandlerRef.current = (event: RealtimeEvent) => {
      if (event.type === "call:accept" && event.callId === activeCall.session.callId) {
        if (activeCall.direction === "outgoing") {
          void startOffer();
        }
        return;
      }

      if (
        (event.type === "call:reject" || event.type === "call:hangup") &&
        event.callId === activeCall.session.callId
      ) {
        cleanupMedia();
        onClose(
          event.type === "call:reject"
            ? tx("相手が通話に出られませんでした", "The call was declined")
            : tx("通話が終了しました", "Call ended")
        );
        return;
      }

      if (event.type === "call:signal" && event.callId === activeCall.session.callId) {
        // C-1: 着信者が明示承認する前の offer / ICE は完全に無視
        if (!approvedRef.current) return;

        void (async () => {
          try {
            const pc = await ensurePeerConnection();
            if (!pc) return;
            const sig = event.signal;

            if (sig.kind === "offer") {
              setPhase("connecting");
              await pc.setRemoteDescription({ type: "offer", sdp: sig.sdp });
              for (const c of pendingIceRef.current) {
                await pc.addIceCandidate(c).catch(() => undefined);
              }
              pendingIceRef.current = [];
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              if (peerTarget) {
                sendRealtime({
                  type: "call:signal",
                  callId: activeCall.session.callId,
                  targetKind: peerTarget.kind,
                  targetId: peerTarget.id,
                  signal: { kind: "answer", sdp: answer.sdp ?? "" },
                });
              }
            } else if (sig.kind === "answer") {
              await pc.setRemoteDescription({ type: "answer", sdp: sig.sdp });
              for (const c of pendingIceRef.current) {
                await pc.addIceCandidate(c).catch(() => undefined);
              }
              pendingIceRef.current = [];
            } else if (sig.kind === "ice") {
              const candidate = sig.candidate as RTCIceCandidateInit;
              if (pc.remoteDescription) {
                await pc.addIceCandidate(candidate).catch(() => undefined);
              } else {
                pendingIceRef.current.push(candidate);
              }
            }
          } catch {
            // ignore transient signaling errors
          }
        })();
      }
    };

    return () => {
      signalHandlerRef.current = null;
    };
  }, [activeCall, cleanupMedia, ensurePeerConnection, onClose, peerTarget, sendRealtime, signalHandlerRef, startOffer, tx]);

  useEffect(() => {
    return () => cleanupMedia();
  }, [cleanupMedia]);

  if (!activeCall) return null;

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    setCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-white">
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-slate-900">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`h-full w-full object-cover ${phase === "connected" ? "opacity-100" : "opacity-25"}`}
        />

        {phase !== "connected" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 p-6 text-center">
            <div className="animate-soft-pulse flex h-28 w-28 items-center justify-center rounded-full bg-emerald-500/20 text-5xl font-bold text-emerald-300 ring-4 ring-emerald-400/50">
              {peerName.slice(0, 1)}
            </div>
            <h2 className="mt-6 text-4xl font-extrabold">{peerName}</h2>
            <p className="mt-2 text-xl text-slate-300">
              {phase === "connecting"
                ? tx("映像をつないでいます...", "Connecting video...")
                : activeCall.direction === "incoming"
                  ? tx("テレビ電話がかかってきました", "Incoming video call")
                  : tx("呼び出しています...", "Calling...")}
            </p>
            {autoCountdown !== null && (
              <p className="mt-3 rounded-full bg-amber-400/20 px-4 py-1.5 text-lg font-bold text-amber-300">
                {tx(
                  `見守り通話：${autoCountdown}秒後に自動でつながります`,
                  `Drop-in call: answering in ${autoCountdown}s`
                )}
              </p>
            )}
            {error && <p className="mt-4 rounded-xl bg-rose-500/30 px-4 py-2 text-base text-rose-200">{error}</p>}
          </div>
        )}

        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="absolute bottom-4 right-4 h-36 w-28 rounded-2xl border-2 border-white/40 bg-black object-cover shadow-xl sm:h-44 sm:w-32"
        />
      </div>

      <div className="safe-bottom-lg flex items-center justify-center gap-5 bg-slate-950/95 px-6 pt-6">
        {activeCall.direction === "incoming" && phase === "ringing" ? (
          <>
            <button
              type="button"
              onClick={() => void handleAccept()}
              className="flex items-center gap-3 rounded-full bg-emerald-500 px-10 py-5 text-2xl font-extrabold text-slate-950 shadow-xl hover:bg-emerald-400 active:scale-95"
            >
              <Phone className="h-8 w-8" />
              {tx("でる", "Answer")}
            </button>
            <button
              type="button"
              onClick={() => void handleHangup("rejected")}
              className="flex items-center gap-3 rounded-full bg-rose-600 px-10 py-5 text-2xl font-extrabold text-white shadow-xl hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-8 w-8" />
              {tx("でない", "Decline")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMute}
              className={`flex h-16 w-16 items-center justify-center rounded-full transition ${
                muted ? "bg-rose-500 text-white" : "bg-slate-800 text-white hover:bg-slate-700"
              }`}
              aria-label={muted ? tx("ミュート解除", "Unmute") : tx("ミュート", "Mute")}
            >
              {muted ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              className={`flex h-16 w-16 items-center justify-center rounded-full transition ${
                cameraOff ? "bg-rose-500 text-white" : "bg-slate-800 text-white hover:bg-slate-700"
              }`}
              aria-label={cameraOff ? tx("カメラON", "Turn camera on") : tx("カメラOFF", "Turn camera off")}
            >
              {cameraOff ? <VideoOff className="h-7 w-7" /> : <Video className="h-7 w-7" />}
            </button>
            <button
              type="button"
              onClick={() => void handleHangup("ended")}
              className="flex items-center gap-2 rounded-full bg-rose-600 px-8 py-4 text-xl font-extrabold text-white shadow-xl hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-7 w-7" />
              {tx("通話を切る", "End Call")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
