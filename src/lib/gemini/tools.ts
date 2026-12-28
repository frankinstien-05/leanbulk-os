import { Type, type FunctionDeclaration } from '@google/genai';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { EquipmentDaySchema } from './equipment-vision';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';
import { buildSessionPrepAndCooldown, inferExerciseQuality, orderExercisesByQuality } from '@/lib/training-engine';
import {
  applyAndValidateWorkoutPlanUpdate,
  classifyTrackedMuscle,
  type NormalizedUpdateWorkoutPlanArgs,
} from '@/lib/workout-plan-validator';
import type { ProposedCoachAction, WorkoutDay, WorkoutExercise } from '@/lib/types';

export const READ_ONLY_TOOLS = new Set([
  'get_recent_checkins',
  'get_workout_progression',
  'get_budget_breakdown',
  'get_biometrics_history',
]);

export const COACH_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_recent_checkins',
    description: 'Fetch recent daily habit check-ins, XP, and day ranks.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        days: { type: Type.INTEGER, description: 'Number of days (1..30)' },
      },
      required: ['days'],
    },
  },
  {
    name: 'get_workout_progression',
    description: 'Fetch recent workout exercises, working weights, and overload increments.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        exercise_name: { type: Type.STRING },
      },
    },
  },
  {
    name: 'get_budget_breakdown',
    description: 'Fetch monthly food extras, gym fee, hard cap, and remaining buffer.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_biometrics_history',
    description: 'Fetch recent athlete biometric checkpoints (weight, height, waist, chest, arms).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.INTEGER },
      },
    },
  },
  {
    name: 'adjust_nutrition_targets',
    description: 'Update daily calorie and protein targets based on weight trajectory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        daily_calorie_target: { type: Type.INTEGER },
        daily_protein_target_g: { type: Type.INTEGER },
        reason: { type: Type.STRING },
      },
      required: ['daily_calorie_target', 'daily_protein_target_g', 'reason'],
    },
  },
  {
    name: 'update_budget_plan',
    description: 'Swap or adjust monthly food extra items to stay within budget while hitting protein.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        changes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: 'add | update | remove' },
              name: { type: Type.STRING },
              qty_per_month: { type: Type.NUMBER },
              unit_price: { type: Type.NUMBER },
              unit: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: ['action', 'name'],
          },
        },
        reason: { type: Type.STRING },
      },
      required: ['changes', 'reason'],
    },
  },
  {
    name: 'log_extra_food',
    description: 'Log an ad-hoc meal or snack into today nutrition totals.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              quantity: { type: Type.STRING },
              kcal: { type: Type.NUMBER },
              protein_g: { type: Type.NUMBER },
              carbs_g: { type: Type.NUMBER },
              fat_g: { type: Type.NUMBER },
            },
            required: ['name', 'quantity', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
          },
        },
        log_date: { type: Type.STRING },
      },
      required: ['items'],
    },
  },
  {
    name: 'manage_gear_or_supplement',
    description: 'Promote Creatine or gear item to Must list or mark owned.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'promote_to_must | mark_owned | add' },
        name: { type: Type.STRING },
        rationale: { type: Type.STRING },
      },
      required: ['action', 'name'],
    },
  },
  {
    name: 'update_biometrics_stat',
    description: 'Log a new biometric weight or tape measurement via voice or chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        weight_kg: { type: Type.NUMBER },
        waist_cm: { type: Type.NUMBER },
        chest_cm: { type: Type.NUMBER },
        arms_cm: { type: Type.NUMBER },
      },
    },
  },
  {
    name: 'update_coach_memory',
    description:
      'Save or replace persistent athlete context (injuries, schedule constraints, food dislikes) so the Coach remembers across sessions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        memory_note: {
          type: Type.STRING,
          description: 'Concise factual note about injury, schedule, or dietary preference/dislike.',
        },
        mode: {
          type: Type.STRING,
          description: 'append | replace',
        },
      },
      required: ['memory_note', 'mode'],
    },
  },
  {
    name: 'apply_deload_week',
    description:
      'Temporarily reduce active working lift weights by 5-20% for a recovery deload week.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reduction_pct: {
          type: Type.NUMBER,
          description: 'Percentage reduction between 5 and 20 (e.g. 10 for -10%).',
        },
        reason: {
          type: Type.STRING,
          description: 'Fatigue, RPE, or stall reason for triggering the deload.',
        },
      },
      required: ['reduction_pct', 'reason'],
    },
  },
  {
    name: 'update_workout_plan',
    description:
      'Replace the weekly split (operation_mode="replace_split") OR surgically patch specific exercises/days (operation_mode="patch_split"). All rules (5-8 exercises/day, 10-16 hard sets/muscle/week over 2+ sessions, <=10 sets/muscle/session, no duplicates, rep ranges, rest_seconds, target_rir 1-3, progression_rule) are strictly validated in server code before approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation_mode: {
          type: Type.STRING,
          description:
            'Use "replace_split" when creating a full new 2-6 day split (clears non-training days to rest); use "patch_split" when swapping one exercise, adding arm volume, or shortening a single day.',
        },
        training_days_per_week: {
          type: Type.INTEGER,
          description: 'Number of active lifting/training days per week (2..6) when replacing split.',
        },
        session_length_minutes: {
          type: Type.INTEGER,
          description: 'Target session duration cap in minutes (e.g., 35, 45, 60, 75).',
        },
        injuries: {
          type: Type.STRING,
          description: 'Reported injury constraints or "none".',
        },
        day_of_week: {
          type: Type.INTEGER,
          description: 'Optional target weekday (0=Sun..6=Sat) when editing specific exercises.',
        },
        changes: {
          type: Type.ARRAY,
          description: 'Surgical per-exercise changes (add, update, swap, remove) for patch_split.',
          items: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: 'add | update | swap | remove' },
              name: { type: Type.STRING, description: 'Existing exercise name (or new exercise for add)' },
              new_name: { type: Type.STRING, description: 'Replacement name when action is swap' },
              quality: { type: Type.STRING, description: 'power | strength | hypertrophy | mobility' },
              target_sets: { type: Type.INTEGER },
              rep_min: { type: Type.INTEGER },
              rep_max: { type: Type.INTEGER },
              rep_unit: { type: Type.STRING },
              custom_increment_kg: { type: Type.NUMBER },
              current_working_weight_kg: { type: Type.NUMBER },
              rest_seconds: { type: Type.INTEGER },
              target_rir: { type: Type.STRING, description: 'Effort e.g. "1-2 RIR" or "2-3 RIR"' },
              progression_rule: { type: Type.STRING, description: 'Rule for adding weight or reps over time' },
              form_cue: { type: Type.STRING },
              day_of_week: { type: Type.INTEGER },
            },
            required: ['action', 'name'],
          },
        },
        days: {
          type: Type.ARRAY,
          description: 'Training days to build or replace. Include ALL 2-6 training days for replace_split.',
          items: {
            type: Type.OBJECT,
            properties: {
              day_of_week: { type: Type.INTEGER },
              session_name: { type: Type.STRING },
              session_type: { type: Type.STRING, description: 'lifting | athletic | active_rest | full_rest' },
              notes: { type: Type.STRING },
              exercises: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    quality: { type: Type.STRING, description: 'power | strength | hypertrophy | mobility' },
                    target_sets: { type: Type.INTEGER },
                    rep_min: { type: Type.INTEGER },
                    rep_max: { type: Type.INTEGER },
                    custom_increment_kg: { type: Type.NUMBER },
                    current_working_weight_kg: { type: Type.NUMBER },
                    rest_seconds: { type: Type.INTEGER },
                    target_rir: { type: Type.STRING, description: '1-2 RIR or 2-3 RIR' },
                    progression_rule: { type: Type.STRING, description: 'Double progression rule' },
                  },
                  required: ['name', 'target_sets', 'rep_min', 'rep_max', 'rest_seconds', 'target_rir', 'progression_rule'],
                },
              },
            },
            required: ['day_of_week', 'session_name', 'session_type', 'exercises'],
          },
        },
        reason: { type: Type.STRING },
      },
      required: ['reason'],
    },
  },
];

export const AdjustNutritionArgsSchema = z.object({
  daily_calorie_target: z.number().int().min(1200).max(6000),
  daily_protein_target_g: z.number().int().min(40).max(400),
  reason: z.string().min(2),
});

export const UpdateBudgetArgsSchema = z.object({
  changes: z.array(
    z.object({
      action: z.enum(['add', 'update', 'remove']),
      name: z.string().min(1),
      qty_per_month: z.number().min(0).max(1000).optional(),
      unit_price: z.number().min(0).max(100000).optional(),
      unit: z.string().optional(),
      notes: z.string().optional(),
    })
  ),
  reason: z.string().min(2),
});

export const UpdateBiometricsArgsSchema = z.object({
  weight_kg: z.number().min(25).max(300).optional(),
  waist_cm: z.number().min(40).max(200).optional(),
  chest_cm: z.number().min(50).max(200).optional(),
  arms_cm: z.number().min(15).max(80).optional(),
});

export const UpdateCoachMemoryArgsSchema = z.object({
  memory_note: z.string().min(2).max(600),
  mode: z.enum(['append', 'replace']).default('append'),
});

export const ApplyDeloadWeekArgsSchema = z.object({
  reduction_pct: z.number().min(5).max(20),
  reason: z.string().min(2).max(300),
});

export const ApplyEquipmentPlanArgsSchema = z.object({
  detectedEquipment: z.array(z.string().min(1)).min(1).max(24),
  coachSummary: z.string().min(2).max(1000).optional(),
  days: z.array(EquipmentDaySchema).min(1).max(7),
});

export const WorkoutChangeItemSchema = z.object({
  action: z.enum(['add', 'update', 'swap', 'remove']),
  name: z.string().min(1).max(120),
  new_name: z.string().min(1).max(120).optional(),
  quality: z.enum(['power', 'strength', 'hypertrophy', 'mobility']).optional(),
  target_sets: z.number().int().min(1).max(12).optional(),
  rep_min: z.number().int().min(1).max(120).optional(),
  rep_max: z.number().int().min(1).max(120).optional(),
  rep_unit: z.string().max(20).optional(),
  custom_increment_kg: z
    .number()
    .nullable()
    .optional()
    .transform((v) =>
      v == null || !Number.isFinite(v) || v <= 0 ? null : Math.min(50, Math.max(0.25, v))
    ),
  current_working_weight_kg: z.number().min(0).max(500).optional(),
  rest_seconds: z.number().int().min(15).max(600).optional(),
  target_rir: z.string().max(40).nullable().optional(),
  progression_rule: z.string().max(240).nullable().optional(),
  form_cue: z.string().max(240).optional(),
  day_of_week: z.number().int().min(0).max(6).optional(),
});

const ValidatedPlanDaySchema = EquipmentDaySchema.extend({
  exercises: z.array(
    EquipmentDaySchema.shape.exercises.element.extend({
      rest_seconds: z.number().int().min(15).max(600).optional(),
      target_rir: z.string().max(40).nullable().optional(),
      progression_rule: z.string().max(240).nullable().optional(),
    })
  ).max(10),
});

export const UpdateWorkoutPlanArgsSchema = z.object({
  operation_mode: z.enum(['replace_split', 'patch_split']).optional(),
  training_days_per_week: z.number().int().min(1).max(7).optional(),
  session_length_minutes: z.number().int().min(10).max(180).optional(),
  injuries: z.string().max(300).optional(),
  day_of_week: z.number().int().min(0).max(6).optional(),
  changes: z.array(WorkoutChangeItemSchema).optional(),
  days: z.array(ValidatedPlanDaySchema).min(1).max(7).optional(),
  reason: z.string().min(2).max(500),
});

function coerceDayOfWeek(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const rounded = Math.round(val);
    if (rounded === 7) return 0;
    if (rounded >= 0 && rounded <= 6) return rounded;
    return undefined;
  }
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    const map: Record<string, number> = {
      sun: 0, sunday: 0, '0': 0, '7': 0,
      mon: 1, monday: 1, '1': 1,
      tue: 2, tues: 2, tuesday: 2, '2': 2,
      wed: 3, wednesday: 3, '3': 3,
      thu: 4, thur: 4, thurs: 4, thursday: 4, '4': 4,
      fri: 5, friday: 5, '5': 5,
      sat: 6, saturday: 6, '6': 6,
    };
    if (s in map) return map[s];
  }
  return undefined;
}

function coerceSessionType(
  val: unknown,
  sessionName = ''
): 'lifting' | 'athletic' | 'active_rest' | 'full_rest' {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (s === 'lifting' || s === 'athletic' || s === 'active_rest' || s === 'full_rest') {
    return s;
  }
  if (/full.?rest|off|rest.?day|budget/i.test(s) || /full\s*rest/i.test(sessionName)) {
    return 'full_rest';
  }
  if (/active.?rest|mobility|recovery|stretch|walk/i.test(s) || /active\s*rest/i.test(sessionName)) {
    return 'active_rest';
  }
  if (/athletic|power|explos|plyo|cond|sprint|speed/i.test(s) || /athletic|explosive/i.test(sessionName)) {
    return 'athletic';
  }
  return 'lifting';
}

function coerceExerciseQuality(
  val: unknown,
  name: string
): 'power' | 'strength' | 'hypertrophy' | 'mobility' {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (s === 'power' || s === 'strength' || s === 'hypertrophy' || s === 'mobility') {
    return s;
  }
  if (/power|explos|plyo|jump|throw|sprint|olympic|speed/i.test(s)) return 'power';
  if (/mobil|warm|stretch|prep|activation/i.test(s)) return 'mobility';
  if (/strength|heavy|compound|core/i.test(s)) return 'strength';
  if (/hypertrophy|aesthetic|iso|accessory|pump/i.test(s)) return 'hypertrophy';
  return inferExerciseQuality(name);
}

function coerceClampedInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function coerceIncrementKg(val: unknown): number | null {
  if (val == null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(50, Math.max(0.25, n));
}

export function normalizeUpdateWorkoutPlanArgs(raw: Record<string, unknown>): Record<string, unknown> {
  const dow = coerceDayOfWeek(raw.day_of_week);
  const rawChanges = Array.isArray(raw.changes) ? raw.changes : undefined;
  const changes = rawChanges
    ?.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((ch) => {
      const actionRaw = String(ch.action ?? 'update').trim().toLowerCase();
      const action =
        actionRaw === 'add' || actionRaw === 'swap' || actionRaw === 'remove' ? actionRaw : 'update';
      const name = String(ch.name ?? ch.exercise ?? ch.new_name ?? 'Exercise').trim().slice(0, 120);
      const newName =
        typeof ch.new_name === 'string' && ch.new_name.trim()
          ? ch.new_name.trim().slice(0, 120)
          : undefined;
      const repMin =
        ch.rep_min != null ? coerceClampedInt(ch.rep_min, 8, 1, 120) : undefined;
      const repMax =
        ch.rep_max != null
          ? Math.max(repMin ?? 1, coerceClampedInt(ch.rep_max, 12, 1, 120))
          : undefined;
      const chDow = coerceDayOfWeek(ch.day_of_week);
      return {
        action,
        name: name || 'Exercise',
        ...(newName ? { new_name: newName } : {}),
        quality: coerceExerciseQuality(ch.quality, newName ?? name),
        ...(ch.target_sets != null ? { target_sets: coerceClampedInt(ch.target_sets, 3, 1, 12) } : {}),
        ...(repMin != null ? { rep_min: repMin } : {}),
        ...(repMax != null ? { rep_max: repMax } : {}),
        ...(typeof ch.rep_unit === 'string' && ch.rep_unit.trim()
          ? { rep_unit: ch.rep_unit.trim().slice(0, 20) }
          : {}),
        ...(ch.custom_increment_kg !== undefined
          ? { custom_increment_kg: coerceIncrementKg(ch.custom_increment_kg) }
          : {}),
        ...(ch.current_working_weight_kg != null
          ? {
              current_working_weight_kg: Math.max(
                0,
                Math.min(500, Number(ch.current_working_weight_kg) || 0)
              ),
            }
          : {}),
        ...(ch.rest_seconds != null ? { rest_seconds: coerceClampedInt(ch.rest_seconds, 90, 15, 600) } : {}),
        ...(typeof ch.target_rir === 'string' && ch.target_rir.trim()
          ? { target_rir: ch.target_rir.trim().slice(0, 40) }
          : {}),
        ...(typeof ch.progression_rule === 'string' && ch.progression_rule.trim()
          ? { progression_rule: ch.progression_rule.trim().slice(0, 240) }
          : {}),
        ...(typeof ch.form_cue === 'string' && ch.form_cue.trim()
          ? { form_cue: ch.form_cue.trim().slice(0, 240) }
          : {}),
        ...(chDow !== undefined ? { day_of_week: chDow } : {}),
      };
    });

  const rawDays = Array.isArray(raw.days) ? raw.days : undefined;
  const days = rawDays
    ?.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((d) => {
      const dayNum = coerceDayOfWeek(d.day_of_week) ?? 1;
      const sessionName = String(d.session_name ?? `Day ${dayNum}`).trim().slice(0, 100) || `Day ${dayNum}`;
      const sessionType = coerceSessionType(d.session_type, sessionName);
      const rawEx = Array.isArray(d.exercises) ? d.exercises : [];
      const exercises = rawEx
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .slice(0, 10)
        .map((ex) => {
          const exName = String(ex.name ?? 'Exercise').trim().slice(0, 120) || 'Exercise';
          const repMin = coerceClampedInt(ex.rep_min, 8, 1, 120);
          const repMax = Math.max(repMin, coerceClampedInt(ex.rep_max, Math.max(repMin, 12), 1, 120));
          return {
            name: exName,
            quality: coerceExerciseQuality(ex.quality, exName),
            target_sets: coerceClampedInt(ex.target_sets, 3, 1, 12),
            rep_min: repMin,
            rep_max: repMax,
            custom_increment_kg: coerceIncrementKg(ex.custom_increment_kg),
            current_working_weight_kg: Math.max(
              0,
              Math.min(500, Number(ex.current_working_weight_kg) || 0)
            ),
            ...(ex.rest_seconds != null
              ? { rest_seconds: coerceClampedInt(ex.rest_seconds, 90, 15, 600) }
              : {}),
            ...(typeof ex.target_rir === 'string' && ex.target_rir.trim()
              ? { target_rir: ex.target_rir.trim().slice(0, 40) }
              : {}),
            ...(typeof ex.progression_rule === 'string' && ex.progression_rule.trim()
              ? { progression_rule: ex.progression_rule.trim().slice(0, 240) }
              : {}),
          };
        });
      return {
        day_of_week: dayNum,
        session_name: sessionName,
        session_type: sessionType,
        notes: typeof d.notes === 'string' ? d.notes.slice(0, 400) : '',
        exercises,
      };
    });

  const opModeRaw = String(raw.operation_mode ?? '').trim().toLowerCase();
  const operation_mode =
    opModeRaw === 'replace_split' || opModeRaw === 'patch_split'
      ? opModeRaw
      : undefined;

  const reasonStr =
    typeof raw.reason === 'string' && raw.reason.trim().length >= 2
      ? raw.reason.trim().slice(0, 500)
      : 'Updated workout split via AI Performance Coach.';

  return {
    ...(operation_mode ? { operation_mode } : {}),
    ...(raw.training_days_per_week != null
      ? { training_days_per_week: coerceClampedInt(raw.training_days_per_week, 4, 1, 7) }
      : {}),
    ...(raw.session_length_minutes != null
      ? { session_length_minutes: coerceClampedInt(raw.session_length_minutes, 60, 10, 180) }
      : {}),
    ...(typeof raw.injuries === 'string' && raw.injuries.trim()
      ? { injuries: raw.injuries.trim().slice(0, 300) }
      : {}),
    ...(dow !== undefined ? { day_of_week: dow } : {}),
    ...(changes && changes.length > 0 ? { changes } : {}),
    ...(days && days.length > 0 ? { days: days.slice(0, 7) } : {}),
    reason: reasonStr,
  };
}

export const LogExtraFoodArgsSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: z.string().min(1),
        kcal: z.number().min(0),
        protein_g: z.number().min(0),
        carbs_g: z.number().min(0).default(0),
        fat_g: z.number().min(0).default(0),
      })
    )
    .min(1),
  log_date: z.string().optional(),
});

export function mergeCoachMemory(
  existing: string | null | undefined,
  note: string,
  mode: 'append' | 'replace' = 'append'
): string {
  const cleanNote = note.trim();
  if (!cleanNote) return (existing ?? '').trim();
  const cleanExisting = (existing ?? '').trim();
  if (mode === 'replace' || !cleanExisting) {
    return cleanNote.slice(0, 1000);
  }
  if (cleanExisting.toLowerCase().includes(cleanNote.toLowerCase())) {
    return cleanExisting.slice(0, 1000);
  }
  return `${cleanExisting} | ${cleanNote}`.slice(0, 1000);
}

export function roundDeloadWeightKg(
  currentKg: number,
  reductionPct: number,
  incrementKg = 2.5
): number {
  const step = incrementKg > 0 ? incrementKg : 2.5;
  const raw = currentKg * (1 - reductionPct / 100);
  return Math.max(0, Math.round(raw / step) * step);
}

export async function executeReadOnlyTool(
  toolName: string,
  args: Record<string, unknown>,
  supabase: SupabaseClient | null,
  userId: string | null,
  contextSnapshot: Record<string, unknown>
): Promise<unknown> {
  if (!supabase || !userId) {
    return contextSnapshot;
  }

  switch (toolName) {
    case 'get_recent_checkins': {
      const days = Math.max(1, Math.min(30, Number(args.days ?? 14)));
      const { data } = await supabase
        .from('daily_checkins')
        .select('checkin_date, total_xp, completion_pct, day_rank, energy_rating, hydration_ml')
        .eq('user_id', userId)
        .order('checkin_date', { ascending: false })
        .limit(days);
      return data ?? [];
    }
    case 'get_workout_progression': {
      const { data } = await supabase
        .from('workout_exercises')
        .select('id, name, target_sets, rep_min, rep_max, current_working_weight_kg, custom_increment_kg')
        .eq('user_id', userId)
        .eq('is_active', true);
      return data ?? [];
    }
    case 'get_budget_breakdown': {
      const [{ data: settings }, { data: items }] = await Promise.all([
        supabase.from('budget_settings').select('*').eq('user_id', userId).maybeSingle(),
        supabase.from('budget_items').select('*').eq('user_id', userId).eq('is_active', true),
      ]);
      return { settings, items };
    }
    case 'get_biometrics_history': {
      const limit = Math.max(1, Math.min(20, Number(args.limit ?? 5)));
      const { data } = await supabase
        .from('athlete_biometrics_log')
        .select('recorded_at, weight_kg, height_cm, age_years, daily_calorie_target, daily_protein_target_g, waist_cm, chest_cm, arms_cm')
        .eq('user_id', userId)
        .order('recorded_at', { ascending: false })
        .limit(limit);
      return data ?? [];
    }
    default:
      return { error: `Unknown read tool: ${toolName}` };
  }
}

export function buildProposedActionFromToolCall(
  toolName: string,
  args: Record<string, unknown>,
  contextSnapshot: Record<string, unknown>
): ProposedCoachAction {
  const bio = (contextSnapshot.biometrics as Record<string, unknown> | undefined) ?? {};
  const budget = (contextSnapshot.budgetTotals as Record<string, unknown> | undefined) ?? {};

  if (toolName === 'adjust_nutrition_targets') {
    const parsed = AdjustNutritionArgsSchema.parse(args);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Nutrition Target Adjustment',
      rationale: parsed.reason,
      before_label: `${bio.daily_calorie_target ?? 2850} kcal / ${bio.daily_protein_target_g ?? 125}g P`,
      after_label: `${parsed.daily_calorie_target} kcal / ${parsed.daily_protein_target_g}g P`,
      args: parsed,
    };
  }

  if (toolName === 'update_budget_plan') {
    const parsed = UpdateBudgetArgsSchema.parse(args);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Protein-Per-Rupee Budget Optimization',
      rationale: parsed.reason,
      before_label: `Extras ${budget.foodExtrasTotal ?? 3246.5}`,
      after_label: `Swap ${parsed.changes.map((c) => c.name).join(' + ')}`,
      args: parsed,
    };
  }

  if (toolName === 'manage_gear_or_supplement') {
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: `Promote ${String(args.name ?? 'Supplement')}`,
      rationale: String(args.rationale ?? 'Consistent adherence milestone reached.'),
      before_label: 'Priority: Later',
      after_label: 'Priority: Must',
      args,
    };
  }

  if (toolName === 'update_biometrics_stat') {
    const parsed = UpdateBiometricsArgsSchema.parse(args);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Clock Biometric Checkpoint',
      rationale: 'Update athlete biometric history synced to Coach.',
      before_label: `${bio.weight_kg ?? 61.8} kg`,
      after_label: `${parsed.weight_kg ?? bio.weight_kg ?? 61.8} kg`,
      args: parsed,
    };
  }

  if (toolName === 'update_coach_memory') {
    const parsed = UpdateCoachMemoryArgsSchema.parse(args);
    const existing = String(
      (contextSnapshot.coachMemory as string | undefined) ??
        (contextSnapshot.preferences as Record<string, unknown> | undefined)?.coach_memory ??
        ''
    ).trim();
    const merged = mergeCoachMemory(existing, parsed.memory_note, parsed.mode);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Save Coach Memory',
      rationale:
        parsed.mode === 'replace'
          ? 'Replace saved coaching memory with updated context.'
          : 'Remember athlete injury, schedule, or food preference across sessions.',
      before_label: existing ? existing.slice(0, 42) : 'No Memory Saved',
      after_label: merged.slice(0, 42),
      args: parsed,
    };
  }

  if (toolName === 'apply_deload_week') {
    const parsed = ApplyDeloadWeekArgsSchema.parse(args);
    const pct = Math.round(parsed.reduction_pct);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: `Apply -${pct}% Deload Week`,
      rationale: parsed.reason,
      before_label: '100% Working Loads',
      after_label: `-${pct}% Recovery Loads`,
      args: { ...parsed, reduction_pct: pct },
    };
  }

  if (toolName === 'apply_equipment_plan') {
    const parsed = ApplyEquipmentPlanArgsSchema.parse(args);
    const activeDays = parsed.days.filter(
      (d) => d.session_type === 'lifting' || d.session_type === 'athletic'
    ).length;
    const totalExercises = parsed.days.reduce((sum, d) => sum + d.exercises.length, 0);
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Apply Equipment-Aligned Split',
      rationale:
        parsed.coachSummary ??
        `Built from detected gym gear: ${parsed.detectedEquipment.slice(0, 4).join(', ')}`,
      before_label: 'Current Split',
      after_label: `${activeDays} active days • ${totalExercises} exercises`,
      args: parsed,
    };
  }

  if (toolName === 'update_workout_plan') {
    const normalized = normalizeUpdateWorkoutPlanArgs(args) as unknown as NormalizedUpdateWorkoutPlanArgs;
    const parsed = UpdateWorkoutPlanArgsSchema.parse(normalized);

    const baseFallback =
      !Array.isArray(contextSnapshot.workoutDays) || !Array.isArray(contextSnapshot.workoutExercises)
        ? createDefaultSnapshot('preview-user')
        : null;
    const currentDays = Array.isArray(contextSnapshot.workoutDays)
      ? (contextSnapshot.workoutDays as WorkoutDay[])
      : baseFallback!.workoutDays;
    const currentExercises = Array.isArray(contextSnapshot.workoutExercises)
      ? (contextSnapshot.workoutExercises as WorkoutExercise[])
      : baseFallback!.workoutExercises;
    const prefsObj = (contextSnapshot.preferences as Record<string, unknown> | undefined) ?? {};
    const tp = (prefsObj.training_profile as Record<string, unknown> | undefined) ?? {};

    const evaluated = applyAndValidateWorkoutPlanUpdate({
      userId: String(prefsObj.user_id ?? currentDays[0]?.user_id ?? 'preview-user'),
      currentDays,
      currentExercises,
      args: parsed as NormalizedUpdateWorkoutPlanArgs,
      defaultIncrementKg: Number(prefsObj.default_weight_increment_kg ?? 2.5),
      weightUnit: (prefsObj.weight_unit as 'kg' | 'lb' | undefined) ?? 'kg',
      sessionLengthMinutes:
        parsed.session_length_minutes ??
        (typeof tp.session_length_minutes === 'number' ? tp.session_length_minutes : null),
      injuries: parsed.injuries ?? (typeof tp.injuries === 'string' ? tp.injuries : null),
      expectedTrainingDays: parsed.training_days_per_week ?? null,
    });

    if (!evaluated.validation.valid) {
      throw new Error(evaluated.validation.violations.join(' | '));
    }

    const labelSummary = evaluated.preview.split_label;
    return {
      proposal_id: crypto.randomUUID(),
      tool_name: toolName,
      title: 'Update Workout Program',
      rationale: parsed.reason,
      before_label:
        evaluated.operationMode === 'replace_split'
          ? `${currentDays.filter((d) => d.session_type === 'lifting' || d.session_type === 'athletic').length}-Day Current Split`
          : 'Active Workout Split',
      after_label: labelSummary,
      preview: evaluated.preview,
      args: parsed as unknown as Record<string, unknown>,
    };
  }

  return {
    proposal_id: crypto.randomUUID(),
    tool_name: toolName,
    title: 'Log Ad-Hoc Extra Food',
    rationale: 'Roll macros into today check-in totals.',
    before_label: 'Current Intake',
    after_label: '+Extra Food Entry',
    args,
  };
}

/**
 * Produces a detailed diagnostic of a rejected `update_workout_plan` attempt
 * (computed day counts, est minutes, per-muscle weekly totals, and exact deltas needed)
 * so Gemini can repair arithmetic violations deterministically on retry.
 */
export function buildWorkoutPlanValidationDiagnostic(
  rawArgs: Record<string, unknown>,
  contextSnapshot: Record<string, unknown>
): string {
  try {
    const normalized = normalizeUpdateWorkoutPlanArgs(rawArgs) as unknown as NormalizedUpdateWorkoutPlanArgs;
    const parsed = UpdateWorkoutPlanArgsSchema.parse(normalized);
    const baseFallback =
      !Array.isArray(contextSnapshot.workoutDays) || !Array.isArray(contextSnapshot.workoutExercises)
        ? createDefaultSnapshot('preview-user')
        : null;
    const currentDays = Array.isArray(contextSnapshot.workoutDays)
      ? (contextSnapshot.workoutDays as WorkoutDay[])
      : baseFallback!.workoutDays;
    const currentExercises = Array.isArray(contextSnapshot.workoutExercises)
      ? (contextSnapshot.workoutExercises as WorkoutExercise[])
      : baseFallback!.workoutExercises;
    const prefsObj = (contextSnapshot.preferences as Record<string, unknown> | undefined) ?? {};
    const tp = (prefsObj.training_profile as Record<string, unknown> | undefined) ?? {};

    const evaluated = applyAndValidateWorkoutPlanUpdate({
      userId: String(prefsObj.user_id ?? currentDays[0]?.user_id ?? 'preview-user'),
      currentDays,
      currentExercises,
      args: parsed as NormalizedUpdateWorkoutPlanArgs,
      defaultIncrementKg: Number(prefsObj.default_weight_increment_kg ?? 2.5),
      weightUnit: (prefsObj.weight_unit as 'kg' | 'lb' | undefined) ?? 'kg',
      sessionLengthMinutes:
        parsed.session_length_minutes ??
        (typeof tp.session_length_minutes === 'number' ? tp.session_length_minutes : null),
      injuries: parsed.injuries ?? (typeof tp.injuries === 'string' ? tp.injuries : null),
      expectedTrainingDays: parsed.training_days_per_week ?? null,
    });

    const byMuscleExercises: Record<string, string[]> = {
      chest: [],
      back: [],
      shoulders: [],
      quads: [],
      hamstrings: [],
      arms: [],
    };

    const dayLines = evaluated.validation.daySummaries
      .filter((d) => d.sessionType === 'lifting' || d.sessionType === 'athletic')
      .map((d) => {
        const dayObj = evaluated.nextDays.find((nd) => nd.day_of_week === d.dayOfWeek);
        const exList = evaluated.nextExercises
          .filter((ex) => ex.is_active && ex.workout_day_id === dayObj?.id)
          .map((ex) => {
            const m = classifyTrackedMuscle(ex.name);
            if (m in byMuscleExercises) {
              byMuscleExercises[m].push(`${ex.name} (${d.dayLabel}, ${ex.target_sets}s)`);
            }
            return `${ex.name} [${m}] (${ex.target_sets}s)`;
          })
          .join(', ');
        return `  * ${d.dayLabel} [${d.sessionName}]: ${d.exerciseCount} ex, ${d.totalSets} sets, ~${d.estMinutes}m -> ${exList}`;
      })
      .join('\n');

    const muscleLines = Object.entries(evaluated.validation.weeklyMuscleSets)
      .map(([m, total]) => {
        const sess = evaluated.validation.muscleSessions[m as keyof typeof evaluated.validation.muscleSessions] ?? 0;
        const mappedList = byMuscleExercises[m]?.length ? ` | mapped: ${byMuscleExercises[m].join('; ')}` : ' | mapped: NONE';
        const status =
          total < 10
            ? `LOW (add +${10 - total}..+${14 - total} sets)${mappedList}`
            : total > 16
              ? `HIGH (trim -${total - 16}..-${total - 12} sets)${mappedList}`
              : sess < 2
                ? `SPREAD ACROSS 2+ DAYS${mappedList}`
                : 'OK (DO NOT CHANGE)';
        return `  * ${m}: ${total} sets / ${sess} days -> ${status}`;
      })
      .join('\n');

    return `Your last draft breakdown:\nDays:\n${dayLines}\nWeekly muscle sets (target 10-16 each, 2+ days):\n${muscleLines}`;
  } catch {
    return '';
  }
}

export async function applyCoachServerMutation(
  supabase: SupabaseClient,
  userId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<{
  beforeSnapshot: Record<string, unknown>;
  afterSnapshot: Record<string, unknown>;
  summary: string;
} | null> {
  if (toolName === 'update_coach_memory') {
    const valid = UpdateCoachMemoryArgsSchema.parse(args);
    const { data: prefs } = await supabase
      .from('user_preferences')
      .select('coach_memory')
      .eq('user_id', userId)
      .maybeSingle();

    const prevMemory = typeof prefs?.coach_memory === 'string' ? prefs.coach_memory : '';
    const nextMemory = mergeCoachMemory(prevMemory, valid.memory_note, valid.mode);

    await supabase
      .from('user_preferences')
      .upsert(
        {
          user_id: userId,
          coach_memory: nextMemory,
        },
        { onConflict: 'user_id' }
      );

    return {
      beforeSnapshot: { coach_memory: prevMemory },
      afterSnapshot: { coach_memory: nextMemory },
      summary: `Coach memory updated: ${valid.memory_note.slice(0, 60)}`,
    };
  }

  if (toolName === 'apply_deload_week') {
    const valid = ApplyDeloadWeekArgsSchema.parse(args);
    const pct = Math.round(valid.reduction_pct);

    const [{ data: exercises }, { data: prefs }] = await Promise.all([
      supabase
        .from('workout_exercises')
        .select('id, name, current_working_weight_kg, custom_increment_kg')
        .eq('user_id', userId)
        .eq('is_active', true),
      supabase
        .from('user_preferences')
        .select('default_weight_increment_kg')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    const defaultInc = Number(prefs?.default_weight_increment_kg ?? 2.5);
    const beforeExercises = (exercises ?? []).map((ex) => ({
      id: ex.id,
      name: ex.name,
      current_working_weight_kg: Number(ex.current_working_weight_kg),
    }));

    const afterExercises = beforeExercises.map((ex) => {
      const source = (exercises ?? []).find((e) => e.id === ex.id);
      const step = Number(source?.custom_increment_kg ?? defaultInc);
      return {
        ...ex,
        current_working_weight_kg:
          ex.current_working_weight_kg > 0
            ? roundDeloadWeightKg(ex.current_working_weight_kg, pct, step)
            : 0,
      };
    });

    await Promise.all(
      afterExercises.map((ex) =>
        supabase
          .from('workout_exercises')
          .update({ current_working_weight_kg: ex.current_working_weight_kg })
          .eq('id', ex.id)
          .eq('user_id', userId)
      )
    );

    return {
      beforeSnapshot: { workoutExercises: beforeExercises },
      afterSnapshot: { workoutExercises: afterExercises },
      summary: `Applied -${pct}% deload week (${valid.reason.slice(0, 60)})`,
    };
  }

  if (toolName === 'apply_equipment_plan') {
    const valid = ApplyEquipmentPlanArgsSchema.parse(args);

    const [{ data: prevDays }, { data: prevExercises }] = await Promise.all([
      supabase
        .from('workout_days')
        .select('*')
        .eq('user_id', userId)
        .order('day_of_week', { ascending: true }),
      supabase
        .from('workout_exercises')
        .select('*')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true }),
    ]);

    const beforeSnapshot = {
      workout_days: prevDays ?? [],
      workout_exercises: prevExercises ?? [],
    };

    const { data: upsertedDays } = await supabase
      .from('workout_days')
      .upsert(
        valid.days.map((d) => ({
          user_id: userId,
          day_of_week: d.day_of_week,
          session_name: d.session_name,
          session_type: d.session_type,
          notes: d.notes ?? '',
        })),
        { onConflict: 'user_id,day_of_week' }
      )
      .select('*');

    const dayIdByDow = new Map<number, string>();
    for (const row of upsertedDays ?? []) {
      dayIdByDow.set(Number(row.day_of_week), String(row.id));
    }

    // Preserve historical workout_sets by deactivating old exercises instead of cascade-deleting
    await supabase
      .from('workout_exercises')
      .update({ is_active: false })
      .eq('user_id', userId)
      .eq('is_active', true);

    const orderedExercises = orderExercisesByQuality(
      valid.days.flatMap((day) => {
        const workoutDayId = dayIdByDow.get(day.day_of_week);
        if (!workoutDayId) return [];
        return day.exercises.map((ex, idx) => ({ ...ex, _dow: day.day_of_week, _wdId: workoutDayId, sort_order: idx + 1 }));
      })
    );

    const exerciseInserts: Array<Record<string, unknown>> = [];
    for (const day of valid.days) {
      const workoutDayId = dayIdByDow.get(day.day_of_week);
      if (!workoutDayId) continue;
      const dayOrdered = orderExercisesByQuality(day.exercises);
      dayOrdered.forEach((ex, idx) => {
        const lowerName = ex.name.toLowerCase();
        const inferredQuality = ex.quality ?? inferExerciseQuality(ex.name);
        const isCompound =
          inferredQuality === 'strength' ||
          lowerName.includes('squat') ||
          lowerName.includes('deadlift') ||
          lowerName.includes('bench') ||
          lowerName.includes('press') ||
          lowerName.includes('row') ||
          lowerName.includes('pull-up') ||
          lowerName.includes('pulldown');
        exerciseInserts.push({
          user_id: userId,
          workout_day_id: workoutDayId,
          name: ex.name,
          quality: inferredQuality,
          target_sets: ex.target_sets,
          rep_min: ex.rep_min,
          rep_max: Math.max(ex.rep_min, ex.rep_max),
          rep_unit: 'reps',
          custom_increment_kg: ex.custom_increment_kg ?? null,
          current_working_weight_kg: ex.current_working_weight_kg ?? 0,
          rest_seconds: inferredQuality === 'power' ? 90 : isCompound ? 150 : 75,
          form_cue: null,
          sort_order: idx + 1,
          is_active: true,
        });
      });
    }

    // Update detected equipment in preferences & persist warmup/cooldown metadata if schema supports it
    await Promise.all(
      valid.days.map((day) => {
        const workoutDayId = dayIdByDow.get(day.day_of_week);
        if (!workoutDayId) return Promise.resolve();
        const prep = buildSessionPrepAndCooldown(
          { day_of_week: day.day_of_week, session_name: day.session_name, session_type: day.session_type },
          orderedExercises.filter((e) => e._dow === day.day_of_week) as never
        );
        return supabase
          .from('workout_days')
          .update({ warmup_blocks: prep.warmup, cooldown_blocks: prep.cooldown })
          .eq('id', workoutDayId)
          .eq('user_id', userId)
          .then(() => undefined, () => undefined);
      })
    );

    const { data: insertedExercises } =
      exerciseInserts.length > 0
        ? await supabase.from('workout_exercises').insert(exerciseInserts).select('*')
        : { data: [] };

    return {
      beforeSnapshot,
      afterSnapshot: {
        workout_days: upsertedDays ?? [],
        workout_exercises: insertedExercises ?? [],
      },
      summary: `Applied equipment-aligned workout split (${valid.detectedEquipment.slice(0, 3).join(', ')})`,
    };
  }

  if (toolName === 'update_workout_plan') {
    const normalized = normalizeUpdateWorkoutPlanArgs(args) as unknown as NormalizedUpdateWorkoutPlanArgs;
    const valid = UpdateWorkoutPlanArgsSchema.parse(normalized);
    const [{ data: prevDays }, { data: prevExercises }, { data: prefsRow }] = await Promise.all([
      supabase
        .from('workout_days')
        .select('*')
        .eq('user_id', userId)
        .order('day_of_week', { ascending: true }),
      supabase
        .from('workout_exercises')
        .select('*')
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('user_preferences')
        .select('default_weight_increment_kg, weight_unit, coach_memory')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    const evaluated = applyAndValidateWorkoutPlanUpdate({
      userId,
      currentDays: (prevDays ?? []) as WorkoutDay[],
      currentExercises: (prevExercises ?? []) as WorkoutExercise[],
      args: valid as NormalizedUpdateWorkoutPlanArgs,
      defaultIncrementKg: Number(prefsRow?.default_weight_increment_kg ?? 2.5),
      weightUnit: (prefsRow?.weight_unit as 'kg' | 'lb' | undefined) ?? 'kg',
      sessionLengthMinutes: valid.session_length_minutes ?? null,
      injuries: valid.injuries ?? null,
      expectedTrainingDays: valid.training_days_per_week ?? null,
    });

    if (!evaluated.validation.valid) {
      throw new Error(`Plan validation failed: ${evaluated.validation.violations.join('; ')}`);
    }

    const beforeSnapshot = {
      workout_days: prevDays ?? [],
      workout_exercises: prevExercises ?? [],
    };

    const daysToUpsert =
      evaluated.operationMode === 'replace_split'
        ? evaluated.nextDays
        : evaluated.nextDays.filter((nd) => {
            const old = (prevDays ?? []).find((pd) => pd.day_of_week === nd.day_of_week);
            return !old || old.session_name !== nd.session_name || old.session_type !== nd.session_type || old.notes !== nd.notes;
          });

    const { data: upsertedDays, error: dayErr } =
      daysToUpsert.length > 0
        ? await supabase
            .from('workout_days')
            .upsert(
              daysToUpsert.map((d) => ({
                user_id: userId,
                day_of_week: d.day_of_week,
                session_name: d.session_name,
                session_type: d.session_type,
                notes: d.notes ?? '',
              })),
              { onConflict: 'user_id,day_of_week' }
            )
            .select('*')
        : { data: prevDays ?? [], error: null };

    if (dayErr) throw new Error(dayErr.message);

    const dbDayByDow = new Map<number, string>();
    for (const row of prevDays ?? []) {
      dbDayByDow.set(Number(row.day_of_week), String(row.id));
    }
    for (const row of upsertedDays ?? []) {
      dbDayByDow.set(Number(row.day_of_week), String(row.id));
    }

    // Deactivate retired/swapped/replaced exercises (NEVER delete rows so workout_sets history stays intact)
    if (evaluated.deactivatedExerciseIds.length > 0) {
      const { error: deactErr } = await supabase
        .from('workout_exercises')
        .update({ is_active: false })
        .eq('user_id', userId)
        .in('id', evaluated.deactivatedExerciseIds);
      if (deactErr) throw new Error(deactErr.message);
    }

    const prevExById = new Map((prevExercises ?? []).map((e) => [String(e.id), e]));
    const nextDayDowById = new Map(evaluated.nextDays.map((d) => [d.id, d.day_of_week]));

    const updatesToExisting: WorkoutExercise[] = [];
    const insertsNew: Array<Record<string, unknown>> = [];

    for (const ex of evaluated.nextExercises) {
      if (!ex.is_active) continue;
      const dow = nextDayDowById.get(ex.workout_day_id);
      const dbWorkoutDayId = dow !== undefined ? dbDayByDow.get(dow) ?? ex.workout_day_id : ex.workout_day_id;

      if (prevExById.has(ex.id)) {
        updatesToExisting.push(ex);
      } else {
        insertsNew.push({
          user_id: userId,
          workout_day_id: dbWorkoutDayId,
          name: ex.name,
          quality: ex.quality ?? inferExerciseQuality(ex.name),
          target_sets: ex.target_sets,
          rep_min: ex.rep_min,
          rep_max: Math.max(ex.rep_min, ex.rep_max),
          rep_unit: ex.rep_unit ?? 'reps',
          custom_increment_kg: ex.custom_increment_kg ?? null,
          current_working_weight_kg: ex.current_working_weight_kg ?? 0,
          rest_seconds: ex.rest_seconds,
          form_cue: ex.form_cue ?? null,
          sort_order: ex.sort_order,
          is_active: true,
        });
      }
    }

    if (updatesToExisting.length > 0) {
      await Promise.all(
        updatesToExisting.map(async (ex) => {
          const { error: uErr } = await supabase
            .from('workout_exercises')
            .update({
              quality: ex.quality ?? inferExerciseQuality(ex.name),
              target_sets: ex.target_sets,
              rep_min: ex.rep_min,
              rep_max: Math.max(ex.rep_min, ex.rep_max),
              rest_seconds: ex.rest_seconds,
              form_cue: ex.form_cue ?? null,
              sort_order: ex.sort_order,
            })
            .eq('id', ex.id)
            .eq('user_id', userId);
          if (uErr) throw new Error(uErr.message);
        })
      );
    }

    if (insertsNew.length > 0) {
      const { error: insErr } = await supabase.from('workout_exercises').insert(insertsNew);
      if (insErr) throw new Error(insErr.message);
    }

    const [{ data: afterDays }, { data: afterExercises }] = await Promise.all([
      supabase.from('workout_days').select('*').eq('user_id', userId).order('day_of_week', { ascending: true }),
      supabase.from('workout_exercises').select('*').eq('user_id', userId).eq('is_active', true).order('sort_order', { ascending: true }),
    ]);

    for (const d of afterDays ?? []) {
      const dEx = (afterExercises ?? []).filter((e) => String(e.workout_day_id) === String(d.id));
      const prep = buildSessionPrepAndCooldown(
        { day_of_week: d.day_of_week, session_name: d.session_name, session_type: d.session_type },
        dEx as never
      );
      await supabase
        .from('workout_days')
        .update({ warmup_blocks: prep.warmup, cooldown_blocks: prep.cooldown })
        .eq('id', d.id)
        .eq('user_id', userId)
        .then(() => undefined, () => undefined);
    }

    return {
      beforeSnapshot,
      afterSnapshot: {
        workout_days: afterDays ?? [],
        workout_exercises: afterExercises ?? [],
      },
      summary: valid.reason.slice(0, 120),
    };
  }

  if (toolName === 'adjust_nutrition_targets') {
    const valid = AdjustNutritionArgsSchema.parse(args);
    const { data: latest } = await supabase
      .from('athlete_biometrics_log')
      .select('*')
      .eq('user_id', userId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const beforeSnapshot = { biometrics: latest };
    let updatedBio = latest;
    if (latest) {
      const { data: updated } = await supabase
        .from('athlete_biometrics_log')
        .update({
          daily_calorie_target: valid.daily_calorie_target,
          daily_protein_target_g: valid.daily_protein_target_g,
        })
        .eq('id', latest.id)
        .eq('user_id', userId)
        .select('*')
        .single();
      updatedBio = updated;
    }

    await Promise.all([
      supabase
        .from('habits')
        .update({
          title: `Surplus ~${valid.daily_calorie_target.toLocaleString()} kcal`,
          target_numeric: valid.daily_calorie_target,
        })
        .eq('user_id', userId)
        .eq('habit_type', 'calorie_auto'),
      supabase
        .from('habits')
        .update({
          title: `Protein ~${valid.daily_protein_target_g}g+`,
          target_numeric: valid.daily_protein_target_g,
        })
        .eq('user_id', userId)
        .eq('habit_type', 'protein_auto'),
    ]);

    return {
      beforeSnapshot,
      afterSnapshot: { biometrics: updatedBio },
      summary: `Nutrition targets set to ${valid.daily_calorie_target} kcal / ${valid.daily_protein_target_g}g P`,
    };
  }

  if (toolName === 'update_budget_plan') {
    const valid = UpdateBudgetArgsSchema.parse(args);
    const { data: prevItems } = await supabase
      .from('budget_items')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    const beforeSnapshot = { budgetItems: prevItems ?? [] };
    for (const ch of valid.changes) {
      const match = (prevItems ?? []).find((i) =>
        i.name.toLowerCase().includes(ch.name.toLowerCase()) || ch.name.toLowerCase().includes(i.name.toLowerCase())
      );
      if (ch.action === 'update' && match) {
        await supabase
          .from('budget_items')
          .update({
            ...(typeof ch.qty_per_month === 'number' ? { qty_per_month: ch.qty_per_month } : {}),
            ...(typeof ch.unit_price === 'number' ? { unit_price: ch.unit_price } : {}),
            ...(ch.notes ? { notes: ch.notes } : {}),
          })
          .eq('id', match.id)
          .eq('user_id', userId);
      } else if (ch.action === 'remove' && match) {
        await supabase.from('budget_items').delete().eq('id', match.id).eq('user_id', userId);
      } else if (ch.action === 'add') {
        await supabase.from('budget_items').insert({
          user_id: userId,
          name: ch.name,
          unit: ch.unit ?? 'kg',
          qty_per_month: ch.qty_per_month ?? 1,
          unit_price: ch.unit_price ?? 100,
          notes: ch.notes ?? null,
          is_active: true,
          sort_order: (prevItems?.length ?? 0) + 1,
        });
      }
    }

    const { data: updatedItems } = await supabase
      .from('budget_items')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    return {
      beforeSnapshot,
      afterSnapshot: { budgetItems: updatedItems ?? [] },
      summary: valid.reason.slice(0, 120),
    };
  }

  if (toolName === 'update_biometrics_stat') {
    const valid = UpdateBiometricsArgsSchema.parse(args);
    const { data: latest } = await supabase
      .from('athlete_biometrics_log')
      .select('*')
      .eq('user_id', userId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const beforeSnapshot = { biometrics: latest };
    const { data: inserted } = await supabase
      .from('athlete_biometrics_log')
      .insert({
        user_id: userId,
        age_years: latest?.age_years ?? 0,
        sex: latest?.sex ?? 'unspecified',
        height_cm: latest?.height_cm ?? 0,
        weight_kg: valid.weight_kg ?? latest?.weight_kg ?? 0,
        goal_phase: latest?.goal_phase ?? 'lean_bulk',
        activity_level: latest?.activity_level ?? 'moderately_active',
        target_weight_kg: latest?.target_weight_kg ?? 0,
        weekly_rate_kg: latest?.weekly_rate_kg ?? 0.25,
        daily_calorie_target: latest?.daily_calorie_target ?? 2850,
        daily_protein_target_g: latest?.daily_protein_target_g ?? 125,
        waist_cm: valid.waist_cm ?? latest?.waist_cm ?? 0,
        chest_cm: valid.chest_cm ?? latest?.chest_cm ?? 0,
        arms_cm: valid.arms_cm ?? latest?.arms_cm ?? 0,
        shoulders_cm: latest?.shoulders_cm ?? 0,
        thighs_cm: latest?.thighs_cm ?? 0,
      })
      .select('*')
      .single();

    return {
      beforeSnapshot,
      afterSnapshot: { biometrics: inserted },
      summary: `Logged biometrics stat (${valid.weight_kg ?? latest?.weight_kg ?? 0} kg)`,
    };
  }

  if (toolName === 'manage_gear_or_supplement') {
    const name = String(args.name ?? 'Creatine Monohydrate');
    const action = String(args.action ?? 'promote_to_must');
    const { data: prevGear } = await supabase
      .from('gear_checklist_items')
      .select('*')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true });

    const beforeSnapshot = { gearItems: prevGear ?? [] };
    const match = (prevGear ?? []).find((g) => g.name.toLowerCase().includes(name.toLowerCase()));
    if (match) {
      await supabase
        .from('gear_checklist_items')
        .update(action === 'mark_owned' ? { already_have: true } : { priority: 'Must' })
        .eq('id', match.id)
        .eq('user_id', userId);
    } else if (action === 'add') {
      await supabase.from('gear_checklist_items').insert({
        user_id: userId,
        priority: 'Must',
        name,
        rationale: String(args.rationale ?? 'Added by Coach'),
        est_low: 300,
        est_high: 600,
        already_have: false,
        sort_order: (prevGear?.length ?? 0) + 1,
      });
    }

    const { data: afterGear } = await supabase
      .from('gear_checklist_items')
      .select('*')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true });

    return {
      beforeSnapshot,
      afterSnapshot: { gearItems: afterGear ?? [] },
      summary: `Updated gear protocol: ${name}`,
    };
  }

  if (toolName === 'log_extra_food') {
    const valid = LogExtraFoodArgsSchema.parse(args);
    const today = valid.log_date && /^\d{4}-\d{2}-\d{2}$/.test(valid.log_date)
      ? valid.log_date
      : new Date().toISOString().slice(0, 10);
    const total_kcal = valid.items.reduce((s, i) => s + Math.round(i.kcal), 0);
    const total_protein_g = Math.round(valid.items.reduce((s, i) => s + i.protein_g, 0) * 10) / 10;
    const total_carbs_g = Math.round(valid.items.reduce((s, i) => s + i.carbs_g, 0) * 10) / 10;
    const total_fat_g = Math.round(valid.items.reduce((s, i) => s + i.fat_g, 0) * 10) / 10;

    const { data: insertedLog } = await supabase
      .from('extra_food_logs')
      .insert({
        user_id: userId,
        log_date: today,
        input_mode: 'voice',
        raw_query: valid.items.map((i) => `${i.quantity} ${i.name}`).join(', '),
        items_json: valid.items,
        total_kcal,
        total_protein_g,
        total_carbs_g,
        total_fat_g,
        ai_confidence: 'medium',
      })
      .select('*')
      .single();

    return {
      beforeSnapshot: { loggedFoodId: insertedLog?.id ?? null },
      afterSnapshot: { extraFoodLog: insertedLog },
      summary: `Logged ${valid.items.map((i) => i.name).join(', ')} (${total_kcal} kcal)`,
    };
  }

  return null;
}
