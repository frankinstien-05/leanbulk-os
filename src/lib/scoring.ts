import type { DayRank, GoalPhase, MilestoneStatus, WorkoutSet } from './types';

export interface AthleteTier {
  level: number;
  title: string;
  minXp: number;
  nextXp: number | null;
  perk: string;
}

export const ATHLETE_TIERS: AthleteTier[] = [
  { level: 1, title: 'Rookie', minXp: 0, nextXp: 400, perk: 'Baseline Protocol Active' },
  { level: 2, title: 'Iron Apprentice', minXp: 400, nextXp: 1000, perk: 'Consistent Surplus Foundation' },
  { level: 3, title: 'Lean Builder', minXp: 1000, nextXp: 2000, perk: 'Creatine Protocol Ready' },
  { level: 4, title: 'V-Taper Athlete', minXp: 2000, nextXp: 3500, perk: 'Double Progression Mastery' },
  { level: 5, title: 'Functional Beast', minXp: 3500, nextXp: null, perk: 'Lab Elite Status' },
];

export function computeDayRank(completionPct: number): DayRank {
  if (completionPct >= 90) return 'S-Rank';
  if (completionPct >= 75) return 'A-Rank';
  if (completionPct >= 50) return 'B-Rank';
  return 'Reset';
}

export function computeDailyCheckinScore(
  habits: Array<{ id: string; xp_value: number; is_active: boolean }>,
  completedHabitIds: Set<string>
) {
  const activeHabits = habits.filter((h) => h.is_active);
  const totalPossibleXp = activeHabits.reduce((sum, h) => sum + h.xp_value, 0);
  const completedCount = activeHabits.filter((h) => completedHabitIds.has(h.id)).length;
  const totalXp = activeHabits.reduce(
    (sum, h) => (completedHabitIds.has(h.id) ? sum + h.xp_value : sum),
    0
  );
  const completionPct =
    activeHabits.length > 0 ? Math.round((completedCount / activeHabits.length) * 10000) / 100 : 0;
  const dayRank = computeDayRank(completionPct);

  return {
    totalXp,
    totalPossibleXp,
    completedCount,
    activeCount: activeHabits.length,
    completionPct,
    dayRank,
  };
}

export function computeAthleteTier(cumulativeXp: number): {
  current: AthleteTier;
  progressPct: number;
  xpToNext: number;
} {
  let current = ATHLETE_TIERS[0];
  for (const tier of ATHLETE_TIERS) {
    if (cumulativeXp >= tier.minXp) {
      current = tier;
    }
  }
  if (current.nextXp === null) {
    return { current, progressPct: 100, xpToNext: 0 };
  }
  const span = current.nextXp - current.minXp;
  const earnedInTier = Math.max(0, cumulativeXp - current.minXp);
  const progressPct = Math.min(100, Math.round((earnedInTier / span) * 100));
  const xpToNext = Math.max(0, current.nextXp - cumulativeXp);
  return { current, progressPct, xpToNext };
}

/**
 * Evaluates 16-week weigh-in status using the PRD rules:
 * - Goal Achieved if weight >= targetGoalWeightKg (for bulk)
 * - Too fast: trim slightly if weeklyDeltaKg > 0.5 kg (or scaled > 2x custom pace when pace > 0)
 * - Stalled 3 wks: add ~300 kcal if last 3 consecutive logged weeks have cumulative change <= 0.1 kg
 * - On Track otherwise
 */
export function evaluateMilestoneStatus(params: {
  weekNumber: number;
  morningWeightKg: number | null;
  previousWeightKg: number | null;
  weightThreeWeeksAgoKg: number | null;
  finalGoalWeightKg: number;
  targetWeeklyRateKg?: number;
}): { weeklyChangeKg: number | null; status: MilestoneStatus } {
  const {
    weekNumber,
    morningWeightKg,
    previousWeightKg,
    weightThreeWeeksAgoKg,
    finalGoalWeightKg,
    targetWeeklyRateKg = 0.25,
  } = params;

  if (weekNumber === 0) {
    return { weeklyChangeKg: 0, status: 'Baseline' };
  }
  if (morningWeightKg === null) {
    return { weeklyChangeKg: null, status: 'Pending' };
  }

  const weeklyChangeKg =
    previousWeightKg !== null ? Math.round((morningWeightKg - previousWeightKg) * 100) / 100 : null;

  if (morningWeightKg >= finalGoalWeightKg) {
    return { weeklyChangeKg, status: 'Goal Achieved' };
  }

  const fastThreshold = Math.max(0.5, targetWeeklyRateKg * 2);
  if (weeklyChangeKg !== null && weeklyChangeKg > fastThreshold) {
    return { weeklyChangeKg, status: 'Too fast: trim slightly' };
  }

  if (weekNumber >= 3 && weightThreeWeeksAgoKg !== null) {
    const threeWeekDelta = Math.round((morningWeightKg - weightThreeWeeksAgoKg) * 100) / 100;
    if (threeWeekDelta <= 0.1) {
      return { weeklyChangeKg, status: 'Stalled 3 wks: add ~300 kcal' };
    }
  }

  return { weeklyChangeKg, status: 'On Track' };
}

/**
 * Double Progression detector: checks whether all target working sets
 * hit or exceeded `repMax`, recommending overload bump.
 */
export function evaluateDoubleProgression(params: {
  sets: Pick<WorkoutSet, 'reps_completed' | 'weight_kg'>[];
  targetSets: number;
  repMax: number;
  currentWorkingWeightKg: number;
  incrementKg: number;
}): { overloadReady: boolean; suggestedWeightKg: number } {
  const { sets, targetSets, repMax, currentWorkingWeightKg, incrementKg } = params;
  if (sets.length < targetSets) {
    return { overloadReady: false, suggestedWeightKg: currentWorkingWeightKg };
  }
  const relevant = sets.slice(0, targetSets);
  const allHitCeiling = relevant.every((s) => s.reps_completed >= repMax);
  if (!allHitCeiling) {
    return { overloadReady: false, suggestedWeightKg: currentWorkingWeightKg };
  }
  return {
    overloadReady: true,
    suggestedWeightKg: Math.round((currentWorkingWeightKg + incrementKg) * 100) / 100,
  };
}

const ACTIVITY_MULTIPLIERS: Record<string, number> = {
  sedentary: 1.2,
  lightly_active: 1.375,
  moderately_active: 1.55,
  very_active: 1.725,
  athlete: 1.9,
};

export function computeMetabolicTargets(params: {
  weightKg: number;
  heightCm: number;
  ageYears: number;
  sex: 'male' | 'female' | 'unspecified';
  activityLevel: string;
  goalPhase: GoalPhase;
  weeklyRateKg: number;
}) {
  const { weightKg, heightCm, ageYears, sex, activityLevel, goalPhase, weeklyRateKg } = params;
  const sexOffset = sex === 'female' ? -161 : 5;
  const bmr = Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexOffset);
  const multiplier = ACTIVITY_MULTIPLIERS[activityLevel] ?? 1.55;
  const tdee = Math.round(bmr * multiplier);

  // ~7700 kcal per kg of body tissue; 0.25 kg/wk ~= +275 kcal/day
  const dailyDeltaFromRate = Math.round((weeklyRateKg * 7700) / 7);
  let recommendedCalories = tdee;
  if (goalPhase === 'lean_bulk') {
    recommendedCalories = tdee + Math.max(200, dailyDeltaFromRate);
  } else if (goalPhase === 'cut') {
    recommendedCalories = Math.max(1400, tdee - Math.max(250, Math.abs(dailyDeltaFromRate)));
  }

  const proteinMinG = Math.round(weightKg * 1.8);
  const proteinTargetG = Math.round(weightKg * 2.05);

  return {
    bmr,
    tdee,
    recommendedCalories,
    proteinMinG,
    proteinTargetG,
  };
}
