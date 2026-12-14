import { describe, expect, it } from 'vitest';
import {
  evaluateAndOptimizeBudgetForMacros,
  regenerateAthletePlan,
  SAFETY_LIMITS,
} from '@/lib/plan-regeneration';
import {
  buildBalancedTrainingPlan,
  buildSessionPrepAndCooldown,
  orderExercisesByQuality,
} from '@/lib/training-engine';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';

describe('Item 1: Deterministic Auto-Regeneration & Safety Guardrails', () => {
  it('enforces minimum calorie floor, weekly rate cap, and max step delta with explanations', () => {
    const base = createDefaultSnapshot('test-user');
    const result = regenerateAthletePlan({
      userId: 'test-user',
      biometrics: {
        ...base.biometrics[0],
        sex: 'male',
        age_years: 24,
        height_cm: 165,
        weight_kg: 58,
        body_fat_pct: 18,
        goal_phase: 'cut',
        activity_level: 'sedentary',
        weekly_rate_kg: -1.8,
        daily_calorie_target: 1400,
        daily_protein_target_g: 130,
      },
      previousCalories: 2600,
      previousProteinG: 120,
      budgetSettings: base.budgetSettings,
      budgetItems: base.budgetItems,
      triggerSource: 'biometrics',
    });

    expect(result.nextWeeklyRateKg).toBe(SAFETY_LIMITS.MIN_WEEKLY_LOSS_KG);
    expect(result.nextCalories).toBeGreaterThanOrEqual(SAFETY_LIMITS.MIN_CALORIE_FLOOR_MALE);
    expect(result.nextCalories).toBeGreaterThanOrEqual(2600 - SAFETY_LIMITS.MAX_KCAL_STEP_PER_REGEN);
    expect(result.clampWarnings.length).toBeGreaterThanOrEqual(2);
  });

  it('automatically substitutes costly protein for cheaper sources AND reports shortfall when budget is too low', () => {
    const base = createDefaultSnapshot('test-user');

    // Moderately tight budget: substitutes chicken down -> soya/eggs up
    const reducedBudget = evaluateAndOptimizeBudgetForMacros({
      budgetSettings: {
        ...base.budgetSettings,
        target_monthly_budget: 4100,
        gym_monthly_fee: 1350,
      },
      budgetItems: base.budgetItems,
      targetProteinG: 130,
      targetKcal: 2800,
    });
    expect(reducedBudget.substitutions.length).toBeGreaterThan(0);

    // Extremely low budget: must explicitly report shortfall + minimum feasible budget
    const impossibleBudget = evaluateAndOptimizeBudgetForMacros({
      budgetSettings: {
        ...base.budgetSettings,
        target_monthly_budget: 2000,
        gym_monthly_fee: 1350,
      },
      budgetItems: base.budgetItems,
      targetProteinG: 140,
      targetKcal: 2900,
    });
    expect(impossibleBudget.hasShortfall).toBe(true);
    expect(impossibleBudget.shortfallAmount).toBeGreaterThan(0);
    expect(impossibleBudget.minFeasibleMonthlyBudget).toBeGreaterThan(2000);
  });
});

describe('Items 3 & 4: Warm-Up/Mobility & 4-Quality Training Engine', () => {
  it('orders explosive/power work FIRST, heavy strength SECOND, hypertrophy THIRD', () => {
    const ordered = orderExercisesByQuality([
      { name: 'DB Lateral Raises', quality: 'hypertrophy' as const, sort_order: 1 },
      { name: 'Barbell Squat', quality: 'strength' as const, sort_order: 2 },
      { name: 'Box Jumps', quality: 'power' as const, sort_order: 3 },
    ]);
    expect(ordered.map((x) => x.quality)).toEqual(['power', 'strength', 'hypertrophy']);
  });

  it('filters equipment, respects reference split, avoids same-muscle consecutive stack, and adds warm-up/cooldown', () => {
    const plan = buildBalancedTrainingPlan({
      userId: 'test-user',
      availableEquipment: ['dumbbells', 'kettlebell', 'plyo_box'],
      referenceSplit: 'Mon: Upper Push\nTue: Lower Squat\nThu: Upper Pull\nFri: Lower Hinge',
      goalPhase: 'lean_bulk',
    });

    const activeDays = plan.workoutDays.filter(
      (d) => d.session_type === 'lifting' || d.session_type === 'athletic'
    );
    expect(activeDays.length).toBeGreaterThanOrEqual(4);

    // No barbell exercises selected when barbell is excluded from availableEquipment
    expect(
      plan.workoutExercises.some((e) => e.name.toLowerCase().includes('barbell'))
    ).toBe(false);

    // Every active day has pre-session warm-up/potentiation & cooldown
    for (const day of activeDays) {
      expect((day.warmup_blocks ?? []).length).toBeGreaterThanOrEqual(3);
      expect(day.warmup_blocks?.some((w) => w.kind === 'ramp_up')).toBe(true);
      expect((day.cooldown_blocks ?? []).length).toBeGreaterThanOrEqual(1);

      const exForDay = plan.workoutExercises
        .filter((e) => e.workout_day_id === day.id)
        .sort((a, b) => a.sort_order - b.sort_order);
      expect(exForDay[0]?.quality).toBe('power');
    }

    // Direct prep helper check for Lower vs Upper focus
    const prepLower = buildSessionPrepAndCooldown(
      { day_of_week: 2, session_name: 'Lower Squat', session_type: 'lifting' },
      plan.workoutExercises
    );
    expect(prepLower.warmup.some((w) => w.name.toLowerCase().includes('ankle') || w.name.toLowerCase().includes('hip'))).toBe(true);
  });
});

import {
  UpdateWorkoutPlanArgsSchema,
  buildProposedActionFromToolCall,
  normalizeUpdateWorkoutPlanArgs,
} from '../../src/lib/gemini/tools';
import {
  buildCoachSystemPrompt,
  sanitizeCoachReplyText,
} from '../../src/lib/gemini/system-prompt';

describe('AI Coach Live Workout Plan Tooling', () => {
  it('validates update_workout_plan args and builds a live Confirm-First proposal', () => {
    const args = {
      reason: 'Swap Bench Press to Incline Barbell Bench Press on Monday',
      day_of_week: 1,
      changes: [
        {
          action: 'swap',
          day_of_week: 1,
          name: 'Bench Press',
          new_name: 'Incline Barbell Bench Press',
          quality: 'strength',
        },
      ],
    };
    const parsed = UpdateWorkoutPlanArgsSchema.parse(args);
    expect(parsed.changes?.[0]?.new_name).toBe('Incline Barbell Bench Press');
    const proposal = buildProposedActionFromToolCall('update_workout_plan', args, {});
    expect(proposal.tool_name).toBe('update_workout_plan');
    expect(proposal.title).toBe('Update Workout Program');
  });

  it('strips fenced/raw JSON and JSON-file phrasing while enforcing UI-only summaries', () => {
    const prompt = buildCoachSystemPrompt({ workoutDays: [] });
    expect(prompt).toContain('NEVER output JSON');
    const cleaned = sanitizeCoachReplyText(
      'Updated Workout Lab.\n```json\n{"workout_days":[{"day_of_week":1}]}\n```\n- Swapped Bench Press to Incline Barbell Bench Press in the json file.'
    );
    expect(cleaned).not.toContain('workout_days');
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toMatch(/json file/i);
    expect(cleaned).toContain('Swapped Bench Press to Incline Barbell Bench Press in your app tabs.');
  });

  it('normalizes natural Gemini workout payloads (0 increment Box Jumps, synonym session/quality, empty days)', () => {
    const raw = {
      day_of_week: 'Monday',
      days: [],
      changes: [
        {
          action: 'swap',
          day_of_week: 'Monday',
          name: 'Lateral Raises',
          new_name: 'Box Jumps',
          quality: 'explosive',
          target_sets: 3.0,
          rep_min: 5,
          rep_max: 6,
          custom_increment_kg: 0,
        },
        {
          action: 'add',
          name: 'Landmine Press',
          quality: 'compound',
          target_sets: 3,
          rep_min: 8,
          rep_max: 10,
        },
      ],
      reason: 'Replace isolation with Box Jumps and Landmine Press',
    };
    const normalized = normalizeUpdateWorkoutPlanArgs(raw as unknown as Record<string, unknown>);
    const parsed = UpdateWorkoutPlanArgsSchema.parse(normalized);
    expect(parsed.day_of_week).toBe(1);
    expect(parsed.days).toBeUndefined();
    expect(parsed.changes?.[0]?.custom_increment_kg).toBeNull();
    expect(parsed.changes?.[0]?.quality).toBe('power');
    expect(parsed.changes?.[1]?.quality).toBe('strength');
  });
});
