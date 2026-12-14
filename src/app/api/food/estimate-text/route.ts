import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAndIncrementAiRateLimit,
  resolveGeminiApiKey,
} from '@/lib/gemini/client';
import { estimateFoodFromText } from '@/lib/gemini/food-vision';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const TextEstimateSchema = z.object({
  query: z.string().min(2).max(500),
  mode: z.enum(['log', 'fridge_plan']).optional().default('log'),
  remainingKcal: z.number().min(0).max(6000).optional(),
  remainingProteinG: z.number().min(0).max(400).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = TextEstimateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid food query' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser().catch(() => null);
    if (auth) {
      const rate = await checkAndIncrementAiRateLimit(auth.supabase, auth.user.id);
      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI quota reached (30/hr). Try again shortly.' },
          { status: 429 }
        );
      }
    }

    const apiKey = await resolveGeminiApiKey(auth?.supabase, auth?.user.id);
    const result = await estimateFoodFromText(parsed.data.query, apiKey, {
      mode: parsed.data.mode,
      remainingKcal: parsed.data.remainingKcal,
      remainingProteinG: parsed.data.remainingProteinG,
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Food text estimation failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
