import { GoogleGenAI, type ThinkingConfig } from '@google/genai';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptOptionalField } from '@/lib/crypto/aes-gcm';

export const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash';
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

function isRetryableModelError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  return (
    message.includes('429') ||
    message.includes('503') ||
    message.includes('404') ||
    lower.includes('quota') ||
    lower.includes('overloaded') ||
    lower.includes('not found')
  );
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
