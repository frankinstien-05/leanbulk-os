import { describe, expect, it } from 'vitest';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';
import {
  buildWorkoutProgressionSummary,
  getActiveCycleDateForWeekday,
  getLocalIsoDate,
  resolveSetsForExerciseOnDate,
  type WorkoutDateSessionLog,
} from '@/lib/workout-logs';
import type { RecentWorkoutSet } from '@/lib/types';

describe('Weekday Cycle Persistence, Week Rollover & Progress Trends', () => {
  it('keeps each weekday entries for 6 days and rolls over to unchecked + hints on day 7 (local time)', () => {
    const snap = createDefaultSnapshot('u-test');
    const benchEx = snap.workoutExercises.find((e) => e.name.includes('Bench Press'))!;

    const monDate = '2026-12-28'; // Monday
    const tueDate = '2026-12-29'; // Tuesday
    const sunDate = '2027-01-03'; // Sunday (6 days after Mon)
    const nextMonDate = '2027-01-04'; // Next Monday (7 days after Mon)

    expect(getActiveCycleDateForWeekday(1, monDate)).toBe(monDate);
    expect(getActiveCycleDateForWeekday(1, tueDate)).toBe(monDate);
    expect(getActiveCycleDateForWeekday(1, sunDate)).toBe(monDate);
    expect(getActiveCycleDateForWeekday(1, nextMonDate)).toBe(nextMonDate);
    // On Tuesday Dec 29, Tuesday's cycle date rolled to Dec 29 (distinct from Monday Dec 28)
    expect(getActiveCycleDateForWeekday(2, tueDate)).toBe(tueDate);

    const sessionsByDate: Record<string, WorkoutDateSessionLog> = {
      [monDate]: {
        date: monDate,
        exerciseSets: {
          [benchEx.id]: {
            name: benchEx.name,
            targetSets: benchEx.target_sets,
            sets: [
              { setNumber: 1, weightKg: 62.5, reps: 10, rpe: '8', done: true, updatedAt: 1000 },
              { setNumber: 2, weightKg: 62.5, reps: 10, rpe: '8', done: true, updatedAt: 1001 },
              { setNumber: 3, weightKg: 62.5, reps: 9, rpe: '9', done: true, updatedAt: 1002 },
            ],
          },
        },
        checkedPrepIds: {},
        acceptedPrEx: {},
        finishedSession: null,
        updatedAt: 1002,
      },
    };

    const recentSets: RecentWorkoutSet[] = [
      { id: 's1', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: monDate, set_number: 1, weight_kg: 62.5, reps_completed: 10, rpe: 8, is_pr: true },
      { id: 's2', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: monDate, set_number: 2, weight_kg: 62.5, reps_completed: 10, rpe: 8, is_pr: true },
      { id: 's3', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: monDate, set_number: 3, weight_kg: 62.5, reps_completed: 9, rpe: 9, is_pr: false },
    ];

    // Viewing MON on Tuesday Dec 29 and Sunday Jan 3 -> keeps checked sets + weights
    for (const viewDate of [tueDate, sunDate]) {
      const cycleDate = getActiveCycleDateForWeekday(1, viewDate);
      const resolved = resolveSetsForExerciseOnDate({
        exercise: benchEx,
        cycleDate,
        sessionsByDate,
        recentWorkoutSets: recentSets,
      });
      expect(resolved.every((r) => r.done)).toBe(true);
      expect(resolved[0].weightKg).toBe(62.5);
      expect(resolved[2].reps).toBe(9);
    }

    // Viewing MON on Next Monday Jan 4 (week rollover) -> UNCHECKED sets + last weights as hints!
    const nextMonCycle = getActiveCycleDateForWeekday(1, nextMonDate);
    const rolled = resolveSetsForExerciseOnDate({
      exercise: benchEx,
      cycleDate: nextMonCycle,
      sessionsByDate,
      recentWorkoutSets: recentSets,
    });
    expect(rolled.every((r) => !r.done)).toBe(true);
    expect(rolled[0].hintWeightKg).toBe(62.5);
    expect(rolled[0].hintReps).toBe(10);
    expect(rolled[0].hintDate).toBe(monDate);
    expect(rolled[2].hintReps).toBe(9);
  });

  it('builds accurate progression trends & next-session suggestions without guessing on empty history', () => {
    const snap = createDefaultSnapshot('u-test');
    const benchEx = snap.workoutExercises.find((e) => e.name.includes('Bench Press'))!;

    // No logged data -> explicitly reports no data
    const emptySummary = buildWorkoutProgressionSummary({
      exercises: snap.workoutExercises,
      recentSets: [],
      defaultIncrementKg: 2.5,
      weightUnit: 'kg',
    });
    expect(emptySummary.hasLoggedHistory).toBe(false);
    expect(emptySummary.exercises).toEqual([]);

    // Logged progression: 55kg -> 60kg hitting ceiling 10 reps on all 3 sets
    const logged: RecentWorkoutSet[] = [
      { id: '1', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-21', set_number: 1, weight_kg: 55, reps_completed: 10, rpe: 8, is_pr: false },
      { id: '2', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-21', set_number: 2, weight_kg: 55, reps_completed: 10, rpe: 8, is_pr: false },
      { id: '3', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-21', set_number: 3, weight_kg: 55, reps_completed: 10, rpe: 8.5, is_pr: false },
      { id: '4', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-28', set_number: 1, weight_kg: 60, reps_completed: 10, rpe: 8, is_pr: true },
      { id: '5', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-28', set_number: 2, weight_kg: 60, reps_completed: 10, rpe: 8.5, is_pr: true },
      { id: '6', exercise_id: benchEx.id, exercise_name: benchEx.name, session_date: '2026-12-28', set_number: 3, weight_kg: 60, reps_completed: 10, rpe: 8.5, is_pr: true },
    ];

    const summary = buildWorkoutProgressionSummary({
      exercises: snap.workoutExercises,
      recentSets: logged,
      defaultIncrementKg: 2.5,
      weightUnit: 'kg',
    });
    expect(summary.hasLoggedHistory).toBe(true);
    expect(summary.exercises[0].trend).toBe('up');
    expect(summary.exercises[0].suggestedNextWeightKg).toBe(62.5);
    expect(summary.exercises[0].suggestionReason).toMatch(/62\.5 kg/);
  });

  it('formats local ISO date using runtime local calendar components', () => {
    const dt = new Date(2026, 11, 28, 23, 55, 0); // Dec 28 2026 23:55 local
    expect(getLocalIsoDate(dt)).toBe('2026-12-28');
  });
});
