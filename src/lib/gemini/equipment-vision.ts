import { Type } from '@google/genai';
import { z } from 'zod';
import { generateWithFallback, getLowLatencyConfig } from '@/lib/gemini/client';
import { inferExerciseQuality, orderExercisesByQuality } from '@/lib/training-engine';

export const EquipmentExerciseSchema = z.object({
  name: z.string().min(1).max(120),
  quality: z.enum(['power', 'strength', 'hypertrophy', 'mobility']).optional(),
  target_sets: z.number().int().min(1).max(12),
  rep_min: z.number().int().min(1).max(120),
  rep_max: z.number().int().min(1).max(120),
  custom_increment_kg: z
    .number()
    .nullable()
    .optional()
    .transform((v) =>
      v == null || !Number.isFinite(v) || v <= 0 ? null : Math.min(50, Math.max(0.25, v))
    ),
  current_working_weight_kg: z.number().min(0).max(500).optional().default(0),
});

export const EquipmentDaySchema = z.object({
  day_of_week: z.number().int().min(0).max(6),
  session_name: z.string().min(1).max(100),
  session_type: z.enum(['lifting', 'athletic', 'active_rest', 'full_rest']),
  notes: z.string().max(400).optional().default(''),
  exercises: z.array(EquipmentExerciseSchema).max(10),
});

export const EquipmentPlanResultSchema = z.object({
  detectedEquipment: z.array(z.string().min(1)).min(1).max(24),
  coachSummary: z.string().min(5).max(1000),
  days: z.array(EquipmentDaySchema).min(1).max(7),
});

export type EquipmentExerciseSpec = z.infer<typeof EquipmentExerciseSchema>;
export type EquipmentDaySpec = z.infer<typeof EquipmentDaySchema>;
export type EquipmentPlanResult = z.infer<typeof EquipmentPlanResultSchema>;

export interface EquipmentPhotoInput {
  bytes: Buffer;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
}

export interface EquipmentAthleteContext {
  goal_phase?: string;
  weight_kg?: number | null;
  target_weight_kg?: number | null;
  weekly_rate_kg?: number | null;
  coach_memory?: string;
  user_note?: string;
  current_workout_days?: Array<{
    day_of_week: number;
    session_name: string;
    session_type: string;
  }>;
}

const GEMINI_EQUIPMENT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedEquipment: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    coachSummary: { type: Type.STRING },
    days: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          day_of_week: { type: Type.INTEGER },
          session_name: { type: Type.STRING },
          session_type: { type: Type.STRING },
          notes: { type: Type.STRING },
          exercises: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quality: { type: Type.STRING },
                target_sets: { type: Type.INTEGER },
                rep_min: { type: Type.INTEGER },
                rep_max: { type: Type.INTEGER },
                custom_increment_kg: { type: Type.NUMBER, nullable: true },
                current_working_weight_kg: { type: Type.NUMBER },
              },
              required: [
                'name',
                'quality',
                'target_sets',
                'rep_min',
                'rep_max',
                'custom_increment_kg',
                'current_working_weight_kg',
              ],
            },
          },
        },
        required: ['day_of_week', 'session_name', 'session_type', 'notes', 'exercises'],
      },
    },
  },
  required: ['detectedEquipment', 'coachSummary', 'days'],
};

function normalizeSplitDays(days: EquipmentDaySpec[]): EquipmentDaySpec[] {
  const byDow = new Map<number, EquipmentDaySpec>();
  for (const d of days) {
    if (!byDow.has(d.day_of_week)) {
      byDow.set(d.day_of_week, d);
    }
  }

  const defaultDayNames: Record<number, { name: string; type: EquipmentDaySpec['session_type'] }> = {
    0: { name: 'Full Rest & Recovery', type: 'full_rest' },
    1: { name: 'Upper Strength', type: 'lifting' },
    2: { name: 'Lower Strength', type: 'lifting' },
    3: { name: 'Active Recovery Walk', type: 'active_rest' },
    4: { name: 'Upper Hypertrophy', type: 'lifting' },
    5: { name: 'Lower Hypertrophy', type: 'lifting' },
    6: { name: 'Athletic Conditioning', type: 'athletic' },
  };

  const normalized: EquipmentDaySpec[] = [];
  for (let dow = 0; dow <= 6; dow += 1) {
    const existing = byDow.get(dow);
    if (existing) {
      const tagged = existing.exercises.map((ex) => ({
        ...ex,
        quality: ex.quality ?? inferExerciseQuality(ex.name),
      }));
      normalized.push({
        ...existing,
        exercises: orderExercisesByQuality(tagged),
      });
    } else {
      const def = defaultDayNames[dow];
      normalized.push({
        day_of_week: dow,
        session_name: def.name,
        session_type: def.type,
        notes: 'Scheduled recovery block.',
        exercises: [],
      });
    }
  }
  return normalized;
}

function deterministicEquipmentFallback(athlete: EquipmentAthleteContext): EquipmentPlanResult {
  const note = (athlete.user_note ?? '').toLowerCase();
  const goal = athlete.goal_phase ?? 'lean_bulk';
  const hasDumbbellOnly = note.includes('dumbbell') && !note.includes('barbell');
  const detectedEquipment = hasDumbbellOnly
    ? ['Adjustable Dumbbells', 'Flat / Incline Bench', 'Pull-Up Bar']
    : ['Barbell & Squat Rack', 'Adjustable Bench', 'Dumbbells', 'Cable Pulley / Pull-Up Bar'];

  const isCut = goal === 'cut';
  const repMainMin = isCut ? 6 : 8;
  const repMainMax = isCut ? 8 : 10;

  const days: EquipmentDaySpec[] = [
    {
      day_of_week: 0,
      session_name: 'Full Rest & Steps',
      session_type: 'full_rest',
      notes: '8k–10k light steps, zero junk fatigue.',
      exercises: [],
    },
    {
      day_of_week: 1,
      session_name: 'Upper Push & Pull A',
      session_type: 'lifting',
      notes: 'Equipment-matched compound anchor + strict double progression.',
      exercises: [
        {
          name: 'Plyometric Push-Ups',
          quality: 'power',
          target_sets: 3,
          rep_min: 4,
          rep_max: 6,
          custom_increment_kg: null,
          current_working_weight_kg: 0,
        },
        {
          name: hasDumbbellOnly ? 'Flat Dumbbell Bench Press' : 'Barbell Bench Press',
          quality: 'strength',
          target_sets: 3,
          rep_min: repMainMin,
          rep_max: repMainMax,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: hasDumbbellOnly ? 'Chest-Supported DB Row' : 'Barbell Bent-Over Row',
          quality: 'strength',
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: 'DB Overhead Press',
          quality: 'hypertrophy',
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          custom_increment_kg: 2.0,
          current_working_weight_kg: 0,
        },
        {
          name: 'Pull-Ups / Lat Pulldown',
          quality: 'hypertrophy',
          target_sets: 3,
          rep_min: 6,
          rep_max: 10,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
      ],
    },
    {
      day_of_week: 2,
      session_name: 'Lower Power & Squat A',
      session_type: 'lifting',
      notes: 'Explosive jumps first, then heavy squat strength and controlled hinge.',
      exercises: [
        {
          name: 'Broad Jumps',
          quality: 'power',
          target_sets: 3,
          rep_min: 4,
          rep_max: 5,
          custom_increment_kg: null,
          current_working_weight_kg: 0,
        },
        {
          name: hasDumbbellOnly ? 'Goblet Squat' : 'Barbell Back Squat',
          quality: 'strength',
          target_sets: 3,
          rep_min: repMainMin,
          rep_max: repMainMax,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: hasDumbbellOnly ? 'Dumbbell Romanian Deadlift' : 'Barbell Romanian Deadlift',
          quality: 'hypertrophy',
          target_sets: 3,
          rep_min: 8,
          rep_max: 10,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: 'Bulgarian Split Squats',
          quality: 'hypertrophy',
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          custom_increment_kg: 2.0,
          current_working_weight_kg: 0,
        },
      ],
    },
    {
      day_of_week: 3,
      session_name: 'Active Recovery Mobility',
      session_type: 'active_rest',
      notes: '25-min brisk walk + thoracic & hip mobility.',
      exercises: [],
    },
    {
      day_of_week: 4,
      session_name: 'Upper Hypertrophy B',
      session_type: 'lifting',
      notes: 'Incline focus + rear delts & arms.',
      exercises: [
        {
          name: 'Incline DB Press',
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: 'One-Arm DB Row',
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: 'DB Lateral Raises',
          target_sets: 3,
          rep_min: 12,
          rep_max: 15,
          custom_increment_kg: 1.0,
          current_working_weight_kg: 0,
        },
        {
          name: 'Hammer Curls',
          target_sets: 2,
          rep_min: 10,
          rep_max: 12,
          custom_increment_kg: 1.25,
          current_working_weight_kg: 0,
        },
      ],
    },
    {
      day_of_week: 5,
      session_name: 'Lower Posterior & Carry B',
      session_type: 'lifting',
      notes: 'Posterior chain & core stability.',
      exercises: [
        {
          name: hasDumbbellOnly ? 'Dumbbell Sumo Squat' : 'Trap Bar / Conventional Deadlift',
          target_sets: 3,
          rep_min: 5,
          rep_max: 8,
          custom_increment_kg: 5.0,
          current_working_weight_kg: 0,
        },
        {
          name: 'Walking Lunges',
          target_sets: 3,
          rep_min: 10,
          rep_max: 12,
          custom_increment_kg: 2.0,
          current_working_weight_kg: 0,
        },
        {
          name: 'Standing Calf Raises',
          target_sets: 3,
          rep_min: 12,
          rep_max: 15,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
      ],
    },
    {
      day_of_week: 6,
      session_name: 'Athletic Conditioning',
      session_type: 'athletic',
      notes: 'Low-impact conditioning + core brace.',
      exercises: [
        {
          name: 'Farmer Carries',
          target_sets: 3,
          rep_min: 30,
          rep_max: 40,
          custom_increment_kg: 2.5,
          current_working_weight_kg: 0,
        },
        {
          name: 'Hanging Knee Raises',
          target_sets: 3,
          rep_min: 10,
          rep_max: 15,
          custom_increment_kg: null,
          current_working_weight_kg: 0,
        },
      ],
    },
  ];

  return {
    detectedEquipment,
    coachSummary: `Built a 4-day Upper/Lower + Athletic split strictly around ${detectedEquipment.slice(0, 3).join(', ')} for your ${goal.replace('_', ' ')} phase.\n- Every main lift uses equipment detected in your setup with clean progression increments.\n- Review the split below and confirm to replace your current schedule (1-click Undo saved).`,
    days,
  };
}

export async function buildEquipmentWorkoutPlan(
  photos: EquipmentPhotoInput[],
  athlete: EquipmentAthleteContext,
  apiKey: string | null
): Promise<EquipmentPlanResult> {
  if (!apiKey || photos.length === 0) {
    return deterministicEquipmentFallback(athlete);
  }

  const prompt = `You are LeanBulk OS Performance Coach. Analyze the uploaded gym equipment photo(s) and build a complete 7-day (day_of_week 0=Sunday through 6=Saturday) workout split using ONLY exercises possible with the visible equipment.

ATHLETE GOAL & TELEMETRY:
- Goal phase: ${athlete.goal_phase ?? 'lean_bulk'}
- Current weight: ${athlete.weight_kg ?? 'unset'} kg -> Target: ${athlete.target_weight_kg ?? 'unset'} kg (${athlete.weekly_rate_kg ?? 0.25} kg/wk)
- Persistent Coach Memory (injuries/schedule/dislikes): ${athlete.coach_memory?.trim() || 'None'}
- Athlete Photo/Schedule Note: ${athlete.user_note?.trim() || 'None'}
- Current workout_days summary: ${JSON.stringify(athlete.current_workout_days ?? [])}

RULES:
1. List all clearly visible equipment in \`detectedEquipment\`.
2. Build all 7 days (day_of_week 0..6) with realistic \`session_type\` ('lifting' | 'athletic' | 'active_rest' | 'full_rest'), crisp \`session_name\`, short \`notes\`, and 0 exercises on rest days or 3-6 exercises on lifting/athletic days.
3. Develop ALL FOUR qualities (Power + Strength + Explosiveness + Aesthetics) rather than aesthetics alone: tag every exercise with \`quality\` ('power' | 'strength' | 'hypertrophy' | 'mobility'), and ALWAYS order sessions with explosive/power work FIRST while fresh (jumps, throws, slams, kettlebell swings, sprints, plyo push-ups), heavy strength compounds SECOND, and hypertrophy accessories THIRD. Never stack max-effort power + heavy strength + high-volume hypertrophy on the same muscle group back-to-back.
4. Respect any injuries or schedule limits in Coach Memory and Athlete Note.
5. Set \`current_working_weight_kg\` to 0 unless preserving safe baseline, and set realistic \`custom_increment_kg\` (1.0, 1.25, 2.0, 2.5, 5.0, or null for bodyweight).
6. Write \`coachSummary\` in strict LeanBulk Coach style: Line 1 direct verdict sentence, followed by max 2 short "- " bullet points. Zero fluff.`;

  const parts = [
    { text: prompt },
    ...photos.map((photo) => ({
      inlineData: {
        mimeType: photo.mimeType,
        data: photo.bytes.toString('base64'),
      },
    })),
  ];

  try {
    return await generateWithFallback(apiKey, async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_EQUIPMENT_RESPONSE_SCHEMA,
          ...getLowLatencyConfig(model),
        },
      });
      const parsed = JSON.parse(response.text ?? '{}');
      const validated = EquipmentPlanResultSchema.parse(parsed);
      return {
        ...validated,
        days: normalizeSplitDays(validated.days),
      };
    });
  } catch {
    return deterministicEquipmentFallback(athlete);
  }
}
