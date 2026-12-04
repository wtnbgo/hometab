import type { AppLanguage } from "@shared/schemas";
import type { Env } from "../env";

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export interface TranscribeResult {
  text: string | null;
  status: "done" | "failed";
}

/**
 * Cloudflare Workers AI (Whisper) で音声を日本語自動文字起こしする。
 * ローカル環境等で AI バインディングが利用不可の場合はフォールバックする。
 */
export async function transcribeAudio(
  env: Env,
  audioBuffer: ArrayBuffer,
  fallbackText?: string | null,
  language: AppLanguage = "ja"
): Promise<TranscribeResult> {
  if (!env.AI) {
    return {
      text: fallbackText?.trim() || null,
      status: fallbackText?.trim() ? "done" : "failed",
    };
  }

  const bytes = new Uint8Array(audioBuffer);
  if (bytes.byteLength === 0) {
    return { text: fallbackText?.trim() || null, status: "failed" };
  }

  // 1) whisper-large-v3-turbo (高精度・多言語対応、base64入力)
  try {
    const result = (await env.AI.run("@cf/openai/whisper-large-v3-turbo" as keyof AiModels, {
      audio: uint8ToBase64(bytes),
      language,
    } as Record<string, unknown>)) as { text?: string };

    const text = result?.text?.trim();
    if (text) {
      return { text, status: "done" };
    }
  } catch {
    // 2) 標準 whisper へのフォールバック（number[] 入力）
    try {
      const result = (await env.AI.run("@cf/openai/whisper" as keyof AiModels, {
        audio: [...bytes],
      } as Record<string, unknown>)) as { text?: string };

      const text = result?.text?.trim();
      if (text) {
        return { text, status: "done" };
      }
    } catch {
      // Workers AI がローカル未接続などの場合
    }
  }

  if (fallbackText?.trim()) {
    return { text: fallbackText.trim(), status: "done" };
  }
  return { text: null, status: "failed" };
}
