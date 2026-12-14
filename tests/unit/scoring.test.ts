import { describe, expect, it } from 'vitest';
import {
  computeAthleteTier,
  computeDailyCheckinScore,
  computeDayRank,
  computeMetabolicTargets,
  evaluateDoubleProgression,
  evaluateMilestoneStatus,
} from '@/lib/scoring';
import {
  cmToDisplayHeight,
  cmToDisplayMeasurement,
  displayMeasurementToCm,
  displayVolumeToMl,
  displayWeightToKg,
  feetInchesToCm,
  formatCurrency,
  kgToDisplayWeight,
  mlToDisplayVolume,
  resolveOverloadIncrementKg,
} from '@/lib/units';

describe('XP, Day Rank & Athlete Level Engine', () => {
  const habits = [
    { id: '1', xp_value: 25, is_active: true },
    { id: '2', xp_value: 20, is_active: true },
    { id: '3', xp_value: 20, is_active: true },
    { id: '4', xp_value: 10, is_active: true },
    { id: '5', xp_value: 10, is_active: true },
    { id: '6', xp_value: 10, is_active: true },
    { id: '7', xp_value: 5, is_active: true },
    { id: '8', xp_value: 15, is_active: true },
  ];

  it('computes 115 XP max and S-Rank at 8/8 (100%)', () => {
    const score = computeDailyCheckinScore(
      habits,
      new Set(['1', '2', '3', '4', '5', '6', '7', '8'])
    );
    expect(score.totalXp).toBe(115);
    expect(score.totalPossibleXp).toBe(115);
    expect(score.completionPct).toBe(100);
    expect(score.dayRank).toBe('S-Rank');
  });

  it('enforces exact Day Rank thresholds (90% / 75% / 50%)', () => {
    expect(computeDayRank(90)).toBe('S-Rank');
    expect(computeDayRank(89.9)).toBe('A-Rank');
    expect(computeDayRank(75)).toBe('A-Rank');
    expect(computeDayRank(74.9)).toBe('B-Rank');
    expect(computeDayRank(50)).toBe('B-Rank');
    expect(computeDayRank(49.9)).toBe('Reset');
  });

  it('transitions Athlete Tiers at 400 / 1000 / 2000 / 3500 XP', () => {
    expect(computeAthleteTier(0).current.level).toBe(1);
    expect(computeAthleteTier(399).current.level).toBe(1);
    expect(computeAthleteTier(400).current.level).toBe(2);
    expect(computeAthleteTier(1000).current.level).toBe(3);
    expect(computeAthleteTier(2000).current.level).toBe(4);
    expect(computeAthleteTier(3500).current.level).toBe(5);
    expect(computeAthleteTier(3500).xpToNext).toBe(0);
  });
});

describe('16-Week Stall, Fast-Gain & Double Progression Rules', () => {
  it('flags 3-week stall when 3-week cumulative gain <= 0.1 kg', () => {
    const res = evaluateMilestoneStatus({
      weekNumber: 6,
      morningWeightKg: 61.85,
      previousWeightKg: 61.8,
      weightThreeWeeksAgoKg: 61.78,
      finalGoalWeightKg: 65.0,
    });
    expect(res.status).toBe('Stalled 3 wks: add ~300 kcal');
  });

  it('flags Too fast when weekly gain exceeds 0.5 kg/wk', () => {
    const res = evaluateMilestoneStatus({
      weekNumber: 4,
      morningWeightKg: 62.6,
      previousWeightKg: 62.0,
      weightThreeWeeksAgoKg: 61.2,
      finalGoalWeightKg: 65.0,
      targetWeeklyRateKg: 0.25,
    });
    expect(res.status).toBe('Too fast: trim slightly');
  });

  it('marks Goal Achieved once final target weight is reached', () => {
    const res = evaluateMilestoneStatus({
      weekNumber: 16,
      morningWeightKg: 65.1,
      previousWeightKg: 64.8,
      weightThreeWeeksAgoKg: 64.2,
      finalGoalWeightKg: 65.0,
    });
    expect(res.status).toBe('Goal Achieved');
  });

  it('triggers Double Progression using per-exercise custom increment', () => {
    const customStep = resolveOverloadIncrementKg(1.0, 2.5);
    expect(customStep).toBe(1.0);
    expect(resolveOverloadIncrementKg(null, 1.25)).toBe(1.25);

    const prog = evaluateDoubleProgression({
      sets: [
        { reps_completed: 15, weight_kg: 7.5 },
        { reps_completed: 15, weight_kg: 7.5 },
        { reps_completed: 15, weight_kg: 7.5 },
      ],
      targetSets: 3,
      repMax: 15,
      currentWorkingWeightKg: 7.5,
      incrementKg: customStep,
    });
    expect(prog.overloadReady).toBe(true);
    expect(prog.suggestedWeightKg).toBe(8.5);
  });

  it('computes Mifflin-St Jeor metabolic targets accurately for User A baseline', () => {
    const m = computeMetabolicTargets({
      weightKg: 61,
      heightCm: 176,
      ageYears: 21,
      sex: 'male',
      activityLevel: 'moderately_active',
      goalPhase: 'lean_bulk',
      weeklyRateKg: 0.25,
    });
    expect(m.bmr).toBe(1610);
    expect(m.tdee).toBe(2496);
    expect(m.recommendedCalories).toBe(2771);
    expect(m.proteinTargetG).toBe(125);
  });
});

describe('Unit Conversions & Formatting', () => {
  it('round-trips kg <-> lb accurately', () => {
    const lb = kgToDisplayWeight(65, 'lb');
    expect(lb).toBeCloseTo(143.3, 1);
    expect(displayWeightToKg(lb, 'lb')).toBeCloseTo(65, 1);
  });

  it('round-trips cm <-> ft+in and measurements', () => {
    expect(cmToDisplayHeight(176, 'ft_in')).toBe(`5'9"`);
    expect(feetInchesToCm(5, 9)).toBeCloseTo(175.3, 1);

    const inches = cmToDisplayMeasurement(76.2, 'in');
    expect(inches).toBeCloseTo(30.0, 1);
    expect(displayMeasurementToCm(inches, 'in')).toBeCloseTo(76.2, 0);
  });

  it('round-trips ml <-> fl oz and formats currency', () => {
    const oz = mlToDisplayVolume(3000, 'oz');
    expect(oz).toBeCloseTo(101.4, 1);
    expect(displayVolumeToMl(oz, 'oz')).toBeGreaterThan(2990);
    expect(formatCurrency(4596.5, '₹')).toBe('₹4,596.50');
    expect(formatCurrency(125, '$')).toBe('$125');
  });
});
