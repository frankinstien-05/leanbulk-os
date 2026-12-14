import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptOptionalField } from '@/lib/crypto/aes-gcm';
import { computeDailyCheckinScore } from '@/lib/scoring';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const ToggleSchema = z.object({
  checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  habitId: z.string().uuid().optional(),
  done: z.boolean().optional(),
  hydrationMl: z.number().int().min(0).max(10000).optional(),
  energyRating: z.number().int().min(1).max(5).optional(),
  dailyNote: z.string().max(1000).optional(),
  clientMutationId: z.string().uuid().optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ToggleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid payload' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { user, supabase } = auth;
    const { checkinDate, habitId, done, hydrationMl, energyRating, dailyNote, clientMutationId } =
      parsed.data;

    if (habitId && typeof done === 'boolean') {
      const { data: habit } = await supabase
        .from('habits')
        .select('id, xp_value')
        .eq('id', habitId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!habit) {
        return NextResponse.json({ ok: false, error: 'Habit not found' }, { status: 404 });
      }

      await supabase.from('habit_completions').upsert(
        {
          user_id: user.id,
          checkin_date: checkinDate,
          habit_id: habitId,
          status: done ? 'done' : 'pending',
          xp_awarded: done ? habit.xp_value : 0,
          client_mutation_id: clientMutationId ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,checkin_date,habit_id' }
      );
    }

    const [{ data: habits }, { data: completions }] = await Promise.all([
      supabase.from('habits').select('id, xp_value, is_active').eq('user_id', user.id),
      supabase
        .from('habit_completions')
        .select('habit_id')
        .eq('user_id', user.id)
        .eq('checkin_date', checkinDate)
        .eq('status', 'done'),
    ]);

    const completedSet = new Set((completions ?? []).map((c) => c.habit_id));
    const score = computeDailyCheckinScore(habits ?? [], completedSet);

    const checkinPatch: Record<string, unknown> = {
      user_id: user.id,
      checkin_date: checkinDate,
      total_xp: score.totalXp,
      completion_pct: score.completionPct,
      day_rank: score.dayRank,
      updated_at: new Date().toISOString(),
    };

    if (typeof hydrationMl === 'number') checkinPatch.hydration_ml = hydrationMl;
    if (typeof energyRating === 'number') checkinPatch.energy_rating = energyRating;
    if (typeof dailyNote === 'string') {
      checkinPatch.encrypted_daily_note = encryptOptionalField(dailyNote, user.id);
    }

    await supabase
      .from('daily_checkins')
      .upsert(checkinPatch, { onConflict: 'user_id,checkin_date' });

    return NextResponse.json({
      ok: true,
      data: {
        ...score,
        sRankUnlocked: score.dayRank === 'S-Rank',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Check-in update failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
