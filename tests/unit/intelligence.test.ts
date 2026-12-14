import { describe, expect, it } from 'vitest';
import {
  buildWeeklyGroceryList,
  buildWeeklySundayReview,
  calculateBarbellPlates,
  computeAdaptiveTdeeAndRollingFuel,
  evaluateFatigueAndDeload,
  getExerciseSwaps,
  suggestRestSeconds,
} from '@/lib/intelligence';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';
import type {
  AthleteBiometrics,
  BudgetItem,
  ExtraFoodLog,
  MealScheduleBlock,
  RecentWorkoutSet,
} from '@/lib/types';

describe('Barbell Plate Calculator & Rest/Swap Intelligence', () => {
  it('computes exact kg plates per side (25, 20, 15, 10, 5, 2.5, 1.25)', () => {
    const res100 = calculateBarbellPlates(100, 20, 'kg');
    expect(res100.unit).toBe('kg');
    expect(res100.barWeight).toBe(20);
    expect(res100.perSideWeight).toBe(40);
    expect(res100.achievableTotal).toBe(100);
    expect(res100.remainderPerSide).toBe(0);
    expect(res100.platesPerSide).toEqual([
      { plate: 25, count: 1 },
      { plate: 15, count: 1 },
    ]);

    const res62_5 = calculateBarbellPlates(62.5, 20, 'kg');
    expect(res62_5.perSideWeight).toBe(21.25);
    expect(res62_5.platesPerSide).toEqual([
      { plate: 20, count: 1 },
      { plate: 1.25, count: 1 },
    ]);
  });

  it('computes lb plates (45, 35, 25, 10, 5, 2.5) with 45 lb default bar and handles bar-only weights', () => {
    const resLb = calculateBarbellPlates(102.06, 20, 'lb'); // ~225 lb -> 2 x 45 per side
    expect(resLb.unit).toBe('lb');
    expect(resLb.barWeight).toBe(45);
    expect(resLb.platesPerSide).toEqual([{ plate: 45, count: 2 }]);
    expect(resLb.achievableTotal).toBe(225);

    const low = calculateBarbellPlates(15, 20, 'kg');
    expect(low.isBarOnly).toBe(true);
    expect(low.belowBarWeight).toBe(true);
    expect(low.platesPerSide).toEqual([]);
  });

  it('suggests 150s rest for compounds, 90s for isolation, and provides exercise swaps', () => {
    expect(suggestRestSeconds('Barbell Squat')).toBe(150);
    expect(suggestRestSeconds('Flat Barbell/DB Bench Press')).toBe(150);
    expect(suggestRestSeconds('DB Lateral Raises')).toBe(90);
    expect(suggestRestSeconds('Triceps Rope Pushdowns')).toBe(90);

    const swaps = getExerciseSwaps('Barbell Squat');
    expect(swaps.length).toBeGreaterThanOrEqual(2);
    expect(swaps.some((s) => s.name.toLowerCase().includes('leg press'))).toBe(true);
  });
});

describe('Fatigue & Auto-Deload Guardrail', () => {
  it('returns fresh when no fatigue signals are present', () => {
    const snap = createDefaultSnapshot();
    const assessment = evaluateFatigueAndDeload([], [], snap.workoutExercises);
    expect(assessment.status).toBe('fresh');
    expect(assessment.triggers).toEqual([]);
    expect(assessment.suggestedDeloadPct).toBe(10);
  });

  it('recommends a 10% deload when high RPE >= 9 combines with low energy and lift regression', () => {
    const snap = createDefaultSnapshot();
    const exId = snap.workoutExercises[0].id;
    const recentSets: RecentWorkoutSet[] = [
      { id: 's1', exercise_id: exId, session_date: '2026-12-04', set_number: 1, weight_kg: 60, reps_completed: 8, rpe: 8.5, is_pr: false },
      { id: 's2', exercise_id: exId, session_date: '2026-12-04', set_number: 2, weight_kg: 60, reps_completed: 8, rpe: 9.0, is_pr: false },
      { id: 's3', exercise_id: exId, session_date: '2026-12-08', set_number: 1, weight_kg: 60, reps_completed: 6, rpe: 9.5, is_pr: false },
      { id: 's4', exercise_id: exId, session_date: '2026-12-08', set_number: 2, weight_kg: 57.5, reps_completed: 6, rpe: 9.5, is_pr: false },
      { id: 's5', exercise_id: exId, session_date: '2026-12-10', set_number: 1, weight_kg: 57.5, reps_completed: 5, rpe: 10, is_pr: false },
    ];
    const recentCheckins = [
      { checkin_date: '2026-12-07', total_xp: 90, completion_pct: 75, day_rank: 'A-Rank' as const, energy_rating: 2 },
      { checkin_date: '2026-12-08', total_xp: 75, completion_pct: 62, day_rank: 'B-Rank' as const, energy_rating: 2 },
      { checkin_date: '2026-12-09', total_xp: 60, completion_pct: 50, day_rank: 'B-Rank' as const, energy_rating: 1 },
    ];

    const assessment = evaluateFatigueAndDeload(recentSets, recentCheckins, snap.workoutExercises);
    expect(assessment.status).toBe('deload_recommended');
    expect(assessment.suggestedDeloadPct).toBe(10);
    expect(assessment.triggers.length).toBeGreaterThanOrEqual(2);
    expect(assessment.avgRecentRpe).toBeGreaterThanOrEqual(9);
  });
});

describe('Adaptive TDEE Back-Solver & Rolling Fuel', () => {
  it('computes 7-day rolling intake, formula TDEE, and calibrated back-solved TDEE', () => {
    const biometrics: AthleteBiometrics[] = [
      {
        id: 'b2',
        user_id: 'u1',
        recorded_at: '2026-12-11T07:00:00Z',
        age_years: 21,
        sex: 'male',
        height_cm: 176,
        weight_kg: 61.5,
        body_type: 'ectomorph',
        goal_phase: 'lean_bulk',
        activity_level: 'moderately_active',
        target_weight_kg: 65,
        weekly_rate_kg: 0.25,
        daily_calorie_target: 2850,
        daily_protein_target_g: 125,
        waist_cm: 75,
        chest_cm: 95,
        arms_cm: 33,
        shoulders_cm: 112,
        thighs_cm: 53,
      },
      {
        id: 'b1',
        user_id: 'u1',
        recorded_at: '2026-12-01T07:00:00Z',
        age_years: 21,
        sex: 'male',
        height_cm: 176,
        weight_kg: 61.0,
        body_type: 'ectomorph',
        goal_phase: 'lean_bulk',
        activity_level: 'moderately_active',
        target_weight_kg: 65,
        weekly_rate_kg: 0.25,
        daily_calorie_target: 2850,
        daily_protein_target_g: 125,
        waist_cm: 75,
        chest_cm: 95,
        arms_cm: 33,
        shoulders_cm: 112,
        thighs_cm: 53,
      },
    ];

    const recentCheckins = [
      { checkin_date: '2026-12-05', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
      { checkin_date: '2026-12-06', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
      { checkin_date: '2026-12-07', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
      { checkin_date: '2026-12-08', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
      { checkin_date: '2026-12-09', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
      { checkin_date: '2026-12-10', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank' as const },
    ];

    const mealBlocks: MealScheduleBlock[] = [
      {
        id: 'm1',
        user_id: 'u1',
        block_time: '08:00:00',
        title: 'Daily Base Fuel',
        description: 'Eggs, oats, rice, chicken, milk, peanuts',
        estimated_kcal: 2850,
        estimated_protein_g: 135,
        source_tag: 'HOME',
        sort_order: 1,
        is_active: true,
      },
    ];

    const extraLogs: ExtraFoodLog[] = [
      {
        id: 'e1',
        user_id: 'u1',
        log_date: '2026-12-10',
        logged_at: '2026-12-10T18:00:00Z',
        input_mode: 'text',
        raw_query: 'banana',
        storage_image_path: null,
        items_json: [],
        total_kcal: 120,
        total_protein_g: 2,
        total_carbs_g: 27,
        total_fat_g: 0.5,
        ai_confidence: 'high',
      },
    ];

    const summary = computeAdaptiveTdeeAndRollingFuel(
      biometrics,
      recentCheckins,
      extraLogs,
      mealBlocks
    );

    expect(summary.formulaTdee).toBeGreaterThan(2400);
    expect(summary.rollingAvgKcal).toBe(2870);
    expect(summary.rollingAvgProteinG).toBeGreaterThan(134);
    expect(summary.weightDeltaKg).toBe(0.5);
    expect(summary.confidence).toBe('calibrated');
    // +0.5 kg over 10 days = +385 kcal/day surplus -> backSolved ~ 2870 - 385 = 2485
    expect(summary.backSolvedTdee).toBeGreaterThan(2400);
    expect(summary.backSolvedTdee).toBeLessThan(2600);
  });
});

describe('Weekly Grocery List & Sunday Review', () => {
  it('builds weekly grocery list sorted by cost per 10g protein', () => {
    const snap = createDefaultSnapshot();
    const budgetItems: BudgetItem[] = snap.budgetItems;
    const list = buildWeeklyGroceryList(budgetItems, snap.mealBlocks);

    expect(list.length).toBe(budgetItems.length);
    // Soya chunks should rank ahead of Chicken Breast in cost per 10g protein
    const soyaIdx = list.findIndex((i) => i.name.toLowerCase().includes('soya'));
    const chickenIdx = list.findIndex((i) => i.name.toLowerCase().includes('chicken'));
    expect(soyaIdx).toBeGreaterThanOrEqual(0);
    expect(chickenIdx).toBeGreaterThan(soyaIdx);
    expect(list[soyaIdx].costPer10gProtein).toBeLessThan(list[chickenIdx].costPer10gProtein!);
  });

  it('builds Weekly Sunday Review summary with markdown and CSV exports', () => {
    const snap = createDefaultSnapshot();
    snap.recentCheckins = [
      { checkin_date: '2026-12-05', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank', energy_rating: 4 },
      { checkin_date: '2026-12-06', total_xp: 115, completion_pct: 100, day_rank: 'S-Rank', energy_rating: 4 },
      { checkin_date: '2026-12-07', total_xp: 95, completion_pct: 87.5, day_rank: 'A-Rank', energy_rating: 4 },
    ];
    snap.todayCheckin = {
      ...snap.todayCheckin,
      total_xp: 115,
      completion_pct: 100,
      day_rank: 'S-Rank',
    };

    const review = buildWeeklySundayReview(snap);
    expect(review.sRankDays).toBe(3);
    expect(review.aRankDays).toBe(1);
    expect(review.totalWeeklyXp).toBe(440);
    expect(review.markdownSummary).toContain('LeanBulk OS Weekly Review');
    expect(review.csvSummary).toContain('week_range,avg_kcal,avg_protein_g');
  });
});
