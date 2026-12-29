import { NextResponse } from 'next/server';
import { z } from 'zod';
import { computeDailyCheckinScore } from '@/lib/scoring';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const FoodLogSchema = z.object({
  id: z.string().uuid().optional(),
  logged_at: z.string().optional(),
  logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  input_mode: z.enum(['text', 'image', 'voice', 'manual']),
  raw_query: z.string().max(400).optional(),
  storage_image_path: z.string().max(300).nullable().optional(),
  ai_confidence: z.enum(['high', 'medium', 'low', 'manual']).optional(),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: z.string().min(1),
        kcal: z.number().min(0),
        protein_g: z.number().min(0),
        carbs_g: z.number().min(0),
        fat_g: z.number().min(0),
      })
    )
    .min(1),
});

const MealBlockCreateSchema = z.object({
  action: z.literal('add_meal_block'),
  id: z.string().uuid().optional(),
  block_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  title: z.string().min(1).max(120),
  description: z.string().max(300),
  estimated_kcal: z.number().int().min(0).max(5000),
  estimated_protein_g: z.number().min(0).max(400),
  sort_order: z.number().int().min(0).max(200).optional(),
});

async function recalculateNutritionHabits(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedUser>>>['supabase'],
  userId: string,
  logDate: string
) {
  const [{ data: completions }, { data: blocks }, { data: extraLogs }, { data: bio }, { data: habits }] =
    await Promise.all([
      supabase
        .from('meal_block_completions')
        .select('block_id')
        .eq('user_id', userId)
        .eq('log_date', logDate)
        .eq('completed', true),
      supabase
        .from('meal_schedule_blocks')
        .select('id, estimated_kcal, estimated_protein_g')
        .eq('user_id', userId),
      supabase
        .from('extra_food_logs')
        .select('total_kcal, total_protein_g')
        .eq('user_id', userId)
        .eq('log_date', logDate),
      supabase
        .from('athlete_biometrics_log')
        .select('daily_calorie_target, daily_protein_target_g')
        .eq('user_id', userId)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('habits').select('id, xp_value, habit_type, is_active').eq('user_id', userId),
    ]);

  const completedBlockIds = new Set((completions ?? []).map((c) => c.block_id));
  const plannedKcal = (blocks ?? [])
    .filter((b) => completedBlockIds.has(b.id))
    .reduce((s, b) => s + (b.estimated_kcal ?? 0), 0);
  const plannedPro = (blocks ?? [])
    .filter((b) => completedBlockIds.has(b.id))
    .reduce((s, b) => s + Number(b.estimated_protein_g ?? 0), 0);

  const extraKcal = (extraLogs ?? []).reduce((s, l) => s + (l.total_kcal ?? 0), 0);
  const extraPro = (extraLogs ?? []).reduce((s, l) => s + Number(l.total_protein_g ?? 0), 0);

  const totalKcal = plannedKcal + extraKcal;
  const totalPro = plannedPro + extraPro;
  const calTarget = bio?.daily_calorie_target ?? 2850;
  const proTarget = bio?.daily_protein_target_g ?? 125;

  const surplusHabit = (habits ?? []).find((h) => h.habit_type === 'calorie_auto' && h.is_active);
  const proteinHabit = (habits ?? []).find((h) => h.habit_type === 'protein_auto' && h.is_active);

  if (surplusHabit && totalKcal >= calTarget * 0.95) {
    await supabase.from('habit_completions').upsert(
      {
        user_id: userId,
        checkin_date: logDate,
        habit_id: surplusHabit.id,
        status: 'done',
        xp_awarded: surplusHabit.xp_value,
      },
      { onConflict: 'user_id,checkin_date,habit_id' }
    );
  }
  if (proteinHabit && totalPro >= proTarget * 0.95) {
    await supabase.from('habit_completions').upsert(
      {
        user_id: userId,
        checkin_date: logDate,
        habit_id: proteinHabit.id,
        status: 'done',
        xp_awarded: proteinHabit.xp_value,
      },
      { onConflict: 'user_id,checkin_date,habit_id' }
    );
  }

  const { data: doneHabits } = await supabase
    .from('habit_completions')
    .select('habit_id')
    .eq('user_id', userId)
    .eq('checkin_date', logDate)
    .eq('status', 'done');

  const score = computeDailyCheckinScore(
    habits ?? [],
    new Set((doneHabits ?? []).map((h) => h.habit_id))
  );

  await supabase.from('daily_checkins').upsert(
    {
      user_id: userId,
      checkin_date: logDate,
      total_xp: score.totalXp,
      completion_pct: score.completionPct,
      day_rank: score.dayRank,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,checkin_date' }
  );

  return { totalKcal, totalPro, score };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    if (body && body.action === 'add_meal_block') {
      const parsedBlock = MealBlockCreateSchema.safeParse(body);
      if (!parsedBlock.success) {
        return NextResponse.json(
          { ok: false, error: parsedBlock.error.issues[0]?.message ?? 'Invalid meal block payload' },
          { status: 400 }
        );
      }
      const auth = await getAuthenticatedUser();
      if (!auth) {
        return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
      }
      const { user, supabase } = auth;
      const b = parsedBlock.data;
      const normalizedTime = b.block_time.length === 5 ? `${b.block_time}:00` : b.block_time;
      const payload = {
        ...(b.id ? { id: b.id } : {}),
        user_id: user.id,
        block_time: normalizedTime,
        title: b.title.trim(),
        description: b.description.trim(),
        estimated_kcal: b.estimated_kcal,
        estimated_protein_g: b.estimated_protein_g,
        sort_order: b.sort_order ?? 1,
        is_active: true,
      };
      const query = b.id
        ? supabase.from('meal_schedule_blocks').upsert(payload, { onConflict: 'id' })
        : supabase.from('meal_schedule_blocks').insert(payload);
      const { data: savedBlock, error: blockErr } = await query.select('*').single();
      if (blockErr) throw blockErr;
      return NextResponse.json({ ok: true, data: savedBlock });
    }

    const parsed = FoodLogSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid food log payload' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const { id, logged_at, logDate, input_mode, raw_query, storage_image_path, ai_confidence, items } =
      parsed.data;

    const total_kcal = Math.round(items.reduce((s, i) => s + i.kcal, 0));
    const total_protein_g = Math.round(items.reduce((s, i) => s + i.protein_g, 0) * 10) / 10;
    const total_carbs_g = Math.round(items.reduce((s, i) => s + i.carbs_g, 0) * 10) / 10;
    const total_fat_g = Math.round(items.reduce((s, i) => s + i.fat_g, 0) * 10) / 10;

    const insertRow = {
      ...(id ? { id } : {}),
      ...(logged_at ? { logged_at } : {}),
      user_id: user.id,
      log_date: logDate,
      input_mode,
      raw_query: raw_query ?? null,
      storage_image_path: storage_image_path ?? null,
      items_json: items,
      total_kcal,
      total_protein_g,
      total_carbs_g,
      total_fat_g,
      ai_confidence: ai_confidence ?? 'manual',
    };

    const query = id
      ? supabase.from('extra_food_logs').upsert(insertRow, { onConflict: 'id' })
      : supabase.from('extra_food_logs').insert(insertRow);

    const { data, error } = await query.select('*').single();

    if (error) throw error;
    const summary = await recalculateNutritionHabits(supabase, user.id, logDate);
    return NextResponse.json({ ok: true, data: { log: data, ...summary } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Food log failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const schema = z.object({
      action: z.literal('toggle_meal_block'),
      blockId: z.string().uuid(),
      completed: z.boolean(),
      logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid meal toggle' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    await supabase.from('meal_block_completions').upsert(
      {
        user_id: user.id,
        log_date: parsed.data.logDate,
        block_id: parsed.data.blockId,
        completed: parsed.data.completed,
      },
      { onConflict: 'user_id,log_date,block_id' }
    );
    const summary = await recalculateNutritionHabits(supabase, user.id, parsed.data.logDate);
    return NextResponse.json({ ok: true, data: summary });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Meal toggle failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json();
    const parsed = z.object({ logId: z.string().uuid() }).safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid logId' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    await auth.supabase
      .from('extra_food_logs')
      .delete()
      .eq('id', parsed.data.logId)
      .eq('user_id', auth.user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Delete food log failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
