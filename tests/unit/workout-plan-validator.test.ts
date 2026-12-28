import { describe, expect, it } from 'vitest';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';
import { buildProposedActionFromToolCall } from '@/lib/gemini/tools';
import {
  applyAndValidateWorkoutPlanUpdate,
  buildDeterministicPartialWorkoutEdit,
  classifyAndEvaluateWorkoutRequest,
  generateValidatedLeanBulkSplit,
  MAJOR_MUSCLES,
} from '@/lib/workout-plan-validator';

describe('Workout Plan Validator & Enforcement Engine', () => {
  it('generates and validates 3, 4, 5, and 6-day Lean Bulk splits with balanced weekly sets (10-16) and 2+ sessions', () => {
    const snap = createDefaultSnapshot('test-user');

    for (const daysCount of [3, 4, 5, 6]) {
      const splitArgs = generateValidatedLeanBulkSplit({
        trainingDays: daysCount,
        equipment: ['barbell', 'dumbbells', 'bench', 'cable', 'pullup_bar', 'kettlebell', 'plyo_box', 'bodyweight'],
        injuries: 'none',
        sessionLengthMinutes: 60,
        experienceLevel: 'intermediate',
      });

      const res = applyAndValidateWorkoutPlanUpdate({
        userId: 'test-user',
        currentDays: snap.workoutDays,
        currentExercises: snap.workoutExercises,
        args: splitArgs,
        expectedTrainingDays: daysCount,
        sessionLengthMinutes: 60,
      });

      expect(res.validation.valid, `Violations for ${daysCount}-day: ${res.validation.violations.join('; ')}`).toBe(true);
      expect(res.validation.activeTrainingDaysCount).toBe(daysCount);
      expect(res.operationMode).toBe('replace_split');

      // Rest days have 0 stale exercises from previous plan
      const restDays = res.nextDays.filter((d) => d.session_type === 'active_rest' || d.session_type === 'full_rest');
      expect(restDays.length).toBe(7 - daysCount);
      for (const rd of restDays) {
        const leftover = res.nextExercises.filter((e) => e.workout_day_id === rd.id && e.is_active);
        expect(leftover.length).toBe(0);
      }

      // Every major muscle within 10-16 sets/week and 2+ sessions
      for (const muscle of MAJOR_MUSCLES) {
        expect(res.validation.weeklyMuscleSets[muscle]).toBeGreaterThanOrEqual(10);
        expect(res.validation.weeklyMuscleSets[muscle]).toBeLessThanOrEqual(16);
        expect(res.validation.muscleSessions[muscle]).toBeGreaterThanOrEqual(2);
      }

      // Every training session has 5-8 exercises with no duplicates and <=10 sets/muscle
      const trainingSummaries = res.validation.daySummaries.filter(
        (d) => d.sessionType === 'lifting' || d.sessionType === 'athletic'
      );
      for (const ds of trainingSummaries) {
        expect(ds.exerciseCount).toBeGreaterThanOrEqual(5);
        expect(ds.exerciseCount).toBeLessThanOrEqual(8);
        expect(ds.estMinutes).toBeLessThanOrEqual(66);
      }
    }
  });

  it('rejects duplicate exercises and unbalanced plans in code before saving', () => {
    const snap = createDefaultSnapshot('test-user');

    // Invalid duplicate + severe under-volume + missing rest day clear
    const invalidArgs = {
      operation_mode: 'replace_split' as const,
      training_days_per_week: 4,
      days: [
        {
          day_of_week: 1,
          session_name: 'Upper A',
          session_type: 'lifting' as const,
          exercises: [
            { name: 'Barbell Bench Press', target_sets: 3, rep_min: 6, rep_max: 8, rest_seconds: 120, target_rir: '1-2 RIR', progression_rule: '+2.5kg' },
            { name: 'Seated Cable Row', target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90, target_rir: '1-2 RIR', progression_rule: '+2.5kg' },
            { name: 'Seated Cable Row', target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90, target_rir: '1-2 RIR', progression_rule: '+2.5kg' },
            { name: 'DB Biceps Curls', target_sets: 6, rep_min: 10, rep_max: 12, rest_seconds: 60, target_rir: '1-2 RIR', progression_rule: '+1.25kg' },
            { name: 'EZ-Bar Bicep Curls', target_sets: 6, rep_min: 10, rep_max: 12, rest_seconds: 60, target_rir: '1-2 RIR', progression_rule: '+1.25kg' },
          ],
        },
        {
          day_of_week: 2,
          session_name: 'Lower A',
          session_type: 'lifting' as const,
          exercises: [
            { name: 'Barbell Squat', target_sets: 3, rep_min: 6, rep_max: 8, rest_seconds: 120, target_rir: '1-2 RIR', progression_rule: '+2.5kg' },
          ],
        },
      ],
      reason: 'Invalid duplicate and unbalanced test payload',
    };

    const res = applyAndValidateWorkoutPlanUpdate({
      userId: 'test-user',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
      args: invalidArgs,
      expectedTrainingDays: 4,
    });

    expect(res.validation.valid).toBe(false);
    expect(res.validation.violations.some((v) => /Duplicate exercise/i.test(v))).toBe(true);
    expect(res.validation.violations.some((v) => /10 sets|10–16/i.test(v))).toBe(true);

    // Confirm buildProposedActionFromToolCall throws rather than allowing invalid save
    expect(() =>
      buildProposedActionFromToolCall('update_workout_plan', invalidArgs as unknown as Record<string, unknown>, {
        workoutDays: snap.workoutDays,
        workoutExercises: snap.workoutExercises,
      })
    ).toThrow();
  });

  it('preserves untouched days, IDs, and prevents duplicates on partial edits (swap, add arms, shorten day)', () => {
    const snap = createDefaultSnapshot('test-user');
    const tuesdayDay = snap.workoutDays.find((d) => d.day_of_week === 2)!;
    const tuesdayIds = snap.workoutExercises
      .filter((e) => e.workout_day_id === tuesdayDay.id)
      .map((e) => e.id);

    // Swap one exercise on Monday
    const swapArgs = buildDeterministicPartialWorkoutEdit({
      message: 'Swap Flat Barbell/DB Bench Press for Incline DB Chest Press on Monday',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
    });
    const swapRes = applyAndValidateWorkoutPlanUpdate({
      userId: 'test-user',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
      args: swapArgs,
    });
    expect(swapRes.validation.valid).toBe(true);
    expect(swapRes.operationMode).toBe('patch_split');
    expect(swapRes.deactivatedExerciseIds.length).toBe(1);
    const nextTuesdayIds = swapRes.nextExercises
      .filter((e) => e.workout_day_id === tuesdayDay.id)
      .map((e) => e.id);
    expect(nextTuesdayIds).toEqual(tuesdayIds);

    // Add arm volume cleanly within cap
    const armArgs = buildDeterministicPartialWorkoutEdit({
      message: 'Add arm volume to my current split',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
    });
    const armRes = applyAndValidateWorkoutPlanUpdate({
      userId: 'test-user',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
      args: armArgs,
    });
    expect(armRes.validation.valid).toBe(true);
    expect(armRes.validation.weeklyMuscleSets.arms).toBeGreaterThan(8);
    expect(armRes.validation.weeklyMuscleSets.arms).toBeLessThanOrEqual(16);

    // Shorten Tuesday to 35 minutes without touching Monday/Thu/Fri
    const shortenArgs = buildDeterministicPartialWorkoutEdit({
      message: 'Shorten Tuesday session to 35 minutes',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
    });
    const shortenRes = applyAndValidateWorkoutPlanUpdate({
      userId: 'test-user',
      currentDays: snap.workoutDays,
      currentExercises: snap.workoutExercises,
      args: shortenArgs,
    });
    expect(shortenRes.validation.valid).toBe(true);
    const tueSummary = shortenRes.validation.daySummaries.find((d) => d.dayOfWeek === 2)!;
    expect(tueSummary.estMinutes).toBeLessThanOrEqual(41);
  });

  it('asks for missing intake details on vague requests and blocks impossible 10-minute/week requests', () => {
    const vague = classifyAndEvaluateWorkoutRequest({
      message: 'Build me a lean bulk workout plan',
    });
    expect(vague.intent).toBe('new_full_plan');
    expect(vague.missingFields.length).toBe(5);
    expect(vague.missingPrompt).toMatch(/Training days|Experience level|equipment|injuries|Session length/i);

    const impossible = classifyAndEvaluateWorkoutRequest({
      message: 'Build me a full body muscle growth workout plan in 10 minutes a week',
    });
    expect(impossible.isImpossible).toBe(true);
    expect(impossible.impossibleReason).toMatch(/not realistic|10 minutes\/week/i);
  });
});
