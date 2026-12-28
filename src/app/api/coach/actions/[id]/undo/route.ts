import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/server';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;

    const { data: audit } = await supabase
      .from('ai_action_audit_log')
      .select('*')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!audit || audit.reverted_at) {
      return NextResponse.json(
        { ok: false, error: 'Audit entry not found or already reverted.' },
        { status: 404 }
      );
    }

    const before = (audit.before_snapshot ?? {}) as Record<string, unknown>;
    if (audit.tool_name === 'adjust_nutrition_targets' && before.biometrics) {
      const bio = before.biometrics as Record<string, unknown>;
      await supabase
        .from('athlete_biometrics_log')
        .update({
          daily_calorie_target: bio.daily_calorie_target,
          daily_protein_target_g: bio.daily_protein_target_g,
        })
        .eq('id', String(bio.id))
        .eq('user_id', user.id);
    } else if (audit.tool_name === 'update_budget_plan' && Array.isArray(before.budgetItems)) {
      const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
      const beforeList = before.budgetItems as Array<Record<string, unknown>>;
      const afterList = Array.isArray(after.budgetItems) ? (after.budgetItems as Array<Record<string, unknown>>) : [];
      const beforeIds = new Set(beforeList.map((i) => String(i.id)));
      const addedIds = afterList.map((i) => String(i.id)).filter((bid) => bid && !beforeIds.has(bid));
      if (addedIds.length > 0) {
        await supabase.from('budget_items').delete().in('id', addedIds).eq('user_id', user.id);
      }
      if (beforeList.length > 0) {
        const restored = beforeList.map((item) => ({
          id: String(item.id),
          user_id: user.id,
          name: String(item.name ?? 'Item'),
          unit: String(item.unit ?? 'unit'),
          qty_per_month: Number(item.qty_per_month ?? 1),
          unit_price: Number(item.unit_price ?? 0),
          notes: item.notes != null ? String(item.notes) : null,
          is_active: Boolean(item.is_active ?? true),
          sort_order: Number(item.sort_order ?? 1),
        }));
        await supabase.from('budget_items').upsert(restored, { onConflict: 'id' });
      }
    } else if (audit.tool_name === 'log_extra_food' && before.loggedFoodId) {
      await supabase
        .from('extra_food_logs')
        .delete()
        .eq('id', String(before.loggedFoodId))
        .eq('user_id', user.id);
    } else if (audit.tool_name === 'manage_gear_or_supplement' && Array.isArray(before.gearItems)) {
      const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
      const beforeList = before.gearItems as Array<Record<string, unknown>>;
      const afterList = Array.isArray(after.gearItems) ? (after.gearItems as Array<Record<string, unknown>>) : [];
      const beforeIds = new Set(beforeList.map((g) => String(g.id)));
      const addedIds = afterList.map((g) => String(g.id)).filter((gid) => gid && !beforeIds.has(gid));
      if (addedIds.length > 0) {
        await supabase.from('gear_checklist_items').delete().in('id', addedIds).eq('user_id', user.id);
      }
      for (const g of beforeList) {
        await supabase
          .from('gear_checklist_items')
          .update({
            priority: String(g.priority ?? 'Optional'),
            already_have: Boolean(g.already_have ?? false),
          })
          .eq('id', String(g.id))
          .eq('user_id', user.id);
      }
    } else if (audit.tool_name === 'update_biometrics_stat') {
      const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
      const inserted = after.biometrics as Record<string, unknown> | undefined;
      if (inserted?.id) {
        await supabase
          .from('athlete_biometrics_log')
          .delete()
          .eq('id', String(inserted.id))
          .eq('user_id', user.id);
      }
    } else if (audit.tool_name === 'update_coach_memory') {
      const prevMemory = typeof before.coach_memory === 'string' ? before.coach_memory : '';
      await supabase
        .from('user_preferences')
        .update({ coach_memory: prevMemory })
        .eq('user_id', user.id);
    } else if (
      audit.tool_name === 'apply_deload_week' &&
      Array.isArray(before.workoutExercises)
    ) {
      for (const ex of before.workoutExercises as Array<Record<string, unknown>>) {
        await supabase
          .from('workout_exercises')
          .update({ current_working_weight_kg: Number(ex.current_working_weight_kg ?? 0) })
          .eq('id', String(ex.id))
          .eq('user_id', user.id);
      }
    } else if (audit.tool_name === 'apply_equipment_plan' || audit.tool_name === 'update_workout_plan') {
      const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
      const afterExercises = Array.isArray(after.workout_exercises)
        ? (after.workout_exercises as Array<Record<string, unknown>>)
        : [];
      const beforeIds = new Set(
        (Array.isArray(before.workout_exercises) ? (before.workout_exercises as Array<Record<string, unknown>>) : []).map((e) =>
          String(e.id)
        )
      );
      const newlyInsertedIds = afterExercises
        .map((e) => String(e.id))
        .filter((eid) => eid && !beforeIds.has(eid));

      if (newlyInsertedIds.length > 0) {
        await supabase
          .from('workout_exercises')
          .delete()
          .in('id', newlyInsertedIds)
          .eq('user_id', user.id);
      }

      if (Array.isArray(before.workout_days) && before.workout_days.length > 0) {
        const prevDays = (before.workout_days as Array<Record<string, unknown>>).map((d) => ({
          id: String(d.id),
          user_id: user.id,
          day_of_week: Number(d.day_of_week),
          session_name: String(d.session_name),
          session_type: String(d.session_type),
          notes: d.notes != null ? String(d.notes) : null,
        }));
        await supabase
          .from('workout_days')
          .upsert(prevDays, { onConflict: 'user_id,day_of_week' });
      }

      if (Array.isArray(before.workout_exercises) && before.workout_exercises.length > 0) {
        for (const ex of before.workout_exercises as Array<Record<string, unknown>>) {
          await supabase
            .from('workout_exercises')
            .update({
              name: String(ex.name),
              quality: String(ex.quality ?? 'hypertrophy'),
              target_sets: Number(ex.target_sets ?? 3),
              rep_min: Number(ex.rep_min ?? 8),
              rep_max: Number(ex.rep_max ?? 12),
              rest_seconds: Number(ex.rest_seconds ?? 90),
              form_cue: ex.form_cue != null ? String(ex.form_cue) : null,
              sort_order: Number(ex.sort_order ?? 1),
              current_working_weight_kg: Number(ex.current_working_weight_kg ?? 0),
              is_active: Boolean(ex.is_active ?? true),
            })
            .eq('id', String(ex.id))
            .eq('user_id', user.id);
        }
      }
    } else if (audit.tool_name === 'auto_regenerate_plan') {
      const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
      if (before.biometrics && typeof before.biometrics === 'object') {
        const bio = before.biometrics as Record<string, unknown>;
        if (bio.id) {
          await supabase
            .from('athlete_biometrics_log')
            .update({
              daily_calorie_target: bio.daily_calorie_target,
              daily_protein_target_g: bio.daily_protein_target_g,
              weekly_rate_kg: bio.weekly_rate_kg,
            })
            .eq('id', String(bio.id))
            .eq('user_id', user.id);
        }
      }
      if (Array.isArray(before.budgetItems)) {
        for (const item of before.budgetItems as Array<Record<string, unknown>>) {
          await supabase
            .from('budget_items')
            .update({
              qty_per_month: item.qty_per_month,
              unit_price: item.unit_price,
            })
            .eq('id', String(item.id))
            .eq('user_id', user.id);
        }
      }
      const afterExercises = Array.isArray(after.workoutExercises)
        ? (after.workoutExercises as Array<Record<string, unknown>>)
        : [];
      const afterIds = afterExercises.map((e) => String(e.id)).filter(Boolean);
      if (afterIds.length > 0) {
        await supabase
          .from('workout_exercises')
          .delete()
          .in('id', afterIds)
          .eq('user_id', user.id);
      }
      if (Array.isArray(before.workoutDays) && before.workoutDays.length > 0) {
        const prevDays = (before.workoutDays as Array<Record<string, unknown>>).map((d) => ({
          id: String(d.id),
          user_id: user.id,
          day_of_week: Number(d.day_of_week),
          session_name: String(d.session_name),
          session_type: String(d.session_type),
          notes: d.notes != null ? String(d.notes) : null,
        }));
        await supabase
          .from('workout_days')
          .upsert(prevDays, { onConflict: 'user_id,day_of_week' });
      }
      if (Array.isArray(before.workoutExercises) && before.workoutExercises.length > 0) {
        for (const ex of before.workoutExercises as Array<Record<string, unknown>>) {
          await supabase
            .from('workout_exercises')
            .update({ is_active: Boolean(ex.is_active ?? true) })
            .eq('id', String(ex.id))
            .eq('user_id', user.id);
        }
      }
    }

    await supabase
      .from('ai_action_audit_log')
      .update({ reverted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id);

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Undo failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
