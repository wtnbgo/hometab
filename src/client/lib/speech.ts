import type { AppLanguage } from "@shared/schemas";

/**
 * テキスト伝言を音声合成（日本語または英語）でゆっくり・はっきり読み上げる。
 */
export function speakText(text: string, lang: AppLanguage = "ja", onEnd?: () => void): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const bcp47 = lang === "en" ? "en-US" : "ja-JP";
    const prefix = lang === "en" ? "en" : "ja";
    utterance.lang = bcp47;
    utterance.rate = 0.92;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const matchedVoice = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    onEnd?.();
    return false;
  }
}

export function speakJapaneseText(text: string, onEnd?: () => void): boolean {
  return speakText(text, "ja", onEnd);
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

let activeAudio: HTMLAudioElement | null = null;

export async function playAudioUrl(url: string, onEnd?: () => void): Promise<boolean> {
  try {
    stopAudio();
    const audio = new Audio(url);
    activeAudio = audio;
    audio.onended = () => {
      activeAudio = null;
      onEnd?.();
    };
    audio.onerror = () => {
      activeAudio = null;
      onEnd?.();
    };
    await audio.play();
    return true;
  } catch {
    onEnd?.();
    return false;
  }
}

export function stopAudio() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
}
