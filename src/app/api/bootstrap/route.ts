import { NextResponse } from 'next/server';
import { decryptOptionalField } from '@/lib/crypto/aes-gcm';
import { normalizeVoicePreset } from '@/lib/gemini/voice-presets';
import { getAuthenticatedUser } from '@/lib/supabase/server';
import { seedUserABaseline } from '@/lib/seed/user-a-baseline';
import { getTodayIsoDate } from '@/lib/seed/default-snapshot';
import { buildSessionPrepAndCooldown, inferExerciseQuality, orderExercisesByQuality } from '@/lib/training-engine';
import { DEFAULT_PREFERENCES } from '@/lib/units';

export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { user, supabase } = auth;
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    const today = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : getTodayIsoDate();

    let { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !profile.onboarding_completed) {
      await seedUserABaseline(supabase, user.id);
      const refreshed = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      profile = refreshed.data;
    }

    const thirtyDaysAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86400000)
      .toISOString()
      .slice(0, 10);
    const sevenDaysAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86400000)
      .toISOString()
      .slice(0, 10);

    const [
      { data: preferences },
      { data: biometrics },
      { data: habits },
      { data: todayCheckin },
      { data: todayHabitCompletions },
      { data: thirtyDayCompletions },
      { data: recentCheckins },
      { data: workoutDays },
      { data: workoutExercises },
      { data: recentSetsRaw },
      { data: todayWorkoutSessions },
      { data: weeklyMilestones },
      { data: mealBlocks },
      { data: mealCompletions },
      { data: extraFoodLogs },
      { data: recentExtraFoodLogs },
      { data: progressSnapshotsRaw },
      partnerPulseRes,
      { data: budgetSettings },
      { data: budgetItems },
      { data: gearItems },
      { data: notificationSchedules },
      { data: aiMessages },
      { data: aiAuditLog },
    ] = await Promise.all([
      supabase
        .from('user_preferences')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('athlete_biometrics_log')
        .select('*')
        .eq('user_id', user.id)
        .order('recorded_at', { ascending: false })
        .limit(30),
      supabase
        .from('habits')
        .select('id, user_id, slug, title, xp_value, habit_type, target_numeric, sort_order, is_active')
        .eq('user_id', user.id)
        .order('sort_order'),
      supabase
        .from('daily_checkins')
        .select('id, user_id, checkin_date, planned_session, hydration_ml, energy_rating, encrypted_daily_note, total_xp, completion_pct, day_rank')
        .eq('user_id', user.id)
        .eq('checkin_date', today)
        .maybeSingle(),
      supabase
        .from('habit_completions')
        .select('habit_id')
        .eq('user_id', user.id)
        .eq('checkin_date', today)
        .eq('status', 'done'),
      supabase
        .from('habit_completions')
        .select('habit_id')
        .eq('user_id', user.id)
        .gte('checkin_date', thirtyDaysAgo)
        .lt('checkin_date', today)
        .eq('status', 'done'),
      supabase
        .from('daily_checkins')
        .select('checkin_date, total_xp, completion_pct, day_rank, energy_rating')
        .eq('user_id', user.id)
        .lt('checkin_date', today)
        .order('checkin_date', { ascending: false })
        .limit(29),
      supabase
        .from('workout_days')
        .select('*')
        .eq('user_id', user.id)
        .order('day_of_week'),
      supabase
        .from('workout_exercises')
        .select('*')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('workout_sets')
        .select('id, exercise_id, set_number, weight_kg, reps_completed, rpe, is_pr, created_at, workout_sessions(session_date), workout_exercises(name)')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('workout_sessions')
        .select('id, session_date, notes, overload_achieved, completed_at')
        .eq('user_id', user.id)
        .eq('session_date', today)
        .order('completed_at', { ascending: false })
        .limit(1),
      supabase
        .from('weekly_milestones')
        .select('id, user_id, week_number, weigh_in_date, morning_weight_kg, target_weight_kg, weekly_change_kg, status, hit_overload, budget_adhered, top_pr_note')
        .eq('user_id', user.id)
        .order('week_number'),
      supabase
        .from('meal_schedule_blocks')
        .select('id, user_id, block_time, title, description, estimated_kcal, estimated_protein_g, source_tag, sort_order, is_active')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('meal_block_completions')
        .select('block_id')
        .eq('user_id', user.id)
        .eq('log_date', today)
        .eq('completed', true),
      supabase
        .from('extra_food_logs')
        .select('id, user_id, log_date, logged_at, input_mode, raw_query, storage_image_path, items_json, total_kcal, total_protein_g, total_carbs_g, total_fat_g, ai_confidence')
        .eq('user_id', user.id)
        .eq('log_date', today)
        .order('logged_at', { ascending: false }),
      supabase
        .from('extra_food_logs')
        .select('id, user_id, log_date, logged_at, input_mode, raw_query, storage_image_path, items_json, total_kcal, total_protein_g, total_carbs_g, total_fat_g, ai_confidence')
        .eq('user_id', user.id)
        .gte('log_date', sevenDaysAgo)
        .lte('log_date', today)
        .order('logged_at', { ascending: false }),
      supabase
        .from('progress_snapshots')
        .select('id, user_id, snapshot_date, storage_path, note, weight_kg, created_at')
        .eq('user_id', user.id)
        .order('snapshot_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(24),
      supabase.rpc('get_partner_pulse').then(
        (res) => res,
        () => ({ data: null, error: true })
      ),
      supabase
        .from('budget_settings')
        .select('user_id, target_monthly_budget, hard_max_budget, gym_monthly_fee, gym_fee_cap')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('budget_items')
        .select('id, user_id, name, unit, qty_per_month, unit_price, notes, is_active, sort_order')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('gear_checklist_items')
        .select('id, user_id, priority, name, rationale, est_low, est_high, already_have, sort_order')
        .eq('user_id', user.id)
        .order('sort_order'),
      supabase
        .from('notification_schedules')
        .select('id, user_id, category, label, trigger_time, days_mask, enabled')
        .eq('user_id', user.id)
        .order('trigger_time'),
      supabase
        .from('ai_messages')
        .select('id, role, content, proposed_actions, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('ai_action_audit_log')
        .select('id, user_id, tool_name, execution_mode, summary, payload_args, reverted_at, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    const habit30DayCounts: Record<string, number> = {};
    for (const row of thirtyDayCompletions ?? []) {
      habit30DayCounts[row.habit_id] = (habit30DayCounts[row.habit_id] ?? 0) + 1;
    }

    const cumulativePriorXp = (recentCheckins ?? []).reduce(
      (sum, row) => sum + (row.total_xp ?? 0),
      0
    );

    const decryptedBios = (biometrics ?? []).map((b) => ({
      ...b,
      notes: decryptOptionalField(b.encrypted_notes, user.id),
    }));

    const safePreferences = preferences
      ? {
          ...DEFAULT_PREFERENCES,
          ...preferences,
          ai_voice_preset: normalizeVoicePreset(
            preferences.ai_voice_preset ?? DEFAULT_PREFERENCES.ai_voice_preset
          ),
          ai_voice_rate:
            typeof preferences.ai_voice_rate === 'number'
              ? preferences.ai_voice_rate
              : Number(preferences.ai_voice_rate ?? DEFAULT_PREFERENCES.ai_voice_rate) ||
                DEFAULT_PREFERENCES.ai_voice_rate,
          ai_hd_voice_enabled:
            typeof preferences.ai_hd_voice_enabled === 'boolean'
              ? preferences.ai_hd_voice_enabled
              : DEFAULT_PREFERENCES.ai_hd_voice_enabled,
          coach_memory:
            typeof preferences.coach_memory === 'string'
              ? preferences.coach_memory
              : DEFAULT_PREFERENCES.coach_memory,
          smart_adaptive_reminders:
            typeof preferences.smart_adaptive_reminders === 'boolean'
              ? preferences.smart_adaptive_reminders
              : DEFAULT_PREFERENCES.smart_adaptive_reminders,
          partner_nudge_enabled:
            typeof preferences.partner_nudge_enabled === 'boolean'
              ? preferences.partner_nudge_enabled
              : DEFAULT_PREFERENCES.partner_nudge_enabled,
          user_id: user.id,
          encrypted_byok_gemini_key: undefined,
          has_byok_gemini_key: Boolean(preferences.encrypted_byok_gemini_key),
        }
      : {
          ...DEFAULT_PREFERENCES,
          user_id: user.id,
          has_byok_gemini_key: false,
        };

    const exerciseNameById = new Map((workoutExercises ?? []).map((ex) => [ex.id, ex.name]));
    const recentWorkoutSets = (recentSetsRaw ?? []).map((row) => {
      const sessionRel = Array.isArray(row.workout_sessions)
        ? row.workout_sessions[0]
        : (row.workout_sessions as { session_date?: string } | null);
      const exRel = Array.isArray(row.workout_exercises)
        ? row.workout_exercises[0]
        : (row.workout_exercises as { name?: string } | null);
      const sessionDate =
        sessionRel?.session_date ?? String(row.created_at ?? today).slice(0, 10);
      return {
        id: row.id,
        exercise_id: row.exercise_id,
        exercise_name: exRel?.name ?? exerciseNameById.get(row.exercise_id),
        session_date: sessionDate,
        set_number: Number(row.set_number),
        weight_kg: Number(row.weight_kg),
        reps_completed: Number(row.reps_completed),
        rpe: row.rpe !== null && row.rpe !== undefined ? Number(row.rpe) : null,
        is_pr: Boolean(row.is_pr),
      };
    });

    const progressSnapshots = await Promise.all(
      (progressSnapshotsRaw ?? []).map(async (snap) => {
        const { data: signed } = await supabase.storage
          .from('meal-photos')
          .createSignedUrl(snap.storage_path, 3600);
        return {
          ...snap,
          note: snap.note ?? '',
          weight_kg:
            snap.weight_kg !== null && snap.weight_kg !== undefined
              ? Number(snap.weight_kg)
              : null,
          signed_url: signed?.signedUrl ?? null,
        };
      })
    );

    const normalizedExercises = orderExercisesByQuality(
      (workoutExercises ?? []).map((ex) => ({
        ...ex,
        quality: ex.quality ?? inferExerciseQuality(ex.name),
      }))
    );

    const weightUnitForPrep = safePreferences.weight_unit ?? 'kg';
    const normalizedWorkoutDays = (workoutDays ?? []).map((day) => {
      const existingWarmup = Array.isArray(day.warmup_blocks) && day.warmup_blocks.length > 0 ? day.warmup_blocks : null;
      const existingCooldown = Array.isArray(day.cooldown_blocks) && day.cooldown_blocks.length > 0 ? day.cooldown_blocks : null;
      const dayEx = normalizedExercises.filter((ex) => ex.workout_day_id === day.id);
      const prep = buildSessionPrepAndCooldown(day, dayEx, weightUnitForPrep);
      return {
        ...day,
        warmup_blocks: existingWarmup ?? prep.warmup,
        cooldown_blocks: existingCooldown ?? prep.cooldown,
      };
    });

    const partnerPulse = !partnerPulseRes.error && partnerPulseRes.data ? partnerPulseRes.data : null;

    return NextResponse.json({
      ok: true,
      data: {
        userId: user.id,
        displayName: profile?.display_name ?? user.email ?? 'Athlete',
        authenticated: true,
        tourCompleted: Boolean(profile?.tour_completed),
        todayDate: today,
        cumulativePriorXp,
        streakDays: (recentCheckins ?? []).filter((r) => (r.completion_pct ?? 0) >= 50).length,
        preferences: safePreferences,
        biometrics: decryptedBios,
        habits: habits ?? [],
        completedHabitIds: (todayHabitCompletions ?? []).map((h) => h.habit_id),
        todayCheckin: todayCheckin
          ? {
              ...todayCheckin,
              daily_note: decryptOptionalField(todayCheckin.encrypted_daily_note, user.id),
            }
          : {
              id: `chk-${today}`,
              user_id: user.id,
              checkin_date: today,
              planned_session: null,
              hydration_ml: 0,
              energy_rating: null,
              daily_note: '',
              total_xp: 0,
              completion_pct: 0,
              day_rank: 'Reset',
            },
        recentCheckins: [...(recentCheckins ?? [])].reverse(),
        habit30DayCounts,
        workoutDays: normalizedWorkoutDays,
        workoutExercises: normalizedExercises,
        recentWorkoutSets,
        todayWorkoutSession: todayWorkoutSessions?.[0] ?? null,
        weeklyMilestones: weeklyMilestones ?? [],
        mealBlocks: mealBlocks ?? [],
        completedMealBlockIds: (mealCompletions ?? []).map((m) => m.block_id),
        extraFoodLogs: extraFoodLogs ?? [],
        recentExtraFoodLogs: recentExtraFoodLogs ?? [],
        progressSnapshots,
        partnerPulse,
        budgetSettings,
        budgetItems: budgetItems ?? [],
        gearItems: gearItems ?? [],
        notificationSchedules: notificationSchedules ?? [],
        aiMessages: [...(aiMessages ?? [])].reverse(),
        aiAuditLog: aiAuditLog ?? [],
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bootstrap failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
