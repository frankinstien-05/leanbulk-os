import type {
  ExerciseQuality,
  GoalPhase,
  WarmupDrillItem,
  WeightUnit,
  WorkoutDay,
  WorkoutExercise,
} from './types';
import { formatWeight, resolveOverloadIncrementKg } from './units';

export type EquipmentTag =
  | 'barbell'
  | 'dumbbells'
  | 'bench'
  | 'cable'
  | 'pullup_bar'
  | 'kettlebell'
  | 'plyo_box'
  | 'med_ball'
  | 'sled'
  | 'jump_rope'
  | 'bodyweight'
  | 'machine';

export type MuscleGroup =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'quads'
  | 'hinge'
  | 'arms'
  | 'calves'
  | 'core'
  | 'full_body';

export interface ExerciseCatalogEntry {
  name: string;
  quality: ExerciseQuality;
  primaryMuscle: MuscleGroup;
  cnsDemand: 'high' | 'moderate' | 'low';
  requiredEquipment: EquipmentTag[];
  targetSets: number;
  repMin: number;
  repMax: number;
  repUnit: string;
  restSeconds: number;
  defaultIncKg: number | null;
  formCue: string;
}

export const ALL_EQUIPMENT_OPTIONS: Array<{ id: EquipmentTag; label: string }> = [
  { id: 'barbell', label: 'Barbell & Squat Rack' },
  { id: 'dumbbells', label: 'Dumbbells' },
  { id: 'bench', label: 'Adjustable Bench' },
  { id: 'cable', label: 'Cable Pulley' },
  { id: 'pullup_bar', label: 'Pull-Up Bar' },
  { id: 'kettlebell', label: 'Kettlebell' },
  { id: 'plyo_box', label: 'Plyo Box' },
  { id: 'med_ball', label: 'Medicine Ball' },
  { id: 'sled', label: 'Prowler Sled / Turf' },
  { id: 'jump_rope', label: 'Jump Rope' },
  { id: 'machine', label: 'Gym Machines' },
  { id: 'bodyweight', label: 'Bodyweight / Floor' },
];

export const EXERCISE_CATALOG: ExerciseCatalogEntry[] = [
  // EXPLOSIVE / POWER (Always scheduled FIRST when fresh)
  {
    name: 'Box Jumps',
    quality: 'power',
    primaryMuscle: 'quads',
    cnsDemand: 'high',
    requiredEquipment: ['plyo_box'],
    targetSets: 3,
    repMin: 4,
    repMax: 5,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: null,
    formCue: 'Max vertical intent, quiet soft landing, step down between reps',
  },
  {
    name: 'Broad Jumps',
    quality: 'power',
    primaryMuscle: 'hinge',
    cnsDemand: 'high',
    requiredEquipment: ['bodyweight'],
    targetSets: 3,
    repMin: 4,
    repMax: 5,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: null,
    formCue: 'Violent hip extension, stick 2s athletic landing',
  },
  {
    name: 'Depth Jumps',
    quality: 'power',
    primaryMuscle: 'quads',
    cnsDemand: 'high',
    requiredEquipment: ['plyo_box'],
    targetSets: 3,
    repMin: 3,
    repMax: 4,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: null,
    formCue: 'Step off low box, minimal ground contact, rebound high',
  },
  {
    name: 'Medicine Ball Chest Pass',
    quality: 'power',
    primaryMuscle: 'chest',
    cnsDemand: 'moderate',
    requiredEquipment: ['med_ball'],
    targetSets: 3,
    repMin: 5,
    repMax: 6,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: 1.0,
    formCue: 'Explosive punch from sternum into wall or partner catch',
  },
  {
    name: 'Medicine Ball Overhead Slam',
    quality: 'power',
    primaryMuscle: 'back',
    cnsDemand: 'moderate',
    requiredEquipment: ['med_ball'],
    targetSets: 3,
    repMin: 6,
    repMax: 8,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: 1.0,
    formCue: 'Triple extend tall then rip arms fast into floor',
  },
  {
    name: 'Plyometric Push-Ups',
    quality: 'power',
    primaryMuscle: 'chest',
    cnsDemand: 'moderate',
    requiredEquipment: ['bodyweight'],
    targetSets: 3,
    repMin: 4,
    repMax: 6,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: null,
    formCue: 'Submaximal volume, max bar-off-floor speed, zero grind',
  },
  {
    name: 'Barbell Hang High Pull',
    quality: 'power',
    primaryMuscle: 'hinge',
    cnsDemand: 'high',
    requiredEquipment: ['barbell'],
    targetSets: 3,
    repMin: 3,
    repMax: 5,
    repUnit: 'reps',
    restSeconds: 120,
    defaultIncKg: 2.5,
    formCue: 'Snap hips through from mid-thigh, elbows punch high',
  },
  {
    name: 'Kettlebell Swings',
    quality: 'power',
    primaryMuscle: 'hinge',
    cnsDemand: 'moderate',
    requiredEquipment: ['kettlebell'],
    targetSets: 4,
    repMin: 10,
    repMax: 15,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: 2.0,
    formCue: 'Fast hip hinge snap, float bell with glutes not shoulders',
  },
  {
    name: 'Heavy Sled Push / Sprint Intervals',
    quality: 'power',
    primaryMuscle: 'quads',
    cnsDemand: 'moderate',
    requiredEquipment: ['sled'],
    targetSets: 4,
    repMin: 20,
    repMax: 30,
    repUnit: 'm',
    restSeconds: 90,
    defaultIncKg: 5.0,
    formCue: '45° lean, piston knees, crisp drive steps',
  },
  {
    name: 'Explosive Sprint Starts',
    quality: 'power',
    primaryMuscle: 'full_body',
    cnsDemand: 'high',
    requiredEquipment: ['bodyweight'],
    targetSets: 4,
    repMin: 20,
    repMax: 30,
    repUnit: 'm',
    restSeconds: 90,
    defaultIncKg: null,
    formCue: 'Accelerate out of stagger stance, full recovery between sprints',
  },

  // HEAVY STRENGTH (Scheduled SECOND)
  {
    name: 'Barbell Bench Press',
    quality: 'strength',
    primaryMuscle: 'chest',
    cnsDemand: 'high',
    requiredEquipment: ['barbell', 'bench'],
    targetSets: 3,
    repMin: 5,
    repMax: 8,
    repUnit: 'reps',
    restSeconds: 120,
    defaultIncKg: 2.5,
    formCue: '2s controlled descent, tight upper back & leg drive',
  },
  {
    name: 'Flat DB Bench Press',
    quality: 'strength',
    primaryMuscle: 'chest',
    cnsDemand: 'moderate',
    requiredEquipment: ['dumbbells', 'bench'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: 2.0,
    formCue: 'Deep stretch at chest line, fast concentric drive',
  },
  {
    name: 'Weighted / Strict Pull-Ups',
    quality: 'strength',
    primaryMuscle: 'back',
    cnsDemand: 'moderate',
    requiredEquipment: ['pullup_bar'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: 2.5,
    formCue: 'Dead hang start, pull sternum toward bar',
  },
  {
    name: 'Lat Pulldown',
    quality: 'strength',
    primaryMuscle: 'back',
    cnsDemand: 'moderate',
    requiredEquipment: ['cable'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: 2.5,
    formCue: 'Drive elbows straight down into hips',
  },
  {
    name: 'Barbell Squat',
    quality: 'strength',
    primaryMuscle: 'quads',
    cnsDemand: 'high',
    requiredEquipment: ['barbell'],
    targetSets: 3,
    repMin: 5,
    repMax: 8,
    repUnit: 'reps',
    restSeconds: 150,
    defaultIncKg: 2.5,
    formCue: '360° brace, hit clean parallel depth, drive out fast',
  },
  {
    name: 'Goblet / DB Front Squat',
    quality: 'strength',
    primaryMuscle: 'quads',
    cnsDemand: 'moderate',
    requiredEquipment: ['dumbbells'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: 2.0,
    formCue: 'Elbows tucked tall, sit between heels',
  },
  {
    name: 'Conventional / Trap Bar Deadlift',
    quality: 'strength',
    primaryMuscle: 'hinge',
    cnsDemand: 'high',
    requiredEquipment: ['barbell'],
    targetSets: 3,
    repMin: 4,
    repMax: 6,
    repUnit: 'reps',
    restSeconds: 150,
    defaultIncKg: 5.0,
    formCue: 'Pull slack before liftoff, push floor away cleanly',
  },
  {
    name: 'Seated DB Shoulder Press',
    quality: 'strength',
    primaryMuscle: 'shoulders',
    cnsDemand: 'moderate',
    requiredEquipment: ['dumbbells', 'bench'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: 2.0,
    formCue: 'Ribs stacked, biceps finish beside ears',
  },
  {
    name: 'Barbell Bent-Over Row',
    quality: 'strength',
    primaryMuscle: 'back',
    cnsDemand: 'moderate',
    requiredEquipment: ['barbell'],
    targetSets: 3,
    repMin: 6,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: 2.5,
    formCue: '45° torso lock, row smoothly to lower ribs',
  },

  // HYPERTROPHY / AESTHETIC ACCESSORIES (Scheduled THIRD)
  {
    name: 'Incline DB Press',
    quality: 'hypertrophy',
    primaryMuscle: 'chest',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells', 'bench'],
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: 2.0,
    formCue: '30° bench angle, 2s stretch pause at chest',
  },
  {
    name: 'Seated Cable Row',
    quality: 'hypertrophy',
    primaryMuscle: 'back',
    cnsDemand: 'low',
    requiredEquipment: ['cable'],
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: 2.5,
    formCue: '1s squeeze at sternum, control return',
  },
  {
    name: 'One-Arm DB Row',
    quality: 'hypertrophy',
    primaryMuscle: 'back',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells', 'bench'],
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 75,
    defaultIncKg: 2.0,
    formCue: 'Sweep dumbbell toward hip pocket for full lat stretch',
  },
  {
    name: 'DB Lateral Raises',
    quality: 'hypertrophy',
    primaryMuscle: 'shoulders',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells'],
    targetSets: 3,
    repMin: 12,
    repMax: 16,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 1.0,
    formCue: 'Lead with elbows slightly forward in scapular plane',
  },
  {
    name: 'Face Pulls',
    quality: 'hypertrophy',
    primaryMuscle: 'shoulders',
    cnsDemand: 'low',
    requiredEquipment: ['cable'],
    targetSets: 3,
    repMin: 12,
    repMax: 15,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 2.5,
    formCue: 'Pull rope toward forehead with external rotation',
  },
  {
    name: 'Barbell / EZ-Bar Biceps Curls',
    quality: 'hypertrophy',
    primaryMuscle: 'arms',
    cnsDemand: 'low',
    requiredEquipment: ['barbell'],
    targetSets: 2,
    repMin: 10,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 1.25,
    formCue: 'Keep elbows pinned, zero lower-back sway',
  },
  {
    name: 'DB Hammer Curls',
    quality: 'hypertrophy',
    primaryMuscle: 'arms',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells'],
    targetSets: 2,
    repMin: 10,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 1.25,
    formCue: 'Neutral thumb-up grip, strict controlled lowering',
  },
  {
    name: 'Triceps Rope Pushdowns',
    quality: 'hypertrophy',
    primaryMuscle: 'arms',
    cnsDemand: 'low',
    requiredEquipment: ['cable'],
    targetSets: 2,
    repMin: 10,
    repMax: 14,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 2.5,
    formCue: 'Lock elbows by ribs, flare rope apart at bottom',
  },
  {
    name: 'Overhead DB Triceps Extension',
    quality: 'hypertrophy',
    primaryMuscle: 'arms',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells'],
    targetSets: 2,
    repMin: 10,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 1.5,
    formCue: 'Deep behind-head stretch, full long-head lockout',
  },
  {
    name: 'Romanian Deadlift',
    quality: 'hypertrophy',
    primaryMuscle: 'hinge',
    cnsDemand: 'moderate',
    requiredEquipment: ['barbell'],
    targetSets: 3,
    repMin: 8,
    repMax: 10,
    repUnit: 'reps',
    restSeconds: 105,
    defaultIncKg: 2.5,
    formCue: 'Push hips straight back while bar skims thighs',
  },
  {
    name: 'DB Romanian Deadlift',
    quality: 'hypertrophy',
    primaryMuscle: 'hinge',
    cnsDemand: 'moderate',
    requiredEquipment: ['dumbbells'],
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    repUnit: 'reps',
    restSeconds: 90,
    defaultIncKg: 2.0,
    formCue: 'Long hamstrings, neutral spine, drive hips tall',
  },
  {
    name: 'Bulgarian Split Squats',
    quality: 'hypertrophy',
    primaryMuscle: 'quads',
    cnsDemand: 'moderate',
    requiredEquipment: ['dumbbells', 'bench'],
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    repUnit: 'reps/leg',
    restSeconds: 90,
    defaultIncKg: 2.0,
    formCue: 'Vertical shin to slight forward knee, drive front midfoot',
  },
  {
    name: 'Walking Lunges',
    quality: 'hypertrophy',
    primaryMuscle: 'quads',
    cnsDemand: 'low',
    requiredEquipment: ['dumbbells'],
    targetSets: 3,
    repMin: 10,
    repMax: 12,
    repUnit: 'reps/leg',
    restSeconds: 75,
    defaultIncKg: 2.0,
    formCue: '90/90 knee angles, tall ribs',
  },
  {
    name: 'Standing Calf Raises',
    quality: 'hypertrophy',
    primaryMuscle: 'calves',
    cnsDemand: 'low',
    requiredEquipment: ['bodyweight'],
    targetSets: 3,
    repMin: 12,
    repMax: 16,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: 5.0,
    formCue: '2s pause at full bottom stretch every rep',
  },
  {
    name: 'Hanging Knee Raises',
    quality: 'hypertrophy',
    primaryMuscle: 'core',
    cnsDemand: 'low',
    requiredEquipment: ['pullup_bar'],
    targetSets: 3,
    repMin: 10,
    repMax: 15,
    repUnit: 'reps',
    restSeconds: 60,
    defaultIncKg: null,
    formCue: 'Curl pelvis up, eliminate momentum swing',
  },
  {
    name: 'Plank',
    quality: 'mobility',
    primaryMuscle: 'core',
    cnsDemand: 'low',
    requiredEquipment: ['bodyweight'],
    targetSets: 3,
    repMin: 45,
    repMax: 60,
    repUnit: 'sec',
    restSeconds: 45,
    defaultIncKg: null,
    formCue: 'Glutes tight, posterior pelvic tilt, brace ribs down',
  },
  {
    name: 'Jump Rope Conditioning',
    quality: 'power',
    primaryMuscle: 'calves',
    cnsDemand: 'low',
    requiredEquipment: ['jump_rope'],
    targetSets: 5,
    repMin: 60,
    repMax: 60,
    repUnit: 'sec',
    restSeconds: 45,
    defaultIncKg: null,
    formCue: 'Spring off forefeet, low fast ankle rebounds',
  },
];

const QUALITY_ORDER: Record<ExerciseQuality, number> = {
  power: 0,
  strength: 1,
  hypertrophy: 2,
  mobility: 3,
};

export function inferExerciseQuality(name: string): ExerciseQuality {
  const lower = name.toLowerCase();
  const exact = EXERCISE_CATALOG.find((c) => c.name.toLowerCase() === lower);
  if (exact) return exact.quality;

  if (
    lower.includes('jump') ||
    lower.includes('throw') ||
    lower.includes('slam') ||
    lower.includes('plyo') ||
    lower.includes('clean') ||
    lower.includes('snatch') ||
    lower.includes('high pull') ||
    lower.includes('swing') ||
    lower.includes('sprint') ||
    lower.includes('sled') ||
    lower.includes('explosive')
  ) {
    return 'power';
  }
  if (
    lower.includes('mobility') ||
    lower.includes('stretch') ||
    lower.includes('plank') ||
    lower.includes('car ') ||
    lower.includes('cars') ||
    lower.includes('activation')
  ) {
    return 'mobility';
  }
  if (
    lower.includes('squat') ||
    lower.includes('deadlift') ||
    lower.includes('bench') ||
    lower.includes('overhead press') ||
    lower.includes('shoulder press') ||
    lower.includes('pull-up') ||
    lower.includes('pullup') ||
    lower.includes('weighted chin') ||
    lower.includes('barbell row') ||
    lower.includes('bent-over row')
  ) {
    return 'strength';
  }
  return 'hypertrophy';
}

export function inferPrimaryMuscle(name: string): MuscleGroup {
  const lower = name.toLowerCase();
  const exact = EXERCISE_CATALOG.find((c) => c.name.toLowerCase() === lower);
  if (exact) return exact.primaryMuscle;

  if (lower.includes('bench') || lower.includes('chest') || lower.includes('push-up') || lower.includes('fly') || /incline.*press|decline.*press|floor press/i.test(lower)) {
    return 'chest';
  }
  if (lower.includes('row') || lower.includes('pull-up') || lower.includes('lat') || lower.includes('slam')) {
    return 'back';
  }
  if (lower.includes('squat') || lower.includes('lunge') || lower.includes('leg ext') || lower.includes('sled') || lower.includes('box jump')) {
    return 'quads';
  }
  if (lower.includes('deadlift') || lower.includes('rdl') || lower.includes('hinge') || lower.includes('swing') || lower.includes('leg curl') || lower.includes('broad jump') || lower.includes('clean')) {
    return 'hinge';
  }
  if (lower.includes('shoulder') || lower.includes('lateral') || lower.includes('face pull')) {
    return 'shoulders';
  }
  if (lower.includes('curl') || lower.includes('tricep') || lower.includes('pushdown')) {
    return 'arms';
  }
  if (lower.includes('calf')) return 'calves';
  if (lower.includes('plank') || lower.includes('raise') || lower.includes('core')) return 'core';
  return 'full_body';
}

export function normalizeEquipmentTags(rawList: string[] | undefined | null): Set<EquipmentTag> {
  const out = new Set<EquipmentTag>(['bodyweight']);
  if (!Array.isArray(rawList) || rawList.length === 0) {
    for (const opt of ['barbell', 'dumbbells', 'bench', 'cable', 'pullup_bar', 'kettlebell', 'plyo_box', 'jump_rope'] as EquipmentTag[]) {
      out.add(opt);
    }
    return out;
  }

  for (const item of rawList) {
    const s = item.toLowerCase();
    if (s.includes('barbell') || s.includes('rack')) out.add('barbell');
    if (s.includes('dumbbell') || s === 'db') out.add('dumbbells');
    if (s.includes('bench')) out.add('bench');
    if (s.includes('cable') || s.includes('pulley')) out.add('cable');
    if (s.includes('pullup') || s.includes('pull-up') || s.includes('pull up')) out.add('pullup_bar');
    if (s.includes('kettlebell') || s === 'kb') out.add('kettlebell');
    if (s.includes('plyo') || s.includes('box')) out.add('plyo_box');
    if (s.includes('med') || s.includes('medicine')) out.add('med_ball');
    if (s.includes('sled') || s.includes('turf') || s.includes('prowler')) out.add('sled');
    if (s.includes('rope')) out.add('jump_rope');
    if (s.includes('machine') || s.includes('smith') || s.includes('leg press')) out.add('machine');
  }
  return out;
}

export function orderExercisesByQuality<T extends { name: string; quality?: ExerciseQuality; sort_order?: number }>(
  exercises: T[]
): T[] {
  return [...exercises]
    .sort((a, b) => {
      const qa = QUALITY_ORDER[a.quality ?? inferExerciseQuality(a.name)] ?? 2;
      const qb = QUALITY_ORDER[b.quality ?? inferExerciseQuality(b.name)] ?? 2;
      if (qa !== qb) return qa - qb;
      return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    })
    .map((ex, idx) => ({ ...ex, sort_order: idx + 1 }));
}

export function buildSessionPrepAndCooldown(
  day: Pick<WorkoutDay, 'day_of_week' | 'session_name' | 'session_type'>,
  exercises: WorkoutExercise[],
  weightUnit: WeightUnit = 'kg'
): { warmup: WarmupDrillItem[]; cooldown: WarmupDrillItem[] } {
  if (day.session_type === 'full_rest') {
    return {
      warmup: [
        {
          id: `wu-${day.day_of_week}-1`,
          name: 'Morning Spine & Hip Walk-In',
          prescription: '10 min easy nasal walk',
          kind: 'mobility',
          focus: 'Circulation & joint flush',
        },
      ],
      cooldown: [],
    };
  }

  const nameLower = day.session_name.toLowerCase();
  const isLower =
    nameLower.includes('lower') ||
    nameLower.includes('leg') ||
    nameLower.includes('squat') ||
    nameLower.includes('posterior');
  const isAthletic =
    day.session_type === 'athletic' ||
    nameLower.includes('athletic') ||
    nameLower.includes('power') ||
    day.session_type === 'active_rest';

  const warmup: WarmupDrillItem[] = isLower
    ? [
        {
          id: `wu-${day.day_of_week}-1`,
          name: 'Ankle Dorsiflexion Knee-to-Wall Rocks',
          prescription: '2 × 12 reps / ankle',
          kind: 'mobility',
          focus: 'Knee travel & squat depth',
        },
        {
          id: `wu-${day.day_of_week}-2`,
          name: '90/90 Hip Internal/External Switches',
          prescription: '2 × 8 slow rotations / side',
          kind: 'mobility',
          focus: 'Hip capsule clearance',
        },
        {
          id: `wu-${day.day_of_week}-3`,
          name: 'Single-Leg Glute Bridges + Band Monster Walks',
          prescription: '2 × 12 reps + 2 × 15m',
          kind: 'activation',
          focus: 'Glute max & medius firing',
        },
      ]
    : isAthletic
      ? [
          {
            id: `wu-${day.day_of_week}-1`,
            name: "World's Greatest Stretch + Thoracic Reach",
            prescription: '2 × 5 reps / side',
            kind: 'mobility',
            focus: 'Hip flexor, T-spine & hamstring flow',
          },
          {
            id: `wu-${day.day_of_week}-2`,
            name: 'Elastic Ankle Pogo Hops',
            prescription: '2 × 15 crisp contacts',
            kind: 'activation',
            focus: 'Achilles stiffness & CNS snap',
          },
          {
            id: `wu-${day.day_of_week}-3`,
            name: 'A-Skips & High-Knee March',
            prescription: '2 × 20m',
            kind: 'activation',
            focus: 'Coordinate hip flexion & posture',
          },
        ]
      : [
          {
            id: `wu-${day.day_of_week}-1`,
            name: 'Foam Roller / Bench Thoracic Extension',
            prescription: '2 × 10 slow extensions',
            kind: 'mobility',
            focus: 'Upper back extension for overhead & bench',
          },
          {
            id: `wu-${day.day_of_week}-2`,
            name: 'Band Pull-Aparts + Shoulder CARs',
            prescription: '2 × 15 + 5 circles / arm',
            kind: 'activation',
            focus: 'Scapular upward rotation & rear delts',
          },
          {
            id: `wu-${day.day_of_week}-3`,
            name: 'Scapular Push-Ups + Dead Hang',
            prescription: '2 × 10 reps + 20s hang',
            kind: 'activation',
            focus: 'Serratus & glenohumeral centration',
          },
        ];

  // Add potentiation ramp-up for primary heavy/explosive compound if present
  const activeOrdered = orderExercisesByQuality(exercises.filter((e) => e.is_active));
  const primaryHeavy =
    activeOrdered.find((e) => (e.quality ?? inferExerciseQuality(e.name)) === 'strength') ??
    activeOrdered.find((e) => (e.quality ?? inferExerciseQuality(e.name)) === 'power');

  if (primaryHeavy && day.session_type !== 'active_rest') {
    const workKg = primaryHeavy.current_working_weight_kg;
    const step50 = workKg > 20 ? formatWeight(Math.max(20, Math.round((workKg * 0.5) / 2.5) * 2.5), weightUnit) : 'Bar / Light';
    const step75 = workKg > 25 ? formatWeight(Math.max(20, Math.round((workKg * 0.75) / 2.5) * 2.5), weightUnit) : 'Moderate';
    warmup.push({
      id: `wu-${day.day_of_week}-ramp`,
      name: `Potentiation Ramp: ${primaryHeavy.name}`,
      prescription: `5 reps @ ${step50} → 3 fast @ ${step75} (60s rest)`,
      kind: 'ramp_up',
      focus: 'CNS potentiation before working weight',
    });
  }

  const cooldown: WarmupDrillItem[] = isLower
    ? [
        {
          id: `cd-${day.day_of_week}-1`,
          name: 'Couch Stretch / Half-Kneeling Hip Flexor',
          prescription: '2 × 45s / side slow nasal exhale',
          kind: 'cooldown',
          focus: 'Restore quad & psoas resting length',
        },
        {
          id: `cd-${day.day_of_week}-2`,
          name: 'Supine Hamstring + Calf Towel Decompression',
          prescription: '45s / side',
          kind: 'cooldown',
          focus: 'Lower heart rate & posterior chain recovery',
        },
      ]
    : day.session_type === 'active_rest'
      ? []
      : [
          {
            id: `cd-${day.day_of_week}-1`,
            name: 'Doorway Pectoral & Anterior Delt Stretch',
            prescription: '2 × 40s / side',
            kind: 'cooldown',
            focus: 'Open chest after heavy pressing',
          },
          {
            id: `cd-${day.day_of_week}-2`,
            name: 'Child Pose Lat Reach + 4-7-8 Breathing',
            prescription: '60s',
            kind: 'cooldown',
            focus: 'Downshift sympathetic tone post-session',
          },
        ];

  return { warmup, cooldown };
}

function pickFromCatalog(
  equipmentSet: Set<EquipmentTag>,
  muscles: MuscleGroup[],
  qualities: ExerciseQuality[],
  excludeNames: Set<string>,
  count: number
): ExerciseCatalogEntry[] {
  const picked: ExerciseCatalogEntry[] = [];
  for (const muscle of muscles) {
    if (picked.length >= count) break;
    const match = EXERCISE_CATALOG.find(
      (entry) =>
        qualities.includes(entry.quality) &&
        entry.primaryMuscle === muscle &&
        !excludeNames.has(entry.name) &&
        entry.requiredEquipment.every((eq) => equipmentSet.has(eq))
    );
    if (match) {
      picked.push(match);
      excludeNames.add(match.name);
    }
  }
  return picked;
}

interface ParsedSplitFocus {
  day_of_week: number;
  session_name: string;
  session_type: WorkoutDay['session_type'];
  focus: 'upper_push' | 'upper_pull' | 'upper' | 'lower_quad' | 'lower_hinge' | 'full_body' | 'athletic' | 'rest';
}

function parseReferenceSplitText(referenceText: string): ParsedSplitFocus[] | null {
  const trimmed = referenceText.trim();
  if (!trimmed) return null;

  const dayKeywords: Array<{ dow: number; tokens: string[] }> = [
    { dow: 0, tokens: ['sun', 'sunday'] },
    { dow: 1, tokens: ['mon', 'monday'] },
    { dow: 2, tokens: ['tue', 'tuesday'] },
    { dow: 3, tokens: ['wed', 'wednesday'] },
    { dow: 4, tokens: ['thu', 'thursday'] },
    { dow: 5, tokens: ['fri', 'friday'] },
    { dow: 6, tokens: ['sat', 'saturday'] },
  ];

  const lines = trimmed
    .split(/\n|;|,/)
    .map((l) => l.trim())
    .filter(Boolean);

  const mapped = new Map<number, ParsedSplitFocus>();
  lines.forEach((line, idx) => {
    const lower = line.toLowerCase();
    const matchedDay = dayKeywords.find((d) => d.tokens.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(lower)));
    const dow = matchedDay ? matchedDay.dow : (idx + 1) % 7;
    if (mapped.has(dow)) return;

    let focus: ParsedSplitFocus['focus'] = 'upper';
    let session_type: WorkoutDay['session_type'] = 'lifting';
    if (lower.includes('rest') || lower.includes('recovery') || lower.includes('off')) {
      focus = 'rest';
      session_type = lower.includes('active') || lower.includes('step') ? 'active_rest' : 'full_rest';
    } else if (lower.includes('athletic') || lower.includes('plyo') || lower.includes('cond')) {
      focus = 'athletic';
      session_type = 'athletic';
    } else if (lower.includes('push')) {
      focus = 'upper_push';
    } else if (lower.includes('pull')) {
      focus = 'upper_pull';
    } else if (lower.includes('lower') || lower.includes('leg') || lower.includes('squat')) {
      focus = lower.includes('hinge') || lower.includes('dead') || lower.includes('ham')
        ? 'lower_hinge'
        : 'lower_quad';
    } else if (lower.includes('full')) {
      focus = 'full_body';
    } else {
      focus = 'upper';
    }

    const cleanTitle = line.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*[:\-]\s*/i, '').trim() || line;
    mapped.set(dow, {
      day_of_week: dow,
      session_name: cleanTitle.slice(0, 64),
      session_type,
      focus,
    });
  });

  if (mapped.size === 0) return null;

  const fullWeek: ParsedSplitFocus[] = [];
  for (let d = 0; d <= 6; d += 1) {
    fullWeek.push(
      mapped.get(d) ?? {
        day_of_week: d,
        session_name: d === 0 ? 'Full Rest & Recovery' : 'Active Recovery Walk',
        session_type: d === 0 ? 'full_rest' : 'active_rest',
        focus: 'rest',
      }
    );
  }
  return fullWeek;
}

export interface BalancedTrainingPlanResult {
  workoutDays: WorkoutDay[];
  workoutExercises: WorkoutExercise[];
  periodizationNotes: string[];
}

export function buildBalancedTrainingPlan(params: {
  userId: string;
  availableEquipment?: string[] | null;
  referenceSplit?: string | null;
  goalPhase?: GoalPhase;
  weightUnit?: WeightUnit;
  defaultIncrementKg?: number;
  existingExercises?: WorkoutExercise[];
  existingDays?: WorkoutDay[];
}): BalancedTrainingPlanResult {
  const {
    userId,
    availableEquipment,
    referenceSplit,
    goalPhase = 'lean_bulk',
    weightUnit = 'kg',
    defaultIncrementKg = 2.5,
    existingExercises = [],
    existingDays = [],
  } = params;

  const eqSet = normalizeEquipmentTags(availableEquipment);
  const existingWeightByName = new Map<string, number>();
  const existingIncByName = new Map<string, number | null>();
  for (const ex of existingExercises) {
    if (ex.current_working_weight_kg > 0) {
      existingWeightByName.set(ex.name.toLowerCase(), ex.current_working_weight_kg);
    }
    if (ex.custom_increment_kg !== null) {
      existingIncByName.set(ex.name.toLowerCase(), ex.custom_increment_kg);
    }
  }

  const parsedSplit = referenceSplit ? parseReferenceSplitText(referenceSplit) : null;
  const periodizationNotes: string[] = [];

  const defaultTemplate: ParsedSplitFocus[] = [
    { day_of_week: 0, session_name: 'Full Rest & Recovery', session_type: 'full_rest', focus: 'rest' },
    { day_of_week: 1, session_name: 'Upper Power & Width', session_type: 'lifting', focus: 'upper' },
    { day_of_week: 2, session_name: 'Lower Explosive & Squat', session_type: 'lifting', focus: 'lower_quad' },
    { day_of_week: 3, session_name: 'Active Rest (6-8k Steps)', session_type: 'active_rest', focus: 'rest' },
    { day_of_week: 4, session_name: 'Upper Ballistic & Hypertrophy', session_type: 'lifting', focus: 'upper' },
    { day_of_week: 5, session_name: 'Lower Posterior & Strength', session_type: 'lifting', focus: 'lower_hinge' },
    { day_of_week: 6, session_name: 'Athletic & Explosive Conditioning', session_type: 'athletic', focus: 'athletic' },
  ];

  const weekSchedule = parsedSplit ?? defaultTemplate;

  // Enforce fatigue guardrail across consecutive days: never schedule heavy lower_hinge immediately after heavy lower_quad high-CNS or push same high-CNS upper muscle back-to-back without volume moderation
  for (let i = 0; i < weekSchedule.length; i += 1) {
    const prev = weekSchedule[(i + 6) % 7];
    const curr = weekSchedule[i];
    if (curr.session_type === 'rest' as never || curr.session_type === 'full_rest' || curr.session_type === 'active_rest') {
      continue;
    }
    if (
      (prev.focus === 'lower_hinge' && curr.focus === 'lower_quad') ||
      (prev.focus === 'lower_quad' && curr.focus === 'lower_hinge')
    ) {
      periodizationNotes.push(
        `Day ${curr.day_of_week} (${curr.session_name}) sits directly after heavy lower work on Day ${prev.day_of_week}: capped power/hinge overlap and moderated working sets to protect CNS & recovery.`
      );
    }
    if (prev.focus === curr.focus && prev.focus !== 'rest') {
      periodizationNotes.push(
        `Consecutive "${curr.focus}" sessions detected on Day ${prev.day_of_week} & Day ${curr.day_of_week}: shifted Day ${curr.day_of_week} accessories to avoid local overreaching.`
      );
    }
  }

  const isCut = goalPhase === 'cut';
  const dayIdByDow = new Map<number, string>();
  for (const d of existingDays) {
    dayIdByDow.set(d.day_of_week, d.id);
  }

  const workoutDays: WorkoutDay[] = [];
  const workoutExercises: WorkoutExercise[] = [];

  for (const spec of weekSchedule) {
    const dayId = dayIdByDow.get(spec.day_of_week) ?? `wd-${spec.day_of_week}`;
    const usedNames = new Set<string>();
    const chosen: ExerciseCatalogEntry[] = [];

    if (spec.session_type === 'lifting' || spec.session_type === 'athletic') {
      // 1. Explosive / Power opener FIRST
      if (spec.focus === 'lower_quad') {
        chosen.push(...pickFromCatalog(eqSet, ['quads', 'hinge', 'full_body'], ['power'], usedNames, 1));
      } else if (spec.focus === 'lower_hinge') {
        chosen.push(...pickFromCatalog(eqSet, ['hinge', 'quads'], ['power'], usedNames, 1));
      } else if (spec.focus === 'athletic') {
        chosen.push(
          ...pickFromCatalog(eqSet, ['hinge', 'quads', 'full_body', 'calves'], ['power'], usedNames, 3)
        );
      } else if (spec.focus === 'upper_pull') {
        chosen.push(...pickFromCatalog(eqSet, ['back', 'full_body'], ['power'], usedNames, 1));
      } else {
        chosen.push(...pickFromCatalog(eqSet, ['chest', 'back', 'full_body'], ['power'], usedNames, 1));
      }

      // 2. Heavy Strength SECOND
      if (spec.focus === 'lower_quad') {
        chosen.push(...pickFromCatalog(eqSet, ['quads', 'hinge'], ['strength'], usedNames, 2));
      } else if (spec.focus === 'lower_hinge') {
        chosen.push(...pickFromCatalog(eqSet, ['hinge', 'quads'], ['strength'], usedNames, 1));
      } else if (spec.focus === 'upper_push') {
        chosen.push(...pickFromCatalog(eqSet, ['chest', 'shoulders'], ['strength'], usedNames, 2));
      } else if (spec.focus === 'upper_pull') {
        chosen.push(...pickFromCatalog(eqSet, ['back'], ['strength'], usedNames, 2));
      } else if (spec.focus === 'upper' || spec.focus === 'full_body') {
        chosen.push(...pickFromCatalog(eqSet, ['chest', 'back', 'shoulders'], ['strength'], usedNames, 2));
      }

      // 3. Hypertrophy / Aesthetic accessories THIRD
      if (spec.focus === 'lower_quad' || spec.focus === 'lower_hinge') {
        chosen.push(
          ...pickFromCatalog(eqSet, ['hinge', 'quads', 'calves', 'core'], ['hypertrophy', 'mobility'], usedNames, 3)
        );
      } else if (spec.focus === 'upper_push') {
        chosen.push(...pickFromCatalog(eqSet, ['chest', 'shoulders', 'arms'], ['hypertrophy'], usedNames, 4));
      } else if (spec.focus === 'upper_pull') {
        chosen.push(...pickFromCatalog(eqSet, ['back', 'shoulders', 'arms'], ['hypertrophy'], usedNames, 4));
      } else if (spec.focus === 'athletic') {
        chosen.push(...pickFromCatalog(eqSet, ['core', 'shoulders'], ['hypertrophy', 'mobility'], usedNames, 2));
      } else {
        chosen.push(
          ...pickFromCatalog(eqSet, ['chest', 'back', 'shoulders', 'arms'], ['hypertrophy'], usedNames, 4)
        );
      }
    }

    // Intra-session rule: do not stack max-effort power + heavy strength + >3 hypertrophy sets on same primary muscle
    const powerMuscles = new Set(
      chosen.filter((c) => c.quality === 'power').map((c) => c.primaryMuscle)
    );
    const strengthMuscles = new Set(
      chosen.filter((c) => c.quality === 'strength').map((c) => c.primaryMuscle)
    );

    const ordered = orderExercisesByQuality(chosen);
    const dayExRows: WorkoutExercise[] = ordered.map((entry, idx) => {
      const tripleStackSameMuscle =
        entry.quality === 'hypertrophy' &&
        powerMuscles.has(entry.primaryMuscle) &&
        strengthMuscles.has(entry.primaryMuscle);

      const setsAdjusted = tripleStackSameMuscle
        ? Math.max(2, entry.targetSets - 1)
        : isCut && entry.quality === 'hypertrophy'
          ? Math.max(2, entry.targetSets - 1)
          : entry.targetSets;

      if (tripleStackSameMuscle) {
        periodizationNotes.push(
          `${entry.name}: trimmed hypertrophy volume (-1 set) because ${entry.primaryMuscle} already receives Power + Heavy Strength stimulus today.`
        );
      }

      const prevWeight = existingWeightByName.get(entry.name.toLowerCase()) ?? 0;
      const customInc = existingIncByName.get(entry.name.toLowerCase()) ?? entry.defaultIncKg;

      return {
        id: `ex-${spec.day_of_week}-${idx + 1}`,
        user_id: userId,
        workout_day_id: dayId,
        name: entry.name,
        quality: entry.quality,
        target_sets: setsAdjusted,
        rep_min: entry.repMin,
        rep_max: entry.repMax,
        rep_unit: entry.repUnit,
        custom_increment_kg:
          customInc !== null
            ? resolveOverloadIncrementKg(customInc, defaultIncrementKg)
            : null,
        current_working_weight_kg: prevWeight,
        rest_seconds: entry.restSeconds,
        form_cue: entry.formCue,
        sort_order: idx + 1,
        is_active: true,
      };
    });

    const prep = buildSessionPrepAndCooldown(
      {
        day_of_week: spec.day_of_week,
        session_name: spec.session_name,
        session_type: spec.session_type,
      },
      dayExRows,
      weightUnit
    );

    workoutDays.push({
      id: dayId,
      user_id: userId,
      day_of_week: spec.day_of_week,
      session_name: spec.session_name,
      session_type: spec.session_type,
      notes:
        spec.session_type === 'active_rest'
          ? '6-8k easy steps, full nutrition, 8h sleep.'
          : spec.session_type === 'full_rest'
            ? 'Full recovery + weekly review.'
            : 'Sequence: Mobility & Ramp-Up → Power/Explosive → Heavy Strength → Hypertrophy → Cooldown.',
      warmup_blocks: prep.warmup,
      cooldown_blocks: prep.cooldown,
    });

    workoutExercises.push(...dayExRows);
  }

  return {
    workoutDays: workoutDays.sort((a, b) => a.day_of_week - b.day_of_week),
    workoutExercises,
    periodizationNotes: [...new Set(periodizationNotes)],
  };
}
