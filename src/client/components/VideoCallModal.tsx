import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import type { CallSessionInfo, RealtimeEvent } from "@shared/types";
import { apiFetch } from "../lib/api";

export type CallDirection = "outgoing" | "incoming";

export interface ActiveCallState {
  session: CallSessionInfo;
  direction: CallDirection;
}

interface VideoCallModalProps {
  activeCall: ActiveCallState | null;
  selfKind: "device" | "user";
  sendRealtime: (payload: Record<string, unknown>) => boolean;
  incomingSignal: RealtimeEvent | null;
  onClose: (reason?: string) => void;
}

/**
 * Web Audio API で優しいチャイム音を鳴らす（外部音声ファイル不要）
 */
function playGentleRingTone(): () => void {
  let timer: number | null = null;
  let ctx: AudioContext | null = null;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
  incomingSignal,
  onClose,
}: VideoCallModalProps) {
  const [phase, setPhase] = useState<"ringing" | "connecting" | "connected">("ringing");
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoCountdown, setAutoCountdown] = useState<number | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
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
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pendingIceRef.current = [];
  }, []);

  const ensurePeerConnection = useCallback(async () => {
    if (!activeCall) return null;
    if (pcRef.current) return pcRef.current;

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
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        cleanupMedia();
      }
    };

    return pc;
  }, [activeCall, cleanupMedia, peerTarget, sendRealtime]);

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
      setError("カメラ・マイクの起動に失敗しました。権限を確認してください。");
    }
  }, [activeCall, ensurePeerConnection, peerTarget, sendRealtime]);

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
      setError("カメラ・マイクの起動に失敗しました。権限を確認してください。");
    }
  }, [activeCall, ensurePeerConnection, sendRealtime]);

  const handleHangup = useCallback(
    async (status = "ended") => {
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
      onClose();
    },
    [activeCall, cleanupMedia, onClose, selfKind, sendRealtime]
  );

  // 初期化 & 着信音制御
  useEffect(() => {
    if (!activeCall) {
      approvedRef.current = false;
      cleanupMedia();
      setPhase("ringing");
      setError(null);
      setAutoCountdown(null);
      return;
    }

    // C-1: 発信側のみ即時承認、着信側は明示応答または正当な自動応答まで未承認
    approvedRef.current = activeCall.direction === "outgoing";
    setPhase("ringing");
    setError(null);

    // 発信側は即カメラプレビュー準備
    if (activeCall.direction === "outgoing") {
      void ensurePeerConnection().catch(() => {
        setError("カメラ・マイクの使用を許可してください");
      });
    }

    // 信頼済み家族の自動応答（見守り通話）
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

    const stopRing = playGentleRingTone();
    return () => {
      stopRing();
      if (autoTimer) window.clearInterval(autoTimer);
    };
  }, [activeCall?.session.callId]);

  // 接続完了したら着信音やカウントダウン不要
  useEffect(() => {
    if (!activeCall || !incomingSignal) return;

    if (incomingSignal.type === "call:accept" && incomingSignal.callId === activeCall.session.callId) {
      if (activeCall.direction === "outgoing") {
        void startOffer();
      }
      return;
    }

    if (
      (incomingSignal.type === "call:reject" || incomingSignal.type === "call:hangup") &&
      incomingSignal.callId === activeCall.session.callId
    ) {
      cleanupMedia();
      onClose(incomingSignal.type === "call:reject" ? "相手が通話に出られませんでした" : "通話が終了しました");
      return;
    }

    if (incomingSignal.type === "call:signal" && incomingSignal.callId === activeCall.session.callId) {
      // C-1: 着信者が明示承認する前の offer / ICE は完全に無視し、絶対に getUserMedia() を呼ばない
      if (!approvedRef.current) {
        return;
      }
      void (async () => {
        try {
          const pc = await ensurePeerConnection();
          if (!pc) return;
          const sig = incomingSignal.signal;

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
  }, [incomingSignal]);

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
      {/* 相手映像（フルスクリーン） */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-slate-900">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`h-full w-full object-cover ${phase === "connected" ? "opacity-100" : "opacity-25"}`}
        />

        {/* 呼び出し中・着信中オーバーレイ */}
        {phase !== "connected" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 p-6 text-center">
            <div className="animate-soft-pulse flex h-28 w-28 items-center justify-center rounded-full bg-emerald-500/20 text-5xl font-bold text-emerald-300 ring-4 ring-emerald-400/50">
              {peerName.slice(0, 1)}
            </div>
            <h2 className="mt-6 text-4xl font-extrabold">{peerName}</h2>
            <p className="mt-2 text-xl text-slate-300">
              {phase === "connecting"
                ? "映像をつないでいます..."
                : activeCall.direction === "incoming"
                  ? "テレビ電話がかかってきました"
                  : "呼び出しています..."}
            </p>
            {autoCountdown !== null && (
              <p className="mt-3 rounded-full bg-amber-400/20 px-4 py-1.5 text-lg font-bold text-amber-300">
                見守り通話：{autoCountdown}秒後に自動でつながります
              </p>
            )}
            {error && <p className="mt-4 rounded-xl bg-rose-500/30 px-4 py-2 text-base text-rose-200">{error}</p>}
          </div>
        )}

        {/* 自分の映像ワイプ */}
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="absolute bottom-4 right-4 h-36 w-28 rounded-2xl border-2 border-white/40 bg-black object-cover shadow-xl sm:h-44 sm:w-32"
        />
      </div>

      {/* 下部コントロール */}
      <div className="flex items-center justify-center gap-5 bg-slate-950/95 px-6 py-6">
        {activeCall.direction === "incoming" && phase === "ringing" ? (
          <>
            <button
              type="button"
              onClick={() => void handleAccept()}
              className="flex items-center gap-3 rounded-full bg-emerald-500 px-10 py-5 text-2xl font-extrabold text-slate-950 shadow-xl hover:bg-emerald-400 active:scale-95"
            >
              <Phone className="h-8 w-8" />
              でる
            </button>
            <button
              type="button"
              onClick={() => void handleHangup("rejected")}
              className="flex items-center gap-3 rounded-full bg-rose-600 px-10 py-5 text-2xl font-extrabold text-white shadow-xl hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-8 w-8" />
              でない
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
              aria-label={muted ? "ミュート解除" : "ミュート"}
            >
              {muted ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              className={`flex h-16 w-16 items-center justify-center rounded-full transition ${
                cameraOff ? "bg-rose-500 text-white" : "bg-slate-800 text-white hover:bg-slate-700"
              }`}
              aria-label={cameraOff ? "カメラON" : "カメラOFF"}
            >
              {cameraOff ? <VideoOff className="h-7 w-7" /> : <Video className="h-7 w-7" />}
            </button>
            <button
              type="button"
              onClick={() => void handleHangup("ended")}
              className="flex items-center gap-2 rounded-full bg-rose-600 px-8 py-4 text-xl font-extrabold text-white shadow-xl hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-7 w-7" />
              通話を切る
            </button>
          </>
        )}
      </div>
    </div>
  );
}
