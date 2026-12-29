import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAndIncrementAiRateLimit,
  resolveEnvGeminiApiKey,
  resolveGeminiApiKey,
} from '@/lib/gemini/client';
import {
  estimateFoodFromText,
  FoodAnalysisError,
  getCachedFoodTextEstimate,
} from '@/lib/gemini/food-vision';
import { getAuthenticatedUser, isSupabaseConfigured } from '@/lib/supabase/server';

const TextEstimateSchema = z.object({
  query: z
    .string()
    .trim()
    .min(2, 'Enter at least 2 characters to estimate macros.')
    .max(500, 'Food entry must be 500 characters or fewer.'),
  mode: z.enum(['log', 'fridge_plan']).optional().default('log'),
  remainingKcal: z.number().min(0).max(6000).optional(),
  remainingProteinG: z.number().min(0).max(400).optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser().catch(() => null);
    if (!auth && isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const body = await req.json();
    const parsed = TextEstimateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid food query' },
        { status: 400 }
      );
    }

    // Return deterministic cache hit before rate-limit increment or Gemini API call
    if (parsed.data.mode === 'log') {
      const cached = getCachedFoodTextEstimate(parsed.data.query);
      if (cached) {
        return NextResponse.json({ ok: true, data: cached, cached: true });
      }
    }

    let apiKey: string | null;

    if (auth) {
      const [rate, resolvedKey] = await Promise.all([
        checkAndIncrementAiRateLimit(auth.supabase, auth.user.id),
        resolveGeminiApiKey(auth.supabase, auth.user.id),
      ]);
      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI quota reached (30/hr). Try again shortly.' },
          { status: 429 }
        );
      }
      apiKey = resolvedKey;
    } else {
      apiKey = resolveEnvGeminiApiKey();
    }

    const result = await estimateFoodFromText(parsed.data.query, apiKey, {
      mode: parsed.data.mode,
      remainingKcal: parsed.data.remainingKcal,
      remainingProteinG: parsed.data.remainingProteinG,
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (err) {
    if (err instanceof FoodAnalysisError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Food text estimation failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
