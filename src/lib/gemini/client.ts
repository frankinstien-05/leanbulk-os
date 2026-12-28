import { GoogleGenAI, type ThinkingConfig } from '@google/genai';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptOptionalField } from '@/lib/crypto/aes-gcm';

export const PRIMARY_GEMINI_MODEL = 'gemini-flash-lite-latest';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const HOURLY_AI_LIMIT = 30;

export function resolveEnvGeminiApiKey(): string | null {
  const envKey = process.env.GEMINI_API_KEY;
  if (!envKey || envKey.startsWith('your-')) return null;
  return envKey;
}

export function resolveGeminiApiKeyFromEncrypted(
  encryptedByokKey?: string | null,
  userId?: string
): string | null {
  if (encryptedByokKey && userId) {
    const decrypted = decryptOptionalField(encryptedByokKey, userId);
    if (decrypted) return decrypted;
  }
  return resolveEnvGeminiApiKey();
}

export async function resolveGeminiApiKey(
  supabase?: SupabaseClient,
  userId?: string
): Promise<string | null> {
  if (supabase && userId) {
    const { data } = await supabase
      .from('user_preferences')
      .select('encrypted_byok_gemini_key')
      .eq('user_id', userId)
      .maybeSingle();

    if (data?.encrypted_byok_gemini_key) {
      const decrypted = decryptOptionalField(data.encrypted_byok_gemini_key, userId);
      if (decrypted) return decrypted;
    }
  }
  return resolveEnvGeminiApiKey();
}

/**
 * Enforces max 30 AI calls/hour per user to protect Gemini Free Tier quota.
 */
export async function checkAndIncrementAiRateLimit(
  supabase: SupabaseClient,
  userId: string
): Promise<{ allowed: boolean; remaining: number }> {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const windowStart = now.toISOString();

  const { data: existing } = await supabase
    .from('ai_rate_limits')
    .select('id, call_count')
    .eq('user_id', userId)
    .eq('window_start', windowStart)
    .maybeSingle();

  const currentCount = existing?.call_count ?? 0;
  if (currentCount >= HOURLY_AI_LIMIT) {
    return { allowed: false, remaining: 0 };
  }

  if (existing) {
    await supabase
      .from('ai_rate_limits')
      .update({ call_count: currentCount + 1 })
      .eq('id', existing.id);
  } else {
    await supabase.from('ai_rate_limits').insert({
      user_id: userId,
      window_start: windowStart,
      call_count: 1,
    });
  }

  return { allowed: true, remaining: HOURLY_AI_LIMIT - (currentCount + 1) };
}

export function isRetryableModelError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  return (
    message.includes('429') ||
    message.includes('500') ||
    message.includes('502') ||
    message.includes('503') ||
    message.includes('504') ||
    message.includes('404') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('not found') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed')
  );
}

export function isRateLimitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  return (
    message.includes('429') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit')
  );
}

export function formatGeminiErrorMessage(err: unknown): string {
  if (isRateLimitError(err)) {
    return 'AI Coach rate limit reached (429). Please wait a moment and tap Retry.';
  }
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return 'AI Coach model is temporarily busy (503). Tap Retry to resend.';
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('deadline_exceeded')) {
    return 'AI Coach timed out waiting for a response. Tap Retry to resend.';
  }
  if (lower.includes('fetch failed') || lower.includes('econn') || lower.includes('network')) {
    return 'Unable to reach AI Coach service right now. Tap Retry to try again.';
  }
  if (lower.includes('empty response')) {
    return 'AI Coach returned an empty response. Tap Retry to try again.';
  }
  return message || 'AI Coach service error. Tap Retry to try again.';
}

export async function withGeminiTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 25000,
  label = 'AI Coach request'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isThinkingConfigUnsupported(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    message.includes('thinking') ||
    message.includes('thinkingconfig') ||
    message.includes('thinking_budget') ||
    (message.includes('400') && message.includes('invalid'))
  );
}

export function getLowLatencyConfig(model: string): { thinkingConfig?: ThinkingConfig } {
  if (model.includes('lite')) return {};
  return { thinkingConfig: { thinkingBudget: 0 } };
}

export async function generateWithFallback<T>(
  apiKey: string,
  runner: (ai: GoogleGenAI, model: string) => Promise<T>
): Promise<T> {
  const ai = new GoogleGenAI({ apiKey });
  try {
    return await runner(ai, PRIMARY_GEMINI_MODEL);
  } catch (err) {
    if (isRetryableModelError(err)) {
      await new Promise((r) => setTimeout(r, 400));
      return await runner(ai, FALLBACK_GEMINI_MODEL);
    }
    throw err;
  }
}

/**
 * Low-latency streaming helper: prefers gemini-3.5-flash with thinkingBudget: 0
 * and falls back cleanly if thinkingConfig is unsupported or if primary is throttled/unavailable.
 */
export async function streamWithFallback<T>(
  apiKey: string,
  runner: (
    ai: GoogleGenAI,
    model: string,
    extraConfig: { thinkingConfig?: ThinkingConfig }
  ) => Promise<T>
): Promise<T> {
  const ai = new GoogleGenAI({ apiKey });
  try {
    return await runner(ai, PRIMARY_GEMINI_MODEL, getLowLatencyConfig(PRIMARY_GEMINI_MODEL));
  } catch (err) {
    if (isThinkingConfigUnsupported(err)) {
      try {
        return await runner(ai, PRIMARY_GEMINI_MODEL, {});
      } catch (retryErr) {
        if (isRetryableModelError(retryErr)) {
          return await runner(ai, FALLBACK_GEMINI_MODEL, {});
        }
        throw retryErr;
      }
    }
    if (isRetryableModelError(err)) {
      return await runner(ai, FALLBACK_GEMINI_MODEL, {});
    }
    throw err;
  }
}
