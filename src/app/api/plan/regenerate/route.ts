import { NextResponse } from 'next/server';
import { z } from 'zod';
import { regenerateAthletePlan } from '@/lib/plan-regeneration';
import { getAuthenticatedUser } from '@/lib/supabase/server';
import type { AthleteBiometrics, BudgetItem, BudgetSettings, WeightUnit, WorkoutDay, WorkoutExercise } from '@/lib/types';

const RegenerateSchema = z.object({
  triggerSource: z.enum([
    'biometrics',
    'goal',
    'budget',
    'food_ingredients',
    'equipment',
    'reference_split',
  ]),
  biometricsOverride: z.record(z.unknown()).optional(),
  budgetSettingsOverride: z.record(z.unknown()).optional(),
  availableEquipmentOverride: z.array(z.string()).optional(),
  referenceSplitOverride: z.string().optional(),
  forceApply: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null);
    const parsed = RegenerateSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid regeneration request' }, { status: 400 });
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;

    const [
      { data: prefs },
      { data: latestBio },
      { data: budgetSettings },
      { data: budgetItems },
      { data: workoutDays },
      { data: workoutExercises },
    ] = await Promise.all([
      supabase.from('user_preferences').select('*').eq('user_id', user.id).maybeSingle(),
      supabase
        .from('athlete_biometrics_log')
        .select('*')
        .eq('user_id', user.id)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('budget_settings').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('budget_items').select('*').eq('user_id', user.id).eq('is_active', true),
      supabase.from('workout_days').select('*').eq('user_id', user.id).order('day_of_week'),
      supabase.from('workout_exercises').select('*').eq('user_id', user.id).eq('is_active', true),
    ]);

    if (!latestBio) {
      return NextResponse.json({ ok: true, skipped: true, reason: 'No biometrics profile yet.' });
    }

    const effectiveBio = {
      ...(latestBio as AthleteBiometrics),
      ...(parsed.data.biometricsOverride ?? {}),
    } as AthleteBiometrics;

    const effectiveBudgetSettings = {
      user_id: user.id,
      target_monthly_budget: 4500,
      hard_max_budget: 5000,
      gym_monthly_fee: 1350,
      gym_fee_cap: 1500,
      ...(budgetSettings ?? {}),
      ...(parsed.data.budgetSettingsOverride ?? {}),
    } as BudgetSettings;

    const autonomyMode: 'autopilot' | 'confirm_first' =
      prefs?.ai_autonomy_mode === 'autopilot' || parsed.data.forceApply
        ? 'autopilot'
        : 'confirm_first';

    const plan = regenerateAthletePlan({
      userId: user.id,
      biometrics: effectiveBio,
      previousCalories: Number(latestBio.daily_calorie_target || 0) || null,
      previousProteinG: Number(latestBio.daily_protein_target_g || 0) || null,
      budgetSettings: effectiveBudgetSettings,
      budgetItems: (budgetItems ?? []) as BudgetItem[],
      availableEquipment:
        parsed.data.availableEquipmentOverride ??
        (Array.isArray(prefs?.available_equipment) ? prefs.available_equipment : undefined),
      referenceSplit:
        parsed.data.referenceSplitOverride ??
        (typeof prefs?.reference_workout_split === 'string' ? prefs.reference_workout_split : ''),
      weightUnit: (prefs?.weight_unit as WeightUnit | undefined) ?? 'kg',
      defaultIncrementKg: Number(prefs?.default_weight_increment_kg ?? 2.5) || 2.5,
      existingWorkoutDays: (workoutDays ?? []) as WorkoutDay[],
      existingWorkoutExercises: (workoutExercises ?? []) as WorkoutExercise[],
      triggerSource: parsed.data.triggerSource,
    });

    if (autonomyMode === 'confirm_first') {
      return NextResponse.json({
        ok: true,
        applied: false,
        autonomyMode: 'confirm_first',
        plan,
      });
    }

    // Autopilot ON: apply deterministically to live DB + record full audit log for 1-click Undo
    const beforeSnapshot = {
      biometrics: latestBio,
      budgetItems: budgetItems ?? [],
      workoutDays: workoutDays ?? [],
      workoutExercises: workoutExercises ?? [],
    };

    const { data: updatedBio } = await supabase
      .from('athlete_biometrics_log')
      .update({
        daily_calorie_target: plan.nextCalories,
        daily_protein_target_g: plan.nextProteinG,
        weekly_rate_kg: plan.nextWeeklyRateKg,
      })
      .eq('id', latestBio.id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (plan.budgetReport.substitutions.length > 0) {
      await Promise.all(
        plan.budgetReport.updatedItems.map((item) =>
          supabase
            .from('budget_items')
            .update({ qty_per_month: item.qty_per_month })
            .eq('id', item.id)
            .eq('user_id', user.id)
        )
      );
    }

    // Update workout days & exercises when trigger relates to training/metrics/goal
    let afterDays = workoutDays ?? [];
    let afterExercises = workoutExercises ?? [];
    if (
      parsed.data.triggerSource === 'equipment' ||
      parsed.data.triggerSource === 'reference_split' ||
      parsed.data.triggerSource === 'biometrics' ||
      parsed.data.triggerSource === 'goal'
    ) {
      const { data: upDays } = await supabase
        .from('workout_days')
        .upsert(
          plan.workoutDays.map((d) => ({
            user_id: user.id,
            day_of_week: d.day_of_week,
            session_name: d.session_name,
            session_type: d.session_type,
            notes: d.notes ?? '',
            warmup_blocks: d.warmup_blocks ?? [],
            cooldown_blocks: d.cooldown_blocks ?? [],
          })),
          { onConflict: 'user_id,day_of_week' }
        )
        .select('*');

      const dayIdByDow = new Map<number, string>();
      for (const d of upDays ?? []) {
        dayIdByDow.set(Number(d.day_of_week), String(d.id));
      }

      await supabase
        .from('workout_exercises')
        .update({ is_active: false })
        .eq('user_id', user.id)
        .eq('is_active', true);

      const inserts = plan.workoutExercises
        .flatMap((ex) => {
          const matchDay = plan.workoutDays.find((d) => d.id === ex.workout_day_id);
          const realDayId = matchDay ? dayIdByDow.get(matchDay.day_of_week) : undefined;
          if (!realDayId) return [];
          return [
            {
              user_id: user.id,
              workout_day_id: realDayId,
              name: ex.name,
              quality: ex.quality ?? 'hypertrophy',
              target_sets: ex.target_sets,
              rep_min: ex.rep_min,
              rep_max: ex.rep_max,
              rep_unit: ex.rep_unit,
              custom_increment_kg: ex.custom_increment_kg,
              current_working_weight_kg: ex.current_working_weight_kg,
              rest_seconds: ex.rest_seconds,
              form_cue: ex.form_cue,
              sort_order: ex.sort_order,
              is_active: true,
            },
          ];
        });

      const { data: insEx } =
        inserts.length > 0
          ? await supabase.from('workout_exercises').insert(inserts).select('*')
          : { data: [] };

      afterDays = upDays ?? [];
      afterExercises = insEx ?? [];
    }

    const { data: updatedBudgetItems } = await supabase
      .from('budget_items')
      .select('*')
      .eq('user_id', user.id)
      .eq('is_active', true);

    const { data: audit } = await supabase
      .from('ai_action_audit_log')
      .insert({
        user_id: user.id,
        tool_name: 'auto_regenerate_plan',
        execution_mode: 'autopilot',
        summary: plan.summary,
        payload_args: { triggerSource: parsed.data.triggerSource },
        before_snapshot: beforeSnapshot,
        after_snapshot: {
          biometrics: updatedBio,
          budgetItems: updatedBudgetItems ?? [],
          workoutDays: afterDays,
          workoutExercises: afterExercises,
        },
      })
      .select('*')
      .single();

    return NextResponse.json({
      ok: true,
      applied: true,
      autonomyMode: 'autopilot',
      plan: {
        ...plan,
        workoutDays: afterDays.map((d) => {
          const matched = plan.workoutDays.find((p) => p.day_of_week === d.day_of_week);
          return { ...d, warmup_blocks: matched?.warmup_blocks ?? d.warmup_blocks, cooldown_blocks: matched?.cooldown_blocks ?? d.cooldown_blocks };
        }),
        workoutExercises: afterExercises,
      },
      audit,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Auto-regeneration failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
