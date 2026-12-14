import { computeMetabolicTargets } from './scoring';
import { roundTo } from './units';
import type { AppSnapshot } from './seed/default-snapshot';
import type {
  AdaptiveTdeeSummary,
  AthleteBiometrics,
  BudgetItem,
  DayRank,
  ExerciseSwapOption,
  ExtraFoodLog,
  FatigueDeloadAssessment,
  FatigueStatus,
  GroceryListItem,
  MealScheduleBlock,
  PlateBreakdown,
  RecentWorkoutSet,
  WeeklyMilestone,
  WeeklyReviewSummary,
  WeightUnit,
  WorkoutExercise,
} from './types';

const KG_TO_LB = 2.20462262185;
const KG_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
const LB_PLATES = [45, 35, 25, 10, 5, 2.5] as const;

/**
 * Calculates per-side barbell plate breakdown for kg (25..1.25) or lb (45..2.5) plates.
 */
export function calculateBarbellPlates(
  targetKg: number,
  barKg = 20,
  weightUnit: WeightUnit = 'kg'
): PlateBreakdown {
  const safeTargetKg = Math.max(0, Number.isFinite(targetKg) ? targetKg : 0);
  const safeBarKg = Math.max(0, Number.isFinite(barKg) ? barKg : 20);

  const targetWeight =
    weightUnit === 'lb' ? roundTo(safeTargetKg * KG_TO_LB, 1) : roundTo(safeTargetKg, 2);
  const barWeight =
    weightUnit === 'lb'
      ? safeBarKg === 20
        ? 45
        : roundTo(safeBarKg * KG_TO_LB, 1)
      : roundTo(safeBarKg, 2);

  if (targetWeight <= barWeight) {
    return {
      targetWeight,
      barWeight,
      unit: weightUnit,
      perSideWeight: 0,
      achievableTotal: barWeight,
      remainderPerSide: 0,
      platesPerSide: [],
      flatPlatesPerSide: [],
      isBarOnly: true,
      belowBarWeight: targetWeight < barWeight,
    };
  }

  const plateRack = weightUnit === 'lb' ? LB_PLATES : KG_PLATES;
  const rawPerSide = (targetWeight - barWeight) / 2;
  let remaining = rawPerSide;

  const platesPerSide: Array<{ plate: number; count: number }> = [];
  const flatPlatesPerSide: number[] = [];

  for (const plate of plateRack) {
    const count = Math.floor((remaining + 1e-6) / plate);
    if (count > 0) {
      platesPerSide.push({ plate, count });
      for (let i = 0; i < count; i += 1) {
        flatPlatesPerSide.push(plate);
      }
      remaining = roundTo(Math.max(0, remaining - count * plate), 4);
    }
  }

  const loadedPerSide = roundTo(
    flatPlatesPerSide.reduce((sum, plate) => sum + plate, 0),
    2
  );
  const achievableTotal = roundTo(barWeight + loadedPerSide * 2, 2);
  const remainderPerSide = roundTo(Math.max(0, rawPerSide - loadedPerSide), 2);

  return {
    targetWeight,
    barWeight,
    unit: weightUnit,
    perSideWeight: loadedPerSide,
    achievableTotal,
    remainderPerSide,
    platesPerSide,
    flatPlatesPerSide,
    isBarOnly: flatPlatesPerSide.length === 0,
    belowBarWeight: false,
  };
}

/**
 * Evaluates accumulated training fatigue from recent RPE sets, check-in energy/rank,
 * and multi-session lift regressions, returning a deload guardrail assessment.
 */
export function evaluateFatigueAndDeload(
  recentSets: RecentWorkoutSet[],
  recentCheckins: Array<{
    checkin_date: string;
    total_xp: number;
    completion_pct: number;
    day_rank: DayRank;
    energy_rating?: number | null;
  }>,
  exercises: WorkoutExercise[]
): FatigueDeloadAssessment {
  const triggers: string[] = [];

  const rpeSets = recentSets.filter((s) => typeof s.rpe === 'number' && Number(s.rpe) > 0);
  const avgRecentRpe =
    rpeSets.length > 0
      ? roundTo(rpeSets.reduce((sum, s) => sum + Number(s.rpe), 0) / rpeSets.length, 1)
      : null;
  const highRpeSetCount = rpeSets.filter((s) => Number(s.rpe) >= 9).length;
  const veryHighRpeCount = rpeSets.filter((s) => Number(s.rpe) >= 9.5).length;

  const last7Checkins = [...recentCheckins]
    .sort((a, b) => b.checkin_date.localeCompare(a.checkin_date))
    .slice(0, 7);
  const lowEnergyDays = last7Checkins.filter(
    (c) => typeof c.energy_rating === 'number' && c.energy_rating <= 2
  ).length;
  const resetDays = last7Checkins.filter(
    (c) => c.day_rank === 'Reset' || c.completion_pct < 50
  ).length;

  // Detect session-to-session stalls or regressions by exercise
  const exerciseMap = new Map(exercises.map((ex) => [ex.id, ex]));
  const setsByExercise = new Map<string, Map<string, RecentWorkoutSet[]>>();
  for (const s of recentSets) {
    if (!setsByExercise.has(s.exercise_id)) {
      setsByExercise.set(s.exercise_id, new Map());
    }
    const byDate = setsByExercise.get(s.exercise_id)!;
    const list = byDate.get(s.session_date) ?? [];
    list.push(s);
    byDate.set(s.session_date, list);
  }

  let stalledExercisesCount = 0;
  for (const [exId, byDate] of setsByExercise.entries()) {
    const dates = [...byDate.keys()].sort();
    if (dates.length < 2) continue;
    const prevSets = byDate.get(dates[dates.length - 2]) ?? [];
    const latestSets = byDate.get(dates[dates.length - 1]) ?? [];
    const prevTopWeight = Math.max(...prevSets.map((s) => s.weight_kg));
    const latestTopWeight = Math.max(...latestSets.map((s) => s.weight_kg));
    const prevAvgReps = prevSets.reduce((sum, s) => sum + s.reps_completed, 0) / prevSets.length;
    const latestAvgReps =
      latestSets.reduce((sum, s) => sum + s.reps_completed, 0) / latestSets.length;
    const ex = exerciseMap.get(exId);
    const belowRepFloor = ex ? latestAvgReps < ex.rep_min : false;
    const regressed =
      latestTopWeight < prevTopWeight ||
      (latestTopWeight === prevTopWeight && latestAvgReps < prevAvgReps - 0.5) ||
      (latestTopWeight === prevTopWeight && belowRepFloor);
    if (regressed) {
      stalledExercisesCount += 1;
    }
  }

  if (avgRecentRpe !== null && avgRecentRpe >= 9.0 && rpeSets.length >= 4) {
    triggers.push(`Avg RPE ${avgRecentRpe} across ${rpeSets.length} recent sets`);
  } else if (highRpeSetCount >= 5 || veryHighRpeCount >= 3) {
    triggers.push(`${highRpeSetCount} recent working sets logged at RPE >= 9`);
  } else if (avgRecentRpe !== null && avgRecentRpe >= 8.5 && rpeSets.length >= 3) {
    triggers.push(`Elevated training strain (avg RPE ${avgRecentRpe})`);
  }

  if (lowEnergyDays >= 3) {
    triggers.push(`${lowEnergyDays} low-energy check-ins (<= 2/5) in the last 7 days`);
  } else if (lowEnergyDays >= 2) {
    triggers.push(`${lowEnergyDays} low-energy check-ins recently`);
  }

  if (stalledExercisesCount >= 2) {
    triggers.push(`${stalledExercisesCount} exercises showing session-to-session regression`);
  } else if (stalledExercisesCount === 1) {
    triggers.push('1 exercise showing a session-to-session performance dip');
  }

  if (resetDays >= 4) {
    triggers.push(`${resetDays} Reset recovery days in the last 7 check-ins`);
  }

  let status: FatigueStatus = 'fresh';
  const strongHighRpe =
    (avgRecentRpe !== null && avgRecentRpe >= 9.0 && rpeSets.length >= 4) ||
    highRpeSetCount >= 5 ||
    veryHighRpeCount >= 3;

  if (
    (strongHighRpe && (lowEnergyDays >= 2 || stalledExercisesCount >= 1 || highRpeSetCount >= 6)) ||
    (triggers.length >= 2 && (lowEnergyDays >= 3 || stalledExercisesCount >= 2 || highRpeSetCount >= 4))
  ) {
    status = 'deload_recommended';
  } else if (triggers.length >= 1) {
    status = 'monitor';
  }

  const summary =
    status === 'deload_recommended'
      ? 'Fatigue guardrail triggered — run a -10% deload week to clear CNS & connective tissue stress.'
      : status === 'monitor'
        ? 'Effort is climbing — prioritize 8h sleep and hit full protein before pushing load.'
        : 'Recovery is green — continue double progression as programmed.';

  return {
    status,
    triggers,
    suggestedDeloadPct: 10,
    avgRecentRpe,
    highRpeSetCount,
    lowEnergyDays,
    stalledExercisesCount,
    summary,
  };
}

/**
 * Computes 7-day rolling intake averages, 7-day rolling weight delta, formula TDEE,
 * and a back-solved real TDEE from logged caloric intake vs body-weight trajectory.
 */
export function computeAdaptiveTdeeAndRollingFuel(
  biometrics: AthleteBiometrics[],
  recentCheckins: Array<{
    checkin_date: string;
    total_xp: number;
    completion_pct: number;
    day_rank: DayRank;
    energy_rating?: number | null;
    logged_kcal?: number;
    logged_protein_g?: number;
  }>,
  extraFoodLogs: ExtraFoodLog[],
  mealBlocks: MealScheduleBlock[],
  options?: {
    completedMealBlockIds?: string[];
    todayDate?: string;
    weeklyMilestones?: WeeklyMilestone[];
  }
): AdaptiveTdeeSummary {
  const sortedBios = [...biometrics].sort((a, b) =>
    b.recorded_at.localeCompare(a.recorded_at)
  );
  const latestBio = sortedBios[0];
  const targetKcal = latestBio?.daily_calorie_target ?? 2850;
  const targetProteinG = latestBio?.daily_protein_target_g ?? 125;

  const hasValidProfile =
    latestBio &&
    latestBio.weight_kg > 0 &&
    (latestBio.height_cm ?? 0) > 0 &&
    (latestBio.age_years ?? 0) > 0;

  const formulaTdee = hasValidProfile
    ? computeMetabolicTargets({
        weightKg: latestBio.weight_kg,
        heightCm: latestBio.height_cm!,
        ageYears: latestBio.age_years!,
        sex: latestBio.sex ?? 'unspecified',
        activityLevel: latestBio.activity_level ?? 'moderately_active',
        goalPhase: latestBio.goal_phase ?? 'lean_bulk',
        weeklyRateKg: latestBio.weekly_rate_kg ?? 0.25,
      }).tdee
    : 0;

  const activeBlocks = mealBlocks.filter((b) => b.is_active);
  const fullPlannedKcal = activeBlocks.reduce((s, b) => s + b.estimated_kcal, 0);
  const fullPlannedProtein = activeBlocks.reduce(
    (s, b) => s + Number(b.estimated_protein_g),
    0
  );

  const extraByDate = new Map<string, { kcal: number; protein: number }>();
  for (const log of extraFoodLogs) {
    const prev = extraByDate.get(log.log_date) ?? { kcal: 0, protein: 0 };
    extraByDate.set(log.log_date, {
      kcal: prev.kcal + log.total_kcal,
      protein: prev.protein + Number(log.total_protein_g),
    });
  }

  const checkinsByDate = new Map(recentCheckins.map((c) => [c.checkin_date, c]));
  const allDates = [...new Set([...checkinsByDate.keys(), ...extraByDate.keys()])]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 7);

  const dailyTotals: Array<{ kcal: number; protein: number }> = [];
  for (const d of allDates) {
    const checkin = checkinsByDate.get(d);
    const extra = extraByDate.get(d) ?? { kcal: 0, protein: 0 };

    if (checkin && typeof checkin.logged_kcal === 'number') {
      dailyTotals.push({
        kcal: checkin.logged_kcal,
        protein: checkin.logged_protein_g ?? 0,
      });
      continue;
    }

    if (options?.todayDate === d && options.completedMealBlockIds) {
      const doneSet = new Set(options.completedMealBlockIds);
      const todayPlannedKcal = activeBlocks
        .filter((b) => doneSet.has(b.id))
        .reduce((s, b) => s + b.estimated_kcal, 0);
      const todayPlannedPro = activeBlocks
        .filter((b) => doneSet.has(b.id))
        .reduce((s, b) => s + Number(b.estimated_protein_g), 0);
      const dayKcal = todayPlannedKcal + extra.kcal;
      const dayPro = todayPlannedPro + extra.protein;
      if (dayKcal > 0 || dayPro > 0) {
        dailyTotals.push({ kcal: dayKcal, protein: dayPro });
      }
      continue;
    }

    if (checkin) {
      const adherenceFactor =
        checkin.completion_pct >= 85
          ? 1
          : checkin.completion_pct >= 50
            ? roundTo(checkin.completion_pct / 100, 2)
            : roundTo(Math.max(0.35, checkin.completion_pct / 100), 2);
      const dayKcal = Math.round(fullPlannedKcal * adherenceFactor) + extra.kcal;
      const dayPro = roundTo(fullPlannedProtein * adherenceFactor + extra.protein, 1);
      dailyTotals.push({ kcal: dayKcal, protein: dayPro });
    } else if (extra.kcal > 0 || extra.protein > 0) {
      dailyTotals.push({ kcal: extra.kcal, protein: extra.protein });
    }
  }

  const rollingDaysCount = dailyTotals.length;
  const rollingAvgKcal =
    rollingDaysCount > 0
      ? Math.round(dailyTotals.reduce((s, d) => s + d.kcal, 0) / rollingDaysCount)
      : 0;
  const rollingAvgProteinG =
    rollingDaysCount > 0
      ? roundTo(dailyTotals.reduce((s, d) => s + d.protein, 0) / rollingDaysCount, 1)
      : 0;

  // Collect chronological valid weight readings (biometrics + optional milestones)
  const weightPoints: Array<{ ts: number; weight: number }> = sortedBios
    .filter((b) => b.weight_kg > 0)
    .map((b) => ({ ts: Date.parse(b.recorded_at), weight: Number(b.weight_kg) }))
    .filter((p) => Number.isFinite(p.ts));

  if (weightPoints.length < 2 && options?.weeklyMilestones) {
    for (const m of options.weeklyMilestones) {
      if (m.morning_weight_kg !== null && m.morning_weight_kg > 0 && m.weigh_in_date) {
        const ts = Date.parse(`${m.weigh_in_date}T08:00:00Z`);
        if (Number.isFinite(ts)) {
          weightPoints.push({ ts, weight: Number(m.morning_weight_kg) });
        }
      }
    }
  }

  weightPoints.sort((a, b) => a.ts - b.ts);

  let rollingWeightAvgKg: number | null = null;
  let weightDeltaKg: number | null = null;
  let backSolvedTdee: number | null = null;
  let confidence: 'early' | 'calibrated' = 'early';

  if (weightPoints.length > 0) {
    const latestTs = weightPoints[weightPoints.length - 1].ts;
    const sevenDaysMs = 7 * 86400000;
    const last7Weights = weightPoints.filter((p) => latestTs - p.ts <= sevenDaysMs);
    const avgBase = last7Weights.length > 0 ? last7Weights : weightPoints.slice(-3);
    rollingWeightAvgKg = roundTo(
      avgBase.reduce((s, p) => s + p.weight, 0) / avgBase.length,
      2
    );

    if (weightPoints.length >= 2) {
      const thirtyDaysMs = 30 * 86400000;
      const windowPoints = weightPoints.filter((p) => latestTs - p.ts <= thirtyDaysMs);
      const anchor = windowPoints.length >= 2 ? windowPoints[0] : weightPoints[0];
      const latestPoint = weightPoints[weightPoints.length - 1];
      const daysSpan = Math.max(1, (latestPoint.ts - anchor.ts) / 86400000);
      weightDeltaKg = roundTo(latestPoint.weight - anchor.weight, 2);

      if (daysSpan >= 5 && rollingAvgKcal > 0) {
        const dailySurplusKcal = (weightDeltaKg / daysSpan) * 7700;
        const solved = Math.round(rollingAvgKcal - dailySurplusKcal);
        backSolvedTdee = Math.max(1000, Math.min(6000, solved));
        confidence = daysSpan >= 7 && rollingDaysCount >= 5 ? 'calibrated' : 'early';
      }
    }
  }

  const dailyKcalDelta = rollingDaysCount > 0 ? Math.round(rollingAvgKcal - targetKcal) : 0;

  let balancingNote = 'Log check-ins and meals for 5+ days to calibrate rolling fuel smoothing.';
  if (rollingDaysCount > 0) {
    if (dailyKcalDelta < -150) {
      const catchUp = Math.min(400, Math.abs(dailyKcalDelta));
      balancingNote = `7-day avg is ${Math.abs(dailyKcalDelta)} kcal/day under target — add ~${catchUp} kcal today (milk + peanuts or extra rice) to keep surplus steady.`;
    } else if (dailyKcalDelta > 200) {
      const trim = Math.min(350, dailyKcalDelta);
      balancingNote = `7-day avg is +${dailyKcalDelta} kcal/day over target — trim ~${trim} kcal of added fats today to keep gain lean.`;
    } else if (rollingAvgProteinG < targetProteinG - 8) {
      balancingNote = `7-day protein avg is ${rollingAvgProteinG}g vs ${targetProteinG}g target — anchor today with soya chunks, eggs, or milk.`;
    } else {
      balancingNote = `7-day fuel avg (${rollingAvgKcal.toLocaleString()} kcal, ${rollingAvgProteinG}g protein) is locked on protocol.`;
    }
  }

  return {
    rollingAvgKcal,
    rollingAvgProteinG,
    rollingDaysCount,
    rollingWeightAvgKg,
    weightDeltaKg,
    targetKcal,
    targetProteinG,
    dailyKcalDelta,
    formulaTdee,
    backSolvedTdee,
    confidence,
    balancingNote,
  };
}

function estimateWeeklyProteinForBudgetItem(item: BudgetItem, weeklyQty: number): number {
  const lowerName = item.name.toLowerCase();
  const lowerNotes = (item.notes ?? '').toLowerCase();
  const lowerUnit = item.unit.toLowerCase();

  // Check explicit "Xg protein/day" in notes
  const perDayMatch = lowerNotes.match(/(\d+(?:\.\d+)?)\s*g\s*protein\s*\/\s*day/);
  if (perDayMatch) {
    return roundTo(parseFloat(perDayMatch[1]) * 7, 1);
  }

  // Check explicit "Xg protein / 100g" or "per 100g" in notes
  const per100gMatch = lowerNotes.match(/(\d+(?:\.\d+)?)\s*g\s*protein\s*(?:\/|per)\s*100\s*g/);
  if (per100gMatch) {
    const per100g = parseFloat(per100gMatch[1]);
    if (lowerUnit === 'kg') {
      return roundTo(weeklyQty * 10 * per100g, 1);
    }
    if (lowerUnit === 'g') {
      return roundTo((weeklyQty / 100) * per100g, 1);
    }
  }

  // Fallback protein densities for LeanBulk OS staples
  if (lowerName.includes('soya')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 52, 1);
  }
  if (lowerName.includes('chicken')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 24, 1);
  }
  if (lowerName.includes('egg')) {
    return roundTo(weeklyQty * 6, 1);
  }
  if (lowerName.includes('milk')) {
    return roundTo(weeklyQty * 32, 1);
  }
  if (lowerName.includes('peanut')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 25, 1);
  }
  if (lowerName.includes('paneer')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 18, 1);
  }
  if (lowerName.includes('whey')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 75, 1);
  }
  if (lowerName.includes('oats')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 13, 1);
  }
  if (lowerName.includes('chana') || lowerName.includes('dal') || lowerName.includes('lentil')) {
    return roundTo((lowerUnit === 'kg' ? weeklyQty * 10 : weeklyQty / 100) * 22, 1);
  }
  if (lowerName.includes('banana')) {
    return roundTo(weeklyQty * 1.3, 1);
  }
  if (lowerName.includes('curd') || lowerName.includes('yogurt')) {
    return roundTo((lowerUnit === 'kg' || lowerUnit === 'l' ? weeklyQty * 10 : weeklyQty / 100) * 3.5, 1);
  }

  return 0;
}

/**
 * Converts monthly budget items into a weekly shopping list sorted by protein cost efficiency (cost per 10g protein).
 */
export function buildWeeklyGroceryList(
  budgetItems: BudgetItem[],
  mealBlocks: MealScheduleBlock[]
): GroceryListItem[] {
  const activeItems = budgetItems.filter((item) => item.is_active);
  const activeBlocks = mealBlocks.filter((block) => block.is_active);

  const items: GroceryListItem[] = activeItems.map((item) => {
    const weeklyQty = roundTo((item.qty_per_month * 7) / 30, 2);
    const weeklyCost = roundTo(weeklyQty * item.unit_price, 2);
    const estimatedWeeklyProteinG = estimateWeeklyProteinForBudgetItem(item, weeklyQty);
    const costPer10gProtein =
      estimatedWeeklyProteinG > 0
        ? roundTo((weeklyCost / estimatedWeeklyProteinG) * 10, 2)
        : null;

    const baseToken = item.name.split('(')[0].trim().toLowerCase();
    const keywords = baseToken.split(/\s+/).filter((w) => w.length >= 4);
    const matchedMealBlocks = activeBlocks
      .filter((b) => {
        const hay = `${b.title} ${b.description}`.toLowerCase();
        return keywords.some((kw) => hay.includes(kw));
      })
      .map((b) => b.title);

    return {
      id: item.id,
      name: item.name,
      unit: item.unit,
      weeklyQty,
      unitPrice: item.unit_price,
      weeklyCost,
      estimatedWeeklyProteinG,
      costPer10gProtein,
      matchedMealBlocks,
      notes: item.notes,
    };
  });

  return items.sort((a, b) => {
    if (a.costPer10gProtein !== null && b.costPer10gProtein !== null) {
      return a.costPer10gProtein - b.costPer10gProtein;
    }
    if (a.costPer10gProtein !== null) return -1;
    if (b.costPer10gProtein !== null) return 1;
    return a.weeklyCost - b.weeklyCost;
  });
}

/**
 * Builds the Weekly Sunday Review summary with 7-day nutrition, rank consistency,
 * weight change vs target rate, training volume/PRs, fatigue verdict, and export strings.
 */
export function buildWeeklySundayReview(snapshot: AppSnapshot): WeeklyReviewSummary {
  const latestBio = snapshot.biometrics[0];
  const targetWeeklyRateKg = latestBio?.weekly_rate_kg ?? 0.25;
  const currency = snapshot.preferences.currency_symbol;

  const checkinsWithToday = [
    ...snapshot.recentCheckins,
    ...(snapshot.todayCheckin
      ? [
          {
            checkin_date: snapshot.todayCheckin.checkin_date,
            total_xp: snapshot.todayCheckin.total_xp,
            completion_pct: snapshot.todayCheckin.completion_pct,
            day_rank: (snapshot.todayCheckin.day_rank ?? 'Reset') as DayRank,
            energy_rating: snapshot.todayCheckin.energy_rating,
          },
        ]
      : []),
  ];

  // Deduplicate by date keeping latest entry, sort descending, take last 7 days
  const byDate = new Map<string, (typeof checkinsWithToday)[number]>();
  for (const c of checkinsWithToday) {
    byDate.set(c.checkin_date, c);
  }
  const last7 = [...byDate.values()]
    .sort((a, b) => b.checkin_date.localeCompare(a.checkin_date))
    .slice(0, 7);

  const sRankDays = last7.filter((c) => c.day_rank === 'S-Rank').length;
  const aRankDays = last7.filter((c) => c.day_rank === 'A-Rank').length;
  const checkedInDays = last7.length;
  const avgCompletionPct =
    checkedInDays > 0
      ? Math.round(last7.reduce((s, c) => s + Number(c.completion_pct), 0) / checkedInDays)
      : 0;
  const totalWeeklyXp = last7.reduce((s, c) => s + Number(c.total_xp ?? 0), 0);

  const tdeeSummary = computeAdaptiveTdeeAndRollingFuel(
    snapshot.biometrics,
    last7,
    snapshot.recentExtraFoodLogs ?? snapshot.extraFoodLogs,
    snapshot.mealBlocks,
    {
      completedMealBlockIds: snapshot.completedMealBlockIds,
      todayDate: snapshot.todayDate,
      weeklyMilestones: snapshot.weeklyMilestones,
    }
  );

  const todayMs = Date.parse(`${snapshot.todayDate}T23:59:59Z`);
  const sevenDaysAgoMs = todayMs - 7 * 86400000;
  const setsLast7 = (snapshot.recentWorkoutSets ?? []).filter((s) => {
    const ts = Date.parse(`${s.session_date}T12:00:00Z`);
    return Number.isFinite(ts) && ts >= sevenDaysAgoMs && ts <= todayMs;
  });
  const totalSetsLast7Days = setsLast7.length;
  const prSetsLast7Days = setsLast7.filter((s) => s.is_pr).length;

  const fatigue = evaluateFatigueAndDeload(
    snapshot.recentWorkoutSets ?? [],
    last7,
    snapshot.workoutExercises
  );

  const loggedMilestones = [...snapshot.weeklyMilestones]
    .filter((m) => m.morning_weight_kg !== null)
    .sort((a, b) => a.week_number - b.week_number);
  const latestMilestone = loggedMilestones[loggedMilestones.length - 1];
  const weightChangeKg =
    latestMilestone?.weekly_change_kg ?? tdeeSummary.weightDeltaKg;
  const latestWeightKg =
    latestBio && latestBio.weight_kg > 0
      ? latestBio.weight_kg
      : latestMilestone?.morning_weight_kg ?? null;

  const startLabel = last7.length > 0 ? last7[last7.length - 1].checkin_date : snapshot.todayDate;
  const endLabel = last7.length > 0 ? last7[0].checkin_date : snapshot.todayDate;
  const weekRangeLabel = `${startLabel} → ${endLabel}`;

  const adherenceVerdict =
    sRankDays >= 5
      ? `Elite consistency (${sRankDays}/7 S-Rank days, ${avgCompletionPct}% avg).`
      : avgCompletionPct >= 75
        ? `Strong week (${avgCompletionPct}% avg completion, ${sRankDays} S-Rank days).`
        : checkedInDays === 0
          ? 'No check-ins logged this week yet.'
          : `Rebuilding momentum (${avgCompletionPct}% avg across ${checkedInDays} days).`;

  const weightLine =
    latestWeightKg !== null
      ? `${latestWeightKg} kg (${weightChangeKg !== null ? `${weightChangeKg >= 0 ? '+' : ''}${weightChangeKg} kg` : 'baseline'} vs target +${targetWeeklyRateKg} kg/wk)`
      : 'Unlogged';

  const weeklyCost = buildWeeklyGroceryList(snapshot.budgetItems, snapshot.mealBlocks).reduce(
    (s, i) => s + i.weeklyCost,
    0
  );

  const markdownSummary = [
    `# LeanBulk OS Weekly Review (${weekRangeLabel})`,
    `- **Rank & XP:** ${sRankDays} S-Rank / ${aRankDays} A-Rank (${avgCompletionPct}% avg, ${totalWeeklyXp} XP)`,
    `- **Fuel (7d Avg):** ${tdeeSummary.rollingAvgKcal} kcal / ${tdeeSummary.rollingAvgProteinG}g protein (Target: ${tdeeSummary.targetKcal} kcal / ${tdeeSummary.targetProteinG}g)`,
    `- **Weight Trend:** ${weightLine}`,
    `- **Training & Fatigue:** ${totalSetsLast7Days} sets (${prSetsLast7Days} PRs) — ${fatigue.status.toUpperCase()}`,
    `- **Est. Weekly Grocery Spend:** ${currency}${roundTo(weeklyCost, 2)}`,
    `- **Coach Note:** ${fatigue.summary}`,
  ].join('\n');

  const csvSummary = [
    'week_range,avg_kcal,avg_protein_g,s_rank_days,a_rank_days,avg_completion_pct,total_xp,latest_weight_kg,weight_change_kg,sets_7d,prs_7d,fatigue_status',
    `"${weekRangeLabel}",${tdeeSummary.rollingAvgKcal},${tdeeSummary.rollingAvgProteinG},${sRankDays},${aRankDays},${avgCompletionPct},${totalWeeklyXp},${latestWeightKg ?? ''},${weightChangeKg ?? ''},${totalSetsLast7Days},${prSetsLast7Days},"${fatigue.status}"`,
  ].join('\n');

  return {
    weekRangeLabel,
    avgKcal: tdeeSummary.rollingAvgKcal,
    avgProteinG: tdeeSummary.rollingAvgProteinG,
    targetKcal: tdeeSummary.targetKcal,
    targetProteinG: tdeeSummary.targetProteinG,
    sRankDays,
    aRankDays,
    checkedInDays,
    avgCompletionPct,
    totalWeeklyXp,
    weightChangeKg,
    targetWeeklyRateKg,
    latestWeightKg,
    totalSetsLast7Days,
    prSetsLast7Days,
    fatigueStatus: fatigue.status,
    fatigueVerdict: fatigue.summary,
    adherenceVerdict,
    markdownSummary,
    csvSummary,
  };
}

export const EXERCISE_SWAPS: Record<string, ExerciseSwapOption[]> = {
  'Flat Barbell/DB Bench Press': [
    { name: 'Flat Dumbbell Bench Press', equipment: 'dumbbell', rationale: 'Joint-friendly ROM when barbell benches are full', restSeconds: 150 },
    { name: 'Chest Press Machine', equipment: 'machine', rationale: 'Zero setup friction and safe failure near end of set', restSeconds: 120 },
    { name: 'Weighted Dips / Push-Ups', equipment: 'bodyweight', rationale: 'High chest + triceps stimulus with minimal gear', restSeconds: 120 },
  ],
  'Pull-ups / Lat Pulldown': [
    { name: 'Wide-Grip Lat Pulldown', equipment: 'cable', rationale: 'Scalable load for strict 8-12 lat reps', restSeconds: 150 },
    { name: 'Neutral-Grip Cable Pulldown', equipment: 'cable', rationale: 'Shoulder-friendly lat width alternative', restSeconds: 150 },
    { name: 'Assisted Pull-Up Machine', equipment: 'machine', rationale: 'Direct vertical pull carryover', restSeconds: 150 },
  ],
  'Seated DB Shoulder Press': [
    { name: 'Machine Shoulder Press', equipment: 'machine', rationale: 'High stability for strict overhead deltoid overload', restSeconds: 150 },
    { name: 'Standing Barbell Overhead Press', equipment: 'barbell', rationale: 'Full-body bracing when DB rack is busy', restSeconds: 150 },
    { name: 'Arnold Dumbbell Press', equipment: 'dumbbell', rationale: 'Extra anterior/lateral delt rotation at lower load', restSeconds: 120 },
  ],
  'Seated Cable Row': [
    { name: 'Chest-Supported Machine Row', equipment: 'machine', rationale: 'Removes lower-back fatigue on heavy pulls', restSeconds: 150 },
    { name: 'One-Arm DB Row', equipment: 'dumbbell', rationale: 'Unilateral lat stretch with a single bench', restSeconds: 120 },
    { name: 'Bent-Over Barbell Row', equipment: 'barbell', rationale: 'Heavy horizontal pull compound option', restSeconds: 150 },
  ],
  'DB Lateral Raises': [
    { name: 'Cable Lateral Raises', equipment: 'cable', rationale: 'Constant tension at bottom of the raise', restSeconds: 90 },
    { name: 'Machine Lateral Raise', equipment: 'machine', rationale: 'Locks torso out of momentum', restSeconds: 90 },
  ],
  'Barbell/EZ-Bar Biceps Curls': [
    { name: 'Alternating Dumbbell Curls', equipment: 'dumbbell', rationale: 'Wrist-friendly supination when EZ-bars are taken', restSeconds: 90 },
    { name: 'Cable Straight-Bar Curls', equipment: 'cable', rationale: 'Smooth constant tension across all reps', restSeconds: 90 },
  ],
  'Triceps Rope Pushdowns': [
    { name: 'Straight-Bar Cable Pushdowns', equipment: 'cable', rationale: 'Heavier medial/lateral head loading', restSeconds: 90 },
    { name: 'EZ-Bar Skullcrushers', equipment: 'barbell', rationale: 'Great overload if cable tower is occupied', restSeconds: 90 },
  ],
  'Barbell Squat': [
    { name: '45° Leg Press', equipment: 'machine', rationale: 'High quad overload with lower spinal fatigue', restSeconds: 150 },
    { name: 'Hack Squat Machine', equipment: 'machine', rationale: 'Deep knee flexion when squat racks are full', restSeconds: 150 },
    { name: 'Goblet Squat', equipment: 'dumbbell', rationale: 'Fast setup and upright torso mechanics', restSeconds: 120 },
  ],
  'Romanian Deadlift': [
    { name: 'Dumbbell Romanian Deadlift', equipment: 'dumbbell', rationale: 'No barbell needed; crisp hamstring stretch', restSeconds: 150 },
    { name: '45° Back Extension (Weighted)', equipment: 'bodyweight', rationale: 'Targeted posterior chain overload', restSeconds: 120 },
  ],
  'Bulgarian Split Squats': [
    { name: 'Walking Dumbbell Lunges', equipment: 'dumbbell', rationale: 'Continuous unilateral quad & glute volume', restSeconds: 120 },
    { name: 'Single-Leg Press', equipment: 'machine', rationale: 'Stable unilateral drive without balance bottleneck', restSeconds: 120 },
  ],
  'Standing Calf Raises': [
    { name: 'Leg Press Calf Raises', equipment: 'machine', rationale: 'Easy loading when standing calf machine is taken', restSeconds: 90 },
    { name: 'Seated Calf Raises', equipment: 'machine', rationale: 'Soleus emphasis with full bottom stretch', restSeconds: 90 },
  ],
  'Heavy Farmer Carries': [
    { name: 'Trap Bar Farmer Carry', equipment: 'barbell', rationale: 'Neutral grip heavy trap & grip conditioning', restSeconds: 120 },
    { name: 'Single-Arm DB Suitcase Carry', equipment: 'dumbbell', rationale: 'Anti-lateral flexion core + grip challenge', restSeconds: 90 },
  ],
  'Incline DB Press': [
    { name: 'Incline Barbell Bench Press', equipment: 'barbell', rationale: 'Heavy upper-chest compound loading', restSeconds: 150 },
    { name: 'Incline Machine Chest Press', equipment: 'machine', rationale: 'Fast drop-in when adjustable benches are occupied', restSeconds: 120 },
  ],
  'One-Arm DB Row': [
    { name: 'Single-Arm Cable Row', equipment: 'cable', rationale: 'Continuous stretch with zero bench needed', restSeconds: 120 },
    { name: 'Chest-Supported T-Bar Row', equipment: 'machine', rationale: 'Heavy mid-back & lat drive', restSeconds: 150 },
  ],
  'Cable / DB Lateral Raises': [
    { name: 'Single-Arm Cable Lateral Raise', equipment: 'cable', rationale: 'Smooth resistance curve for 15-20 reps', restSeconds: 90 },
    { name: 'Seated Dumbbell Lateral Raise', equipment: 'dumbbell', rationale: 'Strict form without hip swing', restSeconds: 90 },
  ],
  'Face Pulls': [
    { name: 'Reverse Pec Deck Fly', equipment: 'machine', rationale: 'Easy rear-delt isolation when cables are busy', restSeconds: 90 },
    { name: 'Incline Bench DB Rear Delt Fly', equipment: 'dumbbell', rationale: 'Zero cable required', restSeconds: 90 },
  ],
  'Hammer Curls': [
    { name: 'Cable Rope Hammer Curls', equipment: 'cable', rationale: 'Constant brachialis tension', restSeconds: 90 },
    { name: 'Cross-Body DB Hammer Curls', equipment: 'dumbbell', rationale: 'Strict elbow stability', restSeconds: 90 },
  ],
  'Overhead Triceps Extension': [
    { name: 'Cable Overhead Rope Extension', equipment: 'cable', rationale: 'Smooth long-head stretch without shoulder pinch', restSeconds: 90 },
    { name: 'Dumbbell Overhead Extension', equipment: 'dumbbell', rationale: 'Minimal equipment footprint', restSeconds: 90 },
  ],
  'Conventional / Trap Bar Deadlift': [
    { name: 'Trap Bar Deadlift', equipment: 'barbell', rationale: 'Lower-back friendly heavy hinge', restSeconds: 150 },
    { name: 'Barbell Romanian Deadlift', equipment: 'barbell', rationale: 'Controlled eccentric hamstring hypertrophy', restSeconds: 150 },
  ],
  'Walking Lunges': [
    { name: 'Reverse Dumbbell Lunges', equipment: 'dumbbell', rationale: 'Knee-friendly when floor runway space is tight', restSeconds: 120 },
    { name: 'Bulgarian Split Squats', equipment: 'dumbbell', rationale: 'Higher single-leg stability and quad load', restSeconds: 120 },
  ],
  'Lying / Seated Leg Curl': [
    { name: 'Seated Leg Curl', equipment: 'machine', rationale: 'Greater hamstring stretch at hip flexion', restSeconds: 90 },
    { name: 'Dumbbell Leg Curl / RDL', equipment: 'dumbbell', rationale: 'Free-weight alternative if curl machine is busy', restSeconds: 90 },
  ],
  'Seated Calf Raises': [
    { name: 'Standing Calf Raises', equipment: 'machine', rationale: 'Gastrocnemius emphasis', restSeconds: 90 },
    { name: 'Single-Leg DB Calf Raise', equipment: 'dumbbell', rationale: 'Zero machine needed', restSeconds: 90 },
  ],
  'Sled Push / Kettlebell Swings': [
    { name: 'Kettlebell Swings', equipment: 'kettlebell', rationale: 'Explosive posterior conditioning in small space', restSeconds: 90 },
    { name: 'Heavy Sled Push', equipment: 'machine', rationale: 'Zero eccentric soreness athletic conditioning', restSeconds: 90 },
  ],
};

/**
 * Returns equipment swap options for an exercise name (exact or keyword fallback).
 */
export function getExerciseSwaps(name: string): ExerciseSwapOption[] {
  const trimmed = name.trim();
  if (!trimmed) return [];

  const exactKey = Object.keys(EXERCISE_SWAPS).find(
    (k) => k.toLowerCase() === trimmed.toLowerCase()
  );
  if (exactKey) return EXERCISE_SWAPS[exactKey];

  const lower = trimmed.toLowerCase();
  for (const [key, swaps] of Object.entries(EXERCISE_SWAPS)) {
    const tokens = key
      .toLowerCase()
      .split(/[\s/,-]+/)
      .filter((t) => t.length >= 4);
    if (tokens.some((tok) => lower.includes(tok))) {
      return swaps.filter((s) => s.name.toLowerCase() !== lower);
    }
  }

  return [
    {
      name: `${trimmed} (Dumbbell Variant)`,
      equipment: 'dumbbell',
      rationale: 'Drop-in free-weight equivalent',
      restSeconds: suggestRestSeconds(trimmed),
    },
    {
      name: `${trimmed} (Machine / Cable Variant)`,
      equipment: 'machine',
      rationale: 'Guided path when primary rack is occupied',
      restSeconds: suggestRestSeconds(trimmed),
    },
  ];
}

const COMPOUND_KEYWORDS = [
  'squat',
  'deadlift',
  'bench',
  'press',
  'row',
  'pull-up',
  'pull up',
  'pulldown',
  'lunge',
  'carry',
  'carries',
  'dip',
  'rdl',
  'thrust',
  'clean',
  'chin-up',
];

const ISOLATION_OVERRIDE_KEYWORDS = [
  'pushdown',
  'extension',
  'curl',
  'lateral raise',
  'face pull',
  'calf',
  'plank',
  'knee raise',
  'leg curl',
  'leg extension',
  'fly',
  'jump rope',
  'box jump',
];

/**
 * Suggests optimal rest duration: 150s for compounds, 90s for isolation/conditioning.
 */
export function suggestRestSeconds(exerciseName: string): number {
  const lower = exerciseName.toLowerCase();
  if (ISOLATION_OVERRIDE_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 90;
  }
  if (COMPOUND_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 150;
  }
  return 90;
}
