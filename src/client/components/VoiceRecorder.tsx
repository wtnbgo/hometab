import { useEffect, useRef, useState } from "react";
import { Mic, Square, Send, Trash2, Loader2 } from "lucide-react";
import { useI18n } from "../lib/i18n";

interface VoiceRecorderProps {
  onSend: (audioBlob: Blob, durationSec: number, fallbackTranscript: string) => Promise<void>;
  disabled?: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
}

export function VoiceRecorder({ onSend, disabled }: VoiceRecorderProps) {
  const { locale, tx } = useI18n();
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fallbackTranscript, setFallbackTranscript] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [previewUrl]);

  const startRecording = async () => {
    setError(null);
    setRecordedBlob(null);
    setFallbackTranscript("");
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setRecordedBlob(blob);
        setPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setSeconds(0);

      timerRef.current = window.setInterval(() => {
        setSeconds((s) => s + 1);
      }, 1000);

      // ブラウザ音声認識が使える場合はローカル開発時の文字起こしフォールバック用に補助取得
      const SpeechRec =
        (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.lang = locale;
          rec.continuous = true;
          rec.interimResults = false;
          rec.onresult = (ev) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i++) {
              parts.push(ev.results[i][0].transcript);
            }
            setFallbackTranscript(parts.join(" "));
          };
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // ignore
        }
      }
    } catch {
      setError(
        tx(
          "マイクの使用が許可されませんでした。ブラウザのマイク設定を確認してください。",
          "Microphone permission denied. Please check your browser microphone settings."
        )
      );
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleReset = () => {
    setRecordedBlob(null);
    setFallbackTranscript("");
    setSeconds(0);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
  };

  const handleSend = async () => {
    if (!recordedBlob) return;
    setSending(true);
    setError(null);
    try {
      await onSend(recordedBlob, seconds, fallbackTranscript);
      handleReset();
    } catch (e) {
      setError(e instanceof Error ? e.message : tx("送信に失敗しました", "Failed to send"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-2xl border border-teal-200 bg-gradient-to-b from-teal-50/80 to-white p-5">
      <div className="flex flex-col items-center text-center">
        {!recording && !recordedBlob && (
          <>
            <button
              type="button"
              disabled={disabled}
              onClick={startRecording}
              className="flex h-24 w-24 items-center justify-center rounded-full bg-teal-600 text-white shadow-lg shadow-teal-600/30 transition hover:bg-teal-700 active:scale-95 disabled:opacity-50"
              aria-label={tx("音声録音を開始", "Start voice recording")}
            >
              <Mic className="h-11 w-11" />
            </button>
            <p className="mt-3 text-base font-bold text-slate-800">
              {tx("タップして音声伝言を録音", "Tap to record a voice message")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tx(
                "録音した音声は自動でテキスト化され、実家タブレットへ届きます",
                "Your voice message will be automatically transcribed and sent to the home tablet"
              )}
            </p>
          </>
        )}

        {recording && (
          <>
            <button
              type="button"
              onClick={stopRecording}
              className="animate-soft-pulse flex h-24 w-24 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/40 transition hover:bg-rose-700 active:scale-95"
              aria-label={tx("録音を停止", "Stop recording")}
            >
              <Square className="h-9 w-9 fill-current" />
            </button>
            <p className="mt-3 text-lg font-bold text-rose-600">
              {tx(`録音中... ${seconds}秒`, `Recording... ${seconds}s`)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tx("話し終わったら赤いボタンをタップ", "Tap the red button when finished")}
            </p>
          </>
        )}

        {recordedBlob && previewUrl && !recording && (
          <div className="w-full space-y-3">
            <p className="text-sm font-semibold text-teal-800">
              {tx(`録音完了（${seconds}秒）`, `Recorded (${seconds}s)`)}
            </p>
            <audio controls src={previewUrl} className="w-full" />
            <div>
              <label className="mb-1 block text-left text-xs font-medium text-slate-600">
                {tx(
                  "メモ / 補足テキスト（任意・空欄でもサーバ側で自動文字起こしされます）",
                  "Note / Optional text (leave blank for automatic server transcription)"
                )}
              </label>
              <input
                type="text"
                value={fallbackTranscript}
                onChange={(e) => setFallbackTranscript(e.target.value)}
                placeholder={tx(
                  "自動文字起こしの補足や訂正があれば入力",
                  "Optional note or correction to transcription"
                )}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleReset}
                disabled={sending}
                className="flex items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Trash2 className="h-4 w-4" />
                {tx("やり直す", "Retake")}
              </button>
              <button
                type="button"
                onClick={handleSend}
                disabled={sending}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3 text-base font-bold text-white shadow hover:bg-teal-700 disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
                {sending
                  ? tx("文字起こし＆送信中...", "Transcribing & sending...")
                  : tx("実家へ送る", "Send to Tablet")}
              </button>
            </div>
          </div>
        )}

        {error && <p className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
      </div>
    </div>
  );
}
