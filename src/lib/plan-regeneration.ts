import { computeMetabolicTargets } from './scoring';
import { buildBalancedTrainingPlan } from './training-engine';
import type {
  AthleteBiometrics,
  BudgetItem,
  BudgetSettings,
  GoalPhase,
  WeightUnit,
  WorkoutDay,
  WorkoutExercise,
} from './types';

export const SAFETY_LIMITS = {
  MIN_CALORIE_FLOOR_MALE: 1500,
  MIN_CALORIE_FLOOR_FEMALE: 1250,
  MIN_CALORIE_FLOOR_UNSPECIFIED: 1400,
  MAX_WEEKLY_GAIN_KG: 0.75,
  MIN_WEEKLY_LOSS_KG: -1.0,
  MAX_KCAL_STEP_PER_REGEN: 450,
  MAX_PROTEIN_STEP_PER_REGEN: 40,
} as const;

interface StapleFoodProfile {
  key: string;
  matchTokens: string[];
  displayName: string;
  unit: string;
  kcalPerUnit: number;
  proteinPerUnitG: number;
  defaultUnitPrice: number;
  maxMonthlyUnits: number;
  minMonthlyUnits: number;
}

const STAPLE_CATALOG: StapleFoodProfile[] = [
  {
    key: 'eggs',
    matchTokens: ['egg'],
    displayName: 'Eggs',
    unit: 'eggs',
    kcalPerUnit: 72,
    proteinPerUnitG: 6.0,
    defaultUnitPrice: 6.5,
    maxMonthlyUnits: 240,
    minMonthlyUnits: 60,
  },
  {
    key: 'milk',
    matchTokens: ['milk'],
    displayName: 'Toned Milk',
    unit: 'L',
    kcalPerUnit: 600,
    proteinPerUnitG: 32,
    defaultUnitPrice: 52,
    maxMonthlyUnits: 30,
    minMonthlyUnits: 10,
  },
  {
    key: 'soya',
    matchTokens: ['soya', 'soy'],
    displayName: 'Soya Chunks',
    unit: 'kg',
    kcalPerUnit: 3450,
    proteinPerUnitG: 520,
    defaultUnitPrice: 130,
    maxMonthlyUnits: 3.5,
    minMonthlyUnits: 0.5,
  },
  {
    key: 'peanuts',
    matchTokens: ['peanut'],
    displayName: 'Raw Peanuts',
    unit: 'kg',
    kcalPerUnit: 5670,
    proteinPerUnitG: 258,
    defaultUnitPrice: 130,
    maxMonthlyUnits: 3.0,
    minMonthlyUnits: 0.5,
  },
  {
    key: 'chicken',
    matchTokens: ['chicken'],
    displayName: 'Chicken Breast',
    unit: 'kg',
    kcalPerUnit: 1650,
    proteinPerUnitG: 310,
    defaultUnitPrice: 260,
    maxMonthlyUnits: 6.0,
    minMonthlyUnits: 0,
  },
  {
    key: 'whey',
    matchTokens: ['whey', 'protein powder'],
    displayName: 'Whey Protein',
    unit: 'kg',
    kcalPerUnit: 3800,
    proteinPerUnitG: 750,
    defaultUnitPrice: 1900,
    maxMonthlyUnits: 2.0,
    minMonthlyUnits: 0,
  },
  {
    key: 'bananas',
    matchTokens: ['banana'],
    displayName: 'Bananas',
    unit: 'pcs',
    kcalPerUnit: 105,
    proteinPerUnitG: 1.3,
    defaultUnitPrice: 5.5,
    maxMonthlyUnits: 120,
    minMonthlyUnits: 30,
  },
  {
    key: 'oats',
    matchTokens: ['oat'],
    displayName: 'Rolled Oats',
    unit: 'kg',
    kcalPerUnit: 3890,
    proteinPerUnitG: 169,
    defaultUnitPrice: 180,
    maxMonthlyUnits: 4.0,
    minMonthlyUnits: 1.0,
  },
  {
    key: 'paneer',
    matchTokens: ['paneer', 'cottage cheese'],
    displayName: 'Paneer',
    unit: 'kg',
    kcalPerUnit: 2650,
    proteinPerUnitG: 180,
    defaultUnitPrice: 380,
    maxMonthlyUnits: 4.0,
    minMonthlyUnits: 0,
  },
];

function matchStapleProfile(itemName: string): StapleFoodProfile | null {
  const lower = itemName.toLowerCase();
  return STAPLE_CATALOG.find((s) => s.matchTokens.some((tok) => lower.includes(tok))) ?? null;
}

export interface BudgetSubstitutionDelta {
  name: string;
  prevQty: number;
  nextQty: number;
  unit: string;
  unitPrice: number;
}

export interface BudgetFeasibilityReport {
  updatedItems: BudgetItem[];
  substitutions: BudgetSubstitutionDelta[];
  foodSpendMonthly: number;
  totalMonthlySpend: number;
  availableFoodBudget: number;
  minFeasibleFoodBudget: number;
  minFeasibleMonthlyBudget: number;
  shortfallAmount: number;
  hasShortfall: boolean;
  estimatedDailyProteinFromExtrasG: number;
  estimatedDailyKcalFromExtras: number;
  explanation: string;
}

export function evaluateAndOptimizeBudgetForMacros(params: {
  budgetSettings: BudgetSettings;
  budgetItems: BudgetItem[];
  targetProteinG: number;
  targetKcal: number;
}): BudgetFeasibilityReport {
  const { budgetSettings, budgetItems, targetProteinG } = params;
  const activeItems = budgetItems.filter((i) => i.is_active).map((i) => ({ ...i }));
  const gymFee = Math.max(0, Number(budgetSettings.gym_monthly_fee || 0));
  const targetBudget = Math.max(0, Number(budgetSettings.target_monthly_budget || 0));
  const availableFoodBudget = Math.max(0, targetBudget - gymFee);

  const computeTotals = (items: BudgetItem[]) => {
    let foodCost = 0;
    let monthlyProteinG = 0;
    let monthlyKcal = 0;

    for (const item of items) {
      const qty = Math.max(0, Number(item.qty_per_month || 0));
      const price = Math.max(0, Number(item.unit_price || 0));
      foodCost += qty * price;
      const profile = matchStapleProfile(item.name);
      if (profile) {
        monthlyProteinG += qty * profile.proteinPerUnitG;
        monthlyKcal += qty * profile.kcalPerUnit;
      } else if (item.notes) {
        const proMatch = item.notes.match(/(\d+(?:\.\d+)?)\s*g\s*protein\/day/i);
        if (proMatch) monthlyProteinG += Number(proMatch[1]) * 30;
      }
    }

    return {
      foodCost: Math.round(foodCost * 100) / 100,
      dailyProteinG: Math.round((monthlyProteinG / 30) * 10) / 10,
      dailyKcal: Math.round(monthlyKcal / 30),
    };
  };

  // Ledger covers supplemental/protein staples; baseline rice/roti/dal/oats cover ~30g base protein unless user tracks all foods
  const requiredDailyExtrasProteinG = Math.max(60, Math.round(targetProteinG * 0.72));
  const originalTotals = computeTotals(activeItems);

  // Build cheapest protein-per-currency substitution plan if current food spend exceeds budget OR daily protein < required
  const workingItems = activeItems.map((i) => ({ ...i }));
  const substitutions: BudgetSubstitutionDelta[] = [];

  if (originalTotals.foodCost > availableFoodBudget && workingItems.length > 0) {
    // Rank active items by cost per gram of protein (highest cost-per-g trimmed first)
    const rankedToTrim = workingItems
      .map((item, idx) => {
        const profile = matchStapleProfile(item.name);
        const proPerUnit = profile?.proteinPerUnitG ?? 1;
        const costPerGramPro = proPerUnit > 0 ? item.unit_price / proPerUnit : Infinity;
        return { idx, item, profile, costPerGramPro };
      })
      .sort((a, b) => b.costPerGramPro - a.costPerGramPro);

    // Increase cheapest protein-dense staples (Soya Chunks, Eggs, Peanuts) only when replacing expensive cuts
    const trimCandidate = rankedToTrim.find(
      (x) =>
        (x.profile?.key === 'chicken' || x.profile?.key === 'whey' || x.profile?.key === 'paneer') &&
        x.item.qty_per_month > (x.profile?.minMonthlyUnits ?? 0)
    );

    if (trimCandidate) {
      const prevQty = trimCandidate.item.qty_per_month;
      const trimRatio = availableFoodBudget < originalTotals.foodCost * 0.85 ? 0.4 : 0.6;
      const nextQty = Math.max(
        trimCandidate.profile?.minMonthlyUnits ?? 0,
        Math.round(prevQty * trimRatio * 10) / 10
      );
      const removedProteinMonthly =
        (prevQty - nextQty) * (trimCandidate.profile?.proteinPerUnitG ?? 0);
      workingItems[trimCandidate.idx] = { ...trimCandidate.item, qty_per_month: nextQty };

      // Replace lost protein using soya chunks first, then eggs
      let remainingPro = removedProteinMonthly;
      const soyaIdx = workingItems.findIndex((i) => matchStapleProfile(i.name)?.key === 'soya');
      if (soyaIdx >= 0 && remainingPro > 0) {
        const sItem = workingItems[soyaIdx];
        const addKg = Math.min(1.5, Math.round((remainingPro / 520) * 10) / 10);
        if (addKg > 0) {
          workingItems[soyaIdx] = {
            ...sItem,
            qty_per_month: Math.round((sItem.qty_per_month + addKg) * 10) / 10,
          };
          remainingPro -= addKg * 520;
        }
      }

      const eggIdx = workingItems.findIndex((i) => matchStapleProfile(i.name)?.key === 'eggs');
      if (eggIdx >= 0 && remainingPro > 12) {
        const eItem = workingItems[eggIdx];
        const addEggs = Math.min(60, Math.ceil(remainingPro / 6));
        workingItems[eggIdx] = {
          ...eItem,
          qty_per_month: eItem.qty_per_month + addEggs,
        };
      }
    }

    for (let i = 0; i < workingItems.length; i += 1) {
      if (workingItems[i].qty_per_month !== activeItems[i].qty_per_month) {
        substitutions.push({
          name: workingItems[i].name,
          prevQty: activeItems[i].qty_per_month,
          nextQty: workingItems[i].qty_per_month,
          unit: workingItems[i].unit,
          unitPrice: workingItems[i].unit_price,
        });
      }
    }
  }

  const nextTotals = computeTotals(workingItems);

  // Compute deterministic minimum feasible monthly food budget to satisfy requiredDailyExtrasProteinG
  // Using cheapest active/catalog protein items at user's unit prices
  const eggItem = workingItems.find((i) => matchStapleProfile(i.name)?.key === 'eggs');
  const soyaItem = workingItems.find((i) => matchStapleProfile(i.name)?.key === 'soya');
  const milkItem = workingItems.find((i) => matchStapleProfile(i.name)?.key === 'milk');
  const peanutItem = workingItems.find((i) => matchStapleProfile(i.name)?.key === 'peanuts');

  const soyaPrice = soyaItem?.unit_price ?? 130; // ₹130 / kg = ₹0.25/g protein
  const eggPrice = eggItem?.unit_price ?? 6.5; // ₹6.5 / 6g = ₹1.08/g protein
  const peanutPrice = peanutItem?.unit_price ?? 130; // ₹130 / 258g = ₹0.50/g
  const milkPrice = milkItem?.unit_price ?? 52; // ₹52 / 32g = ₹1.62/g

  // Realistic minimal macro-preserving monthly mix: max 2.5kg soya + 90 eggs + 1.5kg peanuts + 10L milk scaled down/up cleanly
  const mixCostMonthly =
    Math.round(
      ((2.5 * soyaPrice + 90 * eggPrice + 1.2 * peanutPrice + 10 * milkPrice) *
        (requiredDailyExtrasProteinG / 90)) *
        100
    ) / 100;

  const minFeasibleFoodBudget = Math.min(nextTotals.foodCost, mixCostMonthly);
  const effectiveRequiredFood = Math.max(minFeasibleFoodBudget, mixCostMonthly);
  const minFeasibleMonthlyBudget = Math.round((effectiveRequiredFood + gymFee) * 100) / 100;
  const shortfallAmount =
    availableFoodBudget < effectiveRequiredFood
      ? Math.round((effectiveRequiredFood - availableFoodBudget) * 100) / 100
      : 0;
  const hasShortfall = shortfallAmount > 0;

  const explanation = hasShortfall
    ? `Food budget left after gym (${availableFoodBudget}) cannot hit ${requiredDailyExtrasProteinG}g daily ledger protein; minimum feasible total budget is ${minFeasibleMonthlyBudget} (shortfall ${shortfallAmount}).`
    : substitutions.length > 0
      ? `Substituted ${substitutions.map((s) => `${s.name} ${s.prevQty}→${s.nextQty} ${s.unit}`).join(', ')} to protect ${targetProteinG}g protein within budget.`
      : `Monthly food budget covers ${targetProteinG}g daily protein target cleanly.`;

  return {
    updatedItems: workingItems,
    substitutions,
    foodSpendMonthly: nextTotals.foodCost,
    totalMonthlySpend: Math.round((nextTotals.foodCost + gymFee) * 100) / 100,
    availableFoodBudget: Math.round(availableFoodBudget * 100) / 100,
    minFeasibleFoodBudget: Math.round(effectiveRequiredFood * 100) / 100,
    minFeasibleMonthlyBudget,
    shortfallAmount,
    hasShortfall,
    estimatedDailyProteinFromExtrasG: nextTotals.dailyProteinG,
    estimatedDailyKcalFromExtras: nextTotals.dailyKcal,
    explanation,
  };
}

export interface RegeneratedPlanResult {
  nextCalories: number;
  nextProteinG: number;
  nextWeeklyRateKg: number;
  formulaTdee: number;
  clampWarnings: string[];
  budgetReport: BudgetFeasibilityReport;
  workoutDays: WorkoutDay[];
  workoutExercises: WorkoutExercise[];
  periodizationNotes: string[];
  summary: string;
  bullets: string[];
}

export function regenerateAthletePlan(params: {
  userId: string;
  biometrics: AthleteBiometrics;
  previousCalories?: number | null;
  previousProteinG?: number | null;
  budgetSettings: BudgetSettings;
  budgetItems: BudgetItem[];
  availableEquipment?: string[] | null;
  referenceSplit?: string | null;
  weightUnit?: WeightUnit;
  defaultIncrementKg?: number;
  existingWorkoutDays?: WorkoutDay[];
  existingWorkoutExercises?: WorkoutExercise[];
  triggerSource: string;
}): RegeneratedPlanResult {
  const {
    userId,
    biometrics,
    previousCalories,
    previousProteinG,
    budgetSettings,
    budgetItems,
    availableEquipment,
    referenceSplit,
    weightUnit = 'kg',
    defaultIncrementKg = 2.5,
    existingWorkoutDays = [],
    existingWorkoutExercises = [],
    triggerSource,
  } = params;

  const clampWarnings: string[] = [];

  // 1. Clamp weekly rate safely
  let safeRate = Number(biometrics.weekly_rate_kg ?? 0.25);
  if (safeRate > SAFETY_LIMITS.MAX_WEEKLY_GAIN_KG) {
    clampWarnings.push(
      `Weekly rate +${safeRate} kg/wk exceeded +${SAFETY_LIMITS.MAX_WEEKLY_GAIN_KG} kg/wk cap — clamped to avoid excess fat gain.`
    );
    safeRate = SAFETY_LIMITS.MAX_WEEKLY_GAIN_KG;
  } else if (safeRate < SAFETY_LIMITS.MIN_WEEKLY_LOSS_KG) {
    clampWarnings.push(
      `Weekly loss rate ${safeRate} kg/wk exceeded ${SAFETY_LIMITS.MIN_WEEKLY_LOSS_KG} kg/wk limit — clamped to preserve lean mass.`
    );
    safeRate = SAFETY_LIMITS.MIN_WEEKLY_LOSS_KG;
  }

  // 2. Deterministic calories & protein
  const weightKg = Number(biometrics.weight_kg || 0);
  const heightCm = Number(biometrics.height_cm || 0);
  const ageYears = Number(biometrics.age_years || 0);
  const bodyFatPct =
    typeof biometrics.body_fat_pct === 'number' && biometrics.body_fat_pct >= 3 && biometrics.body_fat_pct <= 70
      ? biometrics.body_fat_pct
      : null;

  let rawCalories = Number(biometrics.daily_calorie_target || 2850);
  let rawProteinG = Number(biometrics.daily_protein_target_g || 125);
  let formulaTdee = 2400;

  if (weightKg > 0 && heightCm > 0 && ageYears > 0) {
    const computed = computeMetabolicTargets({
      weightKg,
      heightCm,
      ageYears,
      sex: biometrics.sex ?? 'unspecified',
      activityLevel: biometrics.activity_level ?? 'moderately_active',
      goalPhase: biometrics.goal_phase,
      weeklyRateKg: safeRate,
    });
    formulaTdee = computed.tdee;
    rawCalories = computed.recommendedCalories;
    rawProteinG = computed.proteinTargetG;

    // Katch-McArdle lean-mass refinement when body fat % is provided
    if (bodyFatPct !== null) {
      const leanMassKg = weightKg * (1 - bodyFatPct / 100);
      const kmBmr = Math.round(370 + 21.6 * leanMassKg);
      const actMult =
        computed.bmr > 0 ? computed.tdee / computed.bmr : 1.55;
      formulaTdee = Math.round(kmBmr * actMult);
      rawCalories = Math.round(formulaTdee + (safeRate * 7700) / 7);
      const lbmProtein = Math.round(
        leanMassKg * (biometrics.goal_phase === 'cut' ? 2.5 : 2.2)
      );
      rawProteinG = Math.max(95, Math.min(260, lbmProtein));
    }
  } else if (weightKg > 0) {
    rawProteinG = Math.max(95, Math.min(240, Math.round(weightKg * 2.0)));
  }

  // 3. Enforce max single-regeneration step delta (when adapting from valid prior target > 0)
  let nextCalories = rawCalories;
  if (typeof previousCalories === 'number' && previousCalories >= 1200) {
    const diff = nextCalories - previousCalories;
    if (Math.abs(diff) > SAFETY_LIMITS.MAX_KCAL_STEP_PER_REGEN) {
      const clamped =
        previousCalories +
        Math.sign(diff) * SAFETY_LIMITS.MAX_KCAL_STEP_PER_REGEN;
      clampWarnings.push(
        `Calorie step capped at ±${SAFETY_LIMITS.MAX_KCAL_STEP_PER_REGEN} kcal (${previousCalories}→${clamped} instead of ${nextCalories}) for metabolic stability.`
      );
      nextCalories = clamped;
    }
  }

  let nextProteinG = rawProteinG;
  if (typeof previousProteinG === 'number' && previousProteinG >= 60) {
    const proDiff = nextProteinG - previousProteinG;
    if (Math.abs(proDiff) > SAFETY_LIMITS.MAX_PROTEIN_STEP_PER_REGEN) {
      const clampedPro =
        previousProteinG +
        Math.sign(proDiff) * SAFETY_LIMITS.MAX_PROTEIN_STEP_PER_REGEN;
      clampWarnings.push(
        `Protein jump capped at ±${SAFETY_LIMITS.MAX_PROTEIN_STEP_PER_REGEN}g (${previousProteinG}→${clampedPro}g) in one update.`
      );
      nextProteinG = clampedPro;
    }
  }

  // 4. Enforce minimum calorie floor
  const minFloor =
    biometrics.sex === 'female'
      ? SAFETY_LIMITS.MIN_CALORIE_FLOOR_FEMALE
      : biometrics.sex === 'male'
        ? SAFETY_LIMITS.MIN_CALORIE_FLOOR_MALE
        : SAFETY_LIMITS.MIN_CALORIE_FLOOR_UNSPECIFIED;

  if (nextCalories < minFloor) {
    clampWarnings.push(
      `Computed ${nextCalories} kcal fell below ${minFloor} kcal safety floor — raised to ${minFloor} kcal.`
    );
    nextCalories = minFloor;
  }

  // 5. Budget feasibility & deterministic substitutions
  const budgetReport = evaluateAndOptimizeBudgetForMacros({
    budgetSettings,
    budgetItems,
    targetProteinG: nextProteinG,
    targetKcal: nextCalories,
  });

  // 6. Rebuild balanced 4-quality workout split
  const training = buildBalancedTrainingPlan({
    userId,
    availableEquipment,
    referenceSplit,
    goalPhase: biometrics.goal_phase,
    weightUnit,
    defaultIncrementKg,
    existingDays: existingWorkoutDays,
    existingExercises: existingWorkoutExercises,
  });

  const bullets: string[] = [
    `Targets: ${nextCalories} kcal / ${nextProteinG}g protein (${safeRate >= 0 ? '+' : ''}${safeRate} kg/wk pace).`,
  ];
  if (budgetReport.substitutions.length > 0) {
    bullets.push(`Food Ledger: ${budgetReport.explanation}`);
  } else if (budgetReport.hasShortfall) {
    bullets.push(`Budget Alert: ${budgetReport.explanation}`);
  }
  bullets.push(
    `Training Split: ${training.workoutDays.filter((d) => d.session_type === 'lifting' || d.session_type === 'athletic').length} active days (Power → Strength → Hypertrophy + Mobility prep).`
  );
  if (clampWarnings.length > 0) {
    bullets.push(`Guardrail: ${clampWarnings[0]}`);
  }

  return {
    nextCalories,
    nextProteinG,
    nextWeeklyRateKg: safeRate,
    formulaTdee,
    clampWarnings,
    budgetReport,
    workoutDays: training.workoutDays,
    workoutExercises: training.workoutExercises,
    periodizationNotes: training.periodizationNotes,
    summary: `Auto-regenerated plan on ${triggerSource} update → ${nextCalories} kcal / ${nextProteinG}g P`,
    bullets,
  };
}
