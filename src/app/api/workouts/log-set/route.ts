import { NextResponse } from 'next/server';
import { z } from 'zod';
import { suggestRestSeconds } from '@/lib/intelligence';
import { evaluateDoubleProgression } from '@/lib/scoring';
import { resolveOverloadIncrementKg, roundTo } from '@/lib/units';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const WorkoutActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('log_set'),
    exerciseId: z.string().uuid(),
    sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    setNumber: z.number().int().min(1).max(20),
    weightKg: z.number().min(0).max(500),
    repsCompleted: z.number().min(0).max(500),
    rpe: z.number().min(1).max(10).optional(),
    clientMutationId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('update_exercise'),
    exerciseId: z.string().uuid(),
    patch: z.object({
      custom_increment_kg: z.number().min(0.25).max(50).nullable().optional(),
      current_working_weight_kg: z.number().min(0).max(500).optional(),
      rep_min: z.number().int().min(1).max(100).optional(),
      rep_max: z.number().int().min(1).max(100).optional(),
      target_sets: z.number().int().min(1).max(15).optional(),
    }),
  }),
  z.object({
    action: z.literal('swap_exercise'),
    exerciseId: z.string().uuid(),
    newName: z.string().trim().min(1).max(120),
    restSeconds: z.number().int().min(15).max(600).optional(),
    formCue: z.string().max(240).nullable().optional(),
    notes: z.string().max(240).nullable().optional(),
    clientMutationId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('apply_deload'),
    pct: z.number().min(5).max(30).default(10),
    workoutDayId: z.string().uuid().optional(),
    clientMutationId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('finish_session'),
    sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    sessionName: z.string().min(1).max(120),
    overloadCount: z.number().int().min(0).max(30),
  }),
]);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = WorkoutActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid workout payload' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const payload = parsed.data;

    if (payload.action === 'update_exercise') {
      await supabase
        .from('workout_exercises')
        .update(payload.patch)
        .eq('id', payload.exerciseId)
        .eq('user_id', user.id);
      return NextResponse.json({ ok: true });
    }

    if (payload.action === 'swap_exercise') {
      const { data: existing } = await supabase
        .from('workout_exercises')
        .select('id, name, form_cue')
        .eq('id', payload.exerciseId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ ok: false, error: 'Exercise not found' }, { status: 404 });
      }

      const nextCue =
        payload.formCue !== undefined
          ? payload.formCue
          : payload.notes !== undefined
            ? payload.notes
            : existing.form_cue;
      const nextRest = payload.restSeconds ?? suggestRestSeconds(payload.newName);

      const { data: updated, error: swapError } = await supabase
        .from('workout_exercises')
        .update({
          name: payload.newName,
          rest_seconds: nextRest,
          form_cue: nextCue,
        })
        .eq('id', payload.exerciseId)
        .eq('user_id', user.id)
        .select('*')
        .single();

      if (swapError) throw swapError;
      return NextResponse.json({ ok: true, data: updated });
    }

    if (payload.action === 'apply_deload') {
      const safePct = Math.max(5, Math.min(30, payload.pct));
      const [{ data: prefs }, exQuery] = await Promise.all([
        supabase
          .from('user_preferences')
          .select('default_weight_increment_kg')
          .eq('user_id', user.id)
          .maybeSingle(),
        (() => {
          let q = supabase
            .from('workout_exercises')
            .select('id, custom_increment_kg, current_working_weight_kg')
            .eq('user_id', user.id)
            .eq('is_active', true);
          if (payload.workoutDayId) {
            q = q.eq('workout_day_id', payload.workoutDayId);
          }
          return q;
        })(),
      ]);

      const defaultInc = Number(prefs?.default_weight_increment_kg ?? 2.5) || 2.5;
      const updates: Array<{ id: string; current_working_weight_kg: number }> = [];

      for (const ex of exQuery.data ?? []) {
        const current = Number(ex.current_working_weight_kg ?? 0);
        if (current <= 0) continue;
        const inc = resolveOverloadIncrementKg(ex.custom_increment_kg, defaultInc);
        const raw = current * (1 - safePct / 100);
        let nextWeight = roundTo(Math.round(raw / inc) * inc, 2);
        if (nextWeight <= 0 && current >= inc) {
          nextWeight = inc;
        }
        nextWeight = Math.min(current, Math.max(0, nextWeight));
        if (nextWeight !== current) {
          await supabase
            .from('workout_exercises')
            .update({ current_working_weight_kg: nextWeight })
            .eq('id', ex.id)
            .eq('user_id', user.id);
          updates.push({ id: ex.id, current_working_weight_kg: nextWeight });
        }
      }

      return NextResponse.json({
        ok: true,
        data: { pct: safePct, updatedCount: updates.length, exercises: updates },
      });
    }

    if (payload.action === 'finish_session') {
      await supabase.from('workout_sessions').insert({
        user_id: user.id,
        session_date: payload.sessionDate,
        overload_achieved: payload.overloadCount > 0,
        notes: payload.sessionName,
      });
      return NextResponse.json({ ok: true });
    }

    // log_set
    const [{ data: exercise }, { data: prefs }] = await Promise.all([
      supabase
        .from('workout_exercises')
        .select('*')
        .eq('id', payload.exerciseId)
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('user_preferences')
        .select('default_weight_increment_kg')
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);

    if (!exercise) {
      return NextResponse.json({ ok: false, error: 'Exercise not found' }, { status: 404 });
    }

    let { data: session } = await supabase
      .from('workout_sessions')
      .select('id')
      .eq('user_id', user.id)
      .eq('session_date', payload.sessionDate)
      .maybeSingle();

    if (!session) {
      const inserted = await supabase
        .from('workout_sessions')
        .insert({
          user_id: user.id,
          session_date: payload.sessionDate,
          workout_day_id: exercise.workout_day_id,
        })
        .select('id')
        .single();
      session = inserted.data;
    }

    if (session) {
      const { data: insertedSet } = await supabase
        .from('workout_sets')
        .insert({
          user_id: user.id,
          session_id: session.id,
          exercise_id: exercise.id,
          set_number: payload.setNumber,
          weight_kg: payload.weightKg,
          reps_completed: payload.repsCompleted,
          rpe: payload.rpe ?? null,
          is_pr: payload.weightKg > exercise.current_working_weight_kg,
          client_mutation_id: payload.clientMutationId ?? null,
        })
        .select('id, exercise_id, set_number, weight_kg, reps_completed, rpe, is_pr')
        .single();

      const { data: sessionSets } = await supabase
        .from('workout_sets')
        .select('reps_completed, weight_kg')
        .eq('session_id', session.id)
        .eq('exercise_id', exercise.id)
        .eq('user_id', user.id);

      const incrementKg = resolveOverloadIncrementKg(
        exercise.custom_increment_kg,
        prefs?.default_weight_increment_kg ?? 2.5
      );
      const progression = evaluateDoubleProgression({
        sets: sessionSets ?? [],
        targetSets: exercise.target_sets,
        repMax: exercise.rep_max,
        currentWorkingWeightKg: exercise.current_working_weight_kg,
        incrementKg,
      });

      return NextResponse.json({
        ok: true,
        data: {
          ...progression,
          latestSet: insertedSet ?? null,
          rpe: insertedSet?.rpe ?? payload.rpe ?? null,
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Workout log failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
