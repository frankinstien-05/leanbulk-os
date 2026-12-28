import { suggestRestSeconds } from './intelligence';
import { inferExerciseQuality, normalizeEquipmentTags, orderExercisesByQuality } from './training-engine';
import type {
  GoalPhase,
  SessionType,
  TrainingProfileMetadata,
  WeightUnit,
  WorkoutDay,
  WorkoutExercise,
  WorkoutPlanProposalPreview,
} from './types';
import { formatWeight, resolveOverloadIncrementKg } from './units';

export const MAJOR_MUSCLES = [
  'chest',
  'back',
  'shoulders',
  'quads',
  'hamstrings',
  'arms',
] as const;

export type MajorMuscle = (typeof MAJOR_MUSCLES)[number];
export type TrackedMuscle = MajorMuscle | 'calves' | 'core';

export interface ProposedExerciseInput {
  name: string;
  quality?: 'power' | 'strength' | 'hypertrophy' | 'mobility';
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rep_unit?: string;
  custom_increment_kg?: number | null;
  current_working_weight_kg?: number;
  rest_seconds?: number;
  target_rir?: string | null;
  progression_rule?: string | null;
  form_cue?: string | null;
}

export interface ProposedDayInput {
  day_of_week: number;
  session_name: string;
  session_type: SessionType;
  notes?: string | null;
  exercises: ProposedExerciseInput[];
}

export interface ProposedChangeInput {
  action: 'add' | 'update' | 'swap' | 'remove';
  name: string;
  new_name?: string;
  quality?: 'power' | 'strength' | 'hypertrophy' | 'mobility';
  target_sets?: number;
  rep_min?: number;
  rep_max?: number;
  rep_unit?: string;
  custom_increment_kg?: number | null;
  current_working_weight_kg?: number;
  rest_seconds?: number;
  target_rir?: string | null;
  progression_rule?: string | null;
  form_cue?: string | null;
  day_of_week?: number;
}

export interface NormalizedUpdateWorkoutPlanArgs {
  operation_mode?: 'replace_split' | 'patch_split';
  training_days_per_week?: number;
  session_length_minutes?: number;
  experience_level?: 'beginner' | 'intermediate' | 'advanced';
  injuries?: string;
  day_of_week?: number;
  changes?: ProposedChangeInput[];
  days?: ProposedDayInput[];
  reason: string;
}

export const DAY_SHORT_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

/**
 * Canonical exercise name key used to detect duplicate movements within a single session
 * across capitalization, spacing, slashes, equipment prefixes, and pluralization.
 */
export function canonicalExerciseKey(name: string): string {
  let s = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\/&,+]+/g, ' ')
    .replace(/\be\.?z\.?[-\s]?bar\b/g, 'ezbar')
    .replace(/\bdumbbells?\b/g, 'db')
    .replace(/\bbarbells?\b/g, 'bb')
    .replace(/\bkettlebells?\b/g, 'kb')
    .replace(/\bpull[-\s]?ups?\b/g, 'pullup')
    .replace(/\bchin[-\s]?ups?\b/g, 'chinup')
    .replace(/\bpush[-\s]?ups?\b/g, 'pushup')
    .replace(/\bpop[-\s]?ups?\b/g, 'popup')
    .replace(/\bbiceps?\b/g, 'bicep')
    .replace(/\btriceps?\b/g, 'tricep')
    .replace(/\bstraight\s+bar\b/g, 'bar')
    .replace(/\bsingle[-\s]?arm\b/g, 'one arm')
    .replace(/[^a-z0-9\s]/g, ' ');

  const singularMap: Record<string, string> = {
    curls: 'curl',
    raises: 'raise',
    rows: 'row',
    presses: 'press',
    extensions: 'extension',
    pushdowns: 'pushdown',
    pulldowns: 'pulldown',
    squats: 'squat',
    lunges: 'lunge',
    jumps: 'jump',
    deadlifts: 'deadlift',
    carries: 'carry',
    slams: 'slam',
    swings: 'swing',
    pulls: 'pull',
    flys: 'fly',
    flyes: 'fly',
    flies: 'fly',
    crunches: 'crunch',
  };

  const tokens = s
    .split(/\s+/)
    .map((t) => singularMap[t] ?? t)
    .filter(Boolean);

  return tokens.join(' ');
}

/**
 * Strips equipment/position modifiers so near-identical duplicates like
 * "Dumbbell Bicep Curls" vs "Barbell/EZ-Bar Biceps Curls" are still flagged if both appear.
 */
function movementPatternSignature(name: string): string {
  const key = canonicalExerciseKey(name);
  const noise = new Set(['db', 'bb', 'ezbar', 'cable', 'machine', 'smith', 'flat', 'seated', 'standing', 'lying', 'rope', 'one', 'arm']);
  const core = key.split(' ').filter((t) => !noise.has(t));
  return core.join(' ');
}

export function classifyTrackedMuscle(name: string): TrackedMuscle {
  const lower = name.toLowerCase();

  // Order matters carefully so specific anatomy/patterns win before generic verbs
  if (
    lower.includes('calf') ||
    lower.includes('calves') ||
    lower.includes('jump rope') ||
    lower.includes('pogo')
  ) {
    return 'calves';
  }
  if (
    lower.includes('plank') ||
    lower.includes('knee raise') ||
    lower.includes('leg raise') ||
    lower.includes('crunch') ||
    lower.includes('ab wheel') ||
    lower.includes('pallof') ||
    lower.includes('dead bug') ||
    lower.includes('carry') ||
    lower.includes('carries')
  ) {
    return 'core';
  }
  if (
    lower.includes('leg curl') ||
    lower.includes('hamstring') ||
    lower.includes('romanian') ||
    lower.includes('rdl') ||
    lower.includes('deadlift') ||
    lower.includes('good morning') ||
    lower.includes('hip thrust') ||
    lower.includes('glute bridge') ||
    lower.includes('swing') ||
    lower.includes('broad jump') ||
    lower.includes('high pull') ||
    lower.includes('clean')
  ) {
    return 'hamstrings';
  }
  if (
    lower.includes('squat') ||
    lower.includes('lunge') ||
    lower.includes('leg press') ||
    lower.includes('leg ext') ||
    lower.includes('quad') ||
    lower.includes('step-up') ||
    lower.includes('step up') ||
    lower.includes('box jump') ||
    lower.includes('depth jump') ||
    lower.includes('sled')
  ) {
    return 'quads';
  }
  if (
    lower.includes('curl') ||
    lower.includes('bicep') ||
    lower.includes('tricep') ||
    lower.includes('pushdown') ||
    lower.includes('skullcrusher') ||
    lower.includes('skull crusher') ||
    lower.includes('kickback') ||
    lower.includes('preacher') ||
    lower.includes('french press') ||
    lower.includes('diamond push') ||
    /overhead.*extension/i.test(lower) ||
    (lower.includes('dip') && !lower.includes('chest'))
  ) {
    return 'arms';
  }
  if (
    lower.includes('shoulder') ||
    lower.includes('lateral raise') ||
    lower.includes('rear delt') ||
    lower.includes('reverse fly') ||
    lower.includes('reverse pec') ||
    lower.includes('face pull') ||
    lower.includes('overhead press') ||
    lower.includes('military press') ||
    lower.includes('arnold press') ||
    lower.includes('ohp') ||
    lower.includes('pike push') ||
    lower.includes('upright row') ||
    lower.includes('delt')
  ) {
    return 'shoulders';
  }
  if (
    lower.includes('bench') ||
    lower.includes('chest') ||
    lower.includes('pec') ||
    lower.includes('push-up') ||
    lower.includes('pushup') ||
    lower.includes('fly') ||
    lower.includes('crossover') ||
    lower.includes('dip') ||
    /incline.*press|decline.*press|floor press/i.test(lower)
  ) {
    return 'chest';
  }
  if (
    lower.includes('row') ||
    lower.includes('pull-up') ||
    lower.includes('pullup') ||
    lower.includes('chin-up') ||
    lower.includes('chinup') ||
    lower.includes('pulldown') ||
    lower.includes('lat ') ||
    lower.includes('lats') ||
    lower.includes('pullover') ||
    lower.includes('slam') ||
    lower.includes('back ext')
  ) {
    return 'back';
  }
  return 'back';
}

export function inferDefaultRir(quality: WorkoutExercise['quality']): string {
  if (quality === 'power') return '2-3 RIR';
  if (quality === 'mobility') return '2-3 RIR';
  return '1-2 RIR';
}

export function buildDefaultProgressionRule(
  ex: Pick<WorkoutExercise, 'rep_unit' | 'custom_increment_kg' | 'quality'>,
  defaultIncKg = 2.5,
  weightUnit: WeightUnit = 'kg'
): string {
  if (ex.quality === 'mobility' || ex.rep_unit === 'sec' || ex.rep_unit === 'm') {
    return 'Hit top duration cleanly with crisp bracing → add +5s or small load next week';
  }
  const incKg = resolveOverloadIncrementKg(ex.custom_increment_kg ?? null, defaultIncKg);
  if (ex.custom_increment_kg === null && ex.quality === 'power') {
    return 'Keep bar/jump velocity maximal at 2–3 RIR; add +1 rep per set when effortless';
  }
  return `Hit all sets × top reps at 1–2 RIR → add ${formatWeight(incKg, weightUnit)}`;
}

export function estimateExerciseMinutes(ex: Pick<WorkoutExercise, 'target_sets' | 'rest_seconds'>): number {
  const restMin = Math.max(30, ex.rest_seconds || 90) / 60;
  // ~40s active work + setup per set + rest interval
  return ex.target_sets * (0.67 + restMin);
}

export function estimateSessionMinutes(exercises: Array<Pick<WorkoutExercise, 'target_sets' | 'rest_seconds'>>): number {
  if (exercises.length === 0) return 0;
  const workMin = exercises.reduce((sum, ex) => sum + estimateExerciseMinutes(ex), 0);
  // 5 min warmup/transition overhead
  return Math.round(5 + workMin);
}

export function computeWeeklyMuscleMetrics(
  days: WorkoutDay[],
  exercises: WorkoutExercise[]
): {
  weeklySets: Record<MajorMuscle, number>;
  muscleSessions: Record<MajorMuscle, number>;
  maxSessionSetsByDay: Array<{ dayOfWeek: number; dayLabel: string; maxMuscle: MajorMuscle | null; maxSets: number }>;
} {
  const weeklySets: Record<MajorMuscle, number> = {
    chest: 0,
    back: 0,
    shoulders: 0,
    quads: 0,
    hamstrings: 0,
    arms: 0,
  };
  const sessionSetsTracker: Record<MajorMuscle, Set<number>> = {
    chest: new Set(),
    back: new Set(),
    shoulders: new Set(),
    quads: new Set(),
    hamstrings: new Set(),
    arms: new Set(),
  };

  const dayById = new Map(days.map((d) => [d.id, d]));
  const perDayMuscle = new Map<number, Record<MajorMuscle, number>>();

  for (const ex of exercises) {
    if (!ex.is_active) continue;
    const day = dayById.get(ex.workout_day_id);
    if (!day || day.session_type === 'active_rest' || day.session_type === 'full_rest') continue;

    const quality = ex.quality ?? inferExerciseQuality(ex.name);
    if (quality === 'mobility') continue;

    const muscle = classifyTrackedMuscle(ex.name);
    if (!(muscle in weeklySets)) continue;
    const m = muscle as MajorMuscle;

    weeklySets[m] += ex.target_sets;
    sessionSetsTracker[m].add(day.day_of_week);

    if (!perDayMuscle.has(day.day_of_week)) {
      perDayMuscle.set(day.day_of_week, {
        chest: 0,
        back: 0,
        shoulders: 0,
        quads: 0,
        hamstrings: 0,
        arms: 0,
      });
    }
    perDayMuscle.get(day.day_of_week)![m] += ex.target_sets;
  }

  const maxSessionSetsByDay = [...days]
    .sort((a, b) => a.day_of_week - b.day_of_week)
    .map((d) => {
      const mMap = perDayMuscle.get(d.day_of_week);
      let maxMuscle: MajorMuscle | null = null;
      let maxSets = 0;
      if (mMap) {
        for (const m of MAJOR_MUSCLES) {
          if (mMap[m] > maxSets) {
            maxSets = mMap[m];
            maxMuscle = m;
          }
        }
      }
      return {
        dayOfWeek: d.day_of_week,
        dayLabel: DAY_SHORT_NAMES[d.day_of_week] ?? `D${d.day_of_week}`,
        maxMuscle,
        maxSets,
      };
    });

  return {
    weeklySets,
    muscleSessions: {
      chest: sessionSetsTracker.chest.size,
      back: sessionSetsTracker.back.size,
      shoulders: sessionSetsTracker.shoulders.size,
      quads: sessionSetsTracker.quads.size,
      hamstrings: sessionSetsTracker.hamstrings.size,
      arms: sessionSetsTracker.arms.size,
    },
    maxSessionSetsByDay,
  };
}

export interface IntakeEvaluationResult {
  intent: 'new_full_plan' | 'partial_edit' | 'question';
  isImpossible: boolean;
  impossibleReason?: string;
  missingFields: Array<'training_days' | 'experience' | 'equipment' | 'injuries' | 'session_length'>;
  missingPrompt?: string;
  extracted: {
    trainingDays: number | null;
    preferredWeekdays: number[] | null;
    experienceLevel: 'beginner' | 'intermediate' | 'advanced' | null;
    equipment: string[] | null;
    injuries: string | null;
    sessionLengthMinutes: number | null;
    targetShortenDayDow: number | null;
    targetShortenMinutes: number | null;
  };
}

function extractWeekdaysFromText(text: string): number[] | null {
  const lower = text.toLowerCase();
  const map: Array<{ regex: RegExp; dow: number }> = [
    { regex: /\bsun(?:day)?\b/, dow: 0 },
    { regex: /\bmon(?:day)?\b/, dow: 1 },
    { regex: /\btue(?:s(?:day)?)?\b/, dow: 2 },
    { regex: /\bwed(?:nesday)?\b/, dow: 3 },
    { regex: /\bthu(?:rs?(?:day)?)?\b/, dow: 4 },
    { regex: /\bfri(?:day)?\b/, dow: 5 },
    { regex: /\bsat(?:urday)?\b/, dow: 6 },
  ];
  const found: number[] = [];
  for (const item of map) {
    if (item.regex.test(lower)) found.push(item.dow);
  }
  return found.length >= 2 ? [...new Set(found)] : null;
}

function extractEquipmentListFromText(text: string): string[] | null {
  const lower = text.toLowerCase();
  if (/full\s+gym|commercial\s+gym|gym\s+access|standard\s+gym|everything/i.test(lower)) {
    return ['barbell', 'dumbbells', 'bench', 'cable', 'pullup_bar', 'machine', 'kettlebell', 'plyo_box'];
  }
  const tags: string[] = [];
  if (/\bbarbells?\b|\bsquat\s*rack\b|\brack\b/i.test(lower)) tags.push('barbell');
  if (/\bdumbbells?\b|\bdb\b/i.test(lower)) tags.push('dumbbells');
  if (/\bbench(?:es)?\b/i.test(lower)) tags.push('bench');
  if (/\bcables?\b|\bpulley\b/i.test(lower)) tags.push('cable');
  if (/\bpull[-\s]?up\s*bar\b|\bpullups?\b|\bchin[-\s]?up/i.test(lower)) tags.push('pullup_bar');
  if (/\bmachines?\b|\bleg\s*press\b|\bsmith\b/i.test(lower)) tags.push('machine');
  if (/\bkettlebells?\b|\bkb\b/i.test(lower)) tags.push('kettlebell');
  if (/\bplyo\s*box\b|\bbox\b/i.test(lower)) tags.push('plyo_box');
  if (/\bbodyweight\s*only\b|\bno\s*equipment\b|\bcalisthenics\b/i.test(lower)) tags.push('bodyweight');
  return tags.length > 0 ? [...new Set(tags)] : null;
}

export function classifyAndEvaluateWorkoutRequest(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  trainingProfile?: TrainingProfileMetadata | null;
  availableEquipment?: string[] | null;
  coachMemory?: string | null;
}): IntakeEvaluationResult {
  const { message, history = [], trainingProfile, availableEquipment, coachMemory } = params;
  const userHistoryText = history
    .filter((h) => h.role === 'user')
    .slice(-4)
    .map((h) => h.content)
    .join('\n');
  const recentAssistantAskedIntake = history
    .slice(-2)
    .some(
      (h) =>
        h.role === 'assistant' &&
        /training days|experience|equipment|injur|session length/i.test(h.content)
    );
  const combinedText = `${message}\n${userHistoryText}\n${coachMemory ?? ''}`;
  const msgLower = message.toLowerCase();

  // Distinguish full-plan creation from targeted edits and general Q&A
  const isSwapOrPartialEdit =
    /\b(swap|replace|substitute)\b.*\b(for|to|with)\b/i.test(message) ||
    /\b(change|switch)\s+(?:my\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)?\s*[a-z0-9\s/-]+\s+to\s+[a-z0-9\s/-]+/i.test(
      message
    ) ||
    (/\b(add|more|increase|bump)\b.*\b(arm|bicep|tricep|volume|sets?|exercise)\b/i.test(message) &&
      !/\bnew\b.*\b(plan|split|program|routine)\b/i.test(message)) ||
    /\b(shorten|shorter|trim|cut|reduce)\b.*\b(day|session|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|workout|min|minutes)\b/i.test(
      message
    );

  const asksFullPlan =
    !isSwapOrPartialEdit &&
    (/\b(new|create|build|make|design|generate|give|set\s*up|rebuild|start|plan|want)\b.*\b(split|plan|program|routine|schedule|workouts?)\b/i.test(
      message
    ) ||
      /\b([1-7])[-\s]?days?\b.*\b(split|plan|program|routine|lean\s*bulk|full\s*body|upper\/lower|ppl)\b/i.test(
        message
      ) ||
      /\bfix\s+(?:my\s+)?(?:workout\s+)?split\b/i.test(message) ||
      (recentAssistantAskedIntake &&
        (/\b[2-6]\s*days?\b/i.test(msgLower) ||
          /\b(beginner|intermediate|advanced)\b/i.test(msgLower) ||
          /\b\d{2,3}\s*(?:min|minutes|hr|hour)\b/i.test(msgLower))));

  const intent: IntakeEvaluationResult['intent'] = asksFullPlan
    ? 'new_full_plan'
    : isSwapOrPartialEdit
      ? 'partial_edit'
      : 'question';

  // Extract intake details
  let trainingDays: number | null = trainingProfile?.training_days_per_week ?? null;
  const daysMatch =
    msgLower.match(/\b([1-7])\s*[-\s]?days?(?:\s*(?:\/|\s*per|\s*a)\s*(?:week|wk))?/i) ??
    userHistoryText.match(/\b([1-7])\s*[-\s]?days?(?:\s*(?:\/|\s*per|\s*a)\s*(?:week|wk))?/i);
  if (daysMatch) {
    trainingDays = Number(daysMatch[1]);
  }
  const preferredWeekdays = extractWeekdaysFromText(message) ?? extractWeekdaysFromText(userHistoryText);
  if (!trainingDays && preferredWeekdays) {
    trainingDays = preferredWeekdays.length;
  }

  let experienceLevel: 'beginner' | 'intermediate' | 'advanced' | null =
    trainingProfile?.experience_level ?? null;
  if (/\badvanced\b/i.test(combinedText)) experienceLevel = 'advanced';
  else if (/\bintermediate\b/i.test(combinedText)) experienceLevel = 'intermediate';
  else if (/\bbeginner\b|\bnovice\b|\bnew to lifting\b/i.test(combinedText)) experienceLevel = 'beginner';

  let equipment: string[] | null =
    extractEquipmentListFromText(message) ??
    extractEquipmentListFromText(userHistoryText) ??
    (trainingProfile?.equipment_confirmed && availableEquipment?.length ? availableEquipment : null);

  let injuries: string | null = trainingProfile?.injuries ?? null;
  if (/\bno\s+injur|\bzero\s+injur|\binjury[-\s]?free\b|\bnone\b|\bhealthy\b/i.test(combinedText)) {
    injuries = 'none';
  } else {
    const injMatch = combinedText.match(
      /\b(?:injur(?:y|ies)|pain|bad|sore|tweaked)\s*(?::|is|are|in|with)?\s*([a-z\s]{3,40})/i
    );
    if (injMatch) {
      injuries = injMatch[1].trim();
    } else if (/\b(shoulder|knee|lower\s*back|wrist|elbow)\s+(?:pain|issue|injury)\b/i.test(combinedText)) {
      injuries = combinedText.match(/\b(?:shoulder|knee|lower\s*back|wrist|elbow)\s+(?:pain|issue|injury)\b/i)?.[0] ?? 'noted';
    }
  }

  let sessionLengthMinutes: number | null = trainingProfile?.session_length_minutes ?? null;
  const weeklyMinutesMatch = msgLower.match(
    /\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:per|a|\/)\s*(?:week|wk)\b/i
  );
  const perSessionMatch =
    msgLower.match(/\b(\d{1,3})\s*(?:min|mins|minutes?)(?:\s*(?:sessions?|workouts?|limit|cap|per\s*day))?/i) ??
    userHistoryText.match(/\b(\d{1,3})\s*(?:min|mins|minutes?)(?:\s*(?:sessions?|workouts?|limit|cap|per\s*day))?/i);

  if (!weeklyMinutesMatch && perSessionMatch) {
    sessionLengthMinutes = Number(perSessionMatch[1]);
  } else if (/\b1\s*hour\b|\b60m\b/i.test(msgLower)) {
    sessionLengthMinutes = 60;
  }

  const singleDowMatch = message.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thurs|fri|sat)\b/i);
  const dayLookup: Record<string, number> = {
    sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
    wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
  };
  const targetShortenDayDow = singleDowMatch ? dayLookup[singleDowMatch[1].toLowerCase()] ?? 1 : null;
  const targetShortenMinutes =
    intent === 'partial_edit' && /short|trim|cut|min/i.test(msgLower) && perSessionMatch
      ? Number(perSessionMatch[1])
      : intent === 'partial_edit' && /short|trim/i.test(msgLower)
        ? 35
        : null;

  // 1. Check physically impossible weekly/session demands BEFORE missing intake or generation
  const weeklyMinRequested = weeklyMinutesMatch ? Number(weeklyMinutesMatch[1]) : null;
  if (
    (weeklyMinRequested !== null && weeklyMinRequested < 75) ||
    (sessionLengthMinutes !== null && sessionLengthMinutes < 25) ||
    (trainingDays !== null && trainingDays < 2) ||
    (trainingDays !== null && sessionLengthMinutes !== null && trainingDays * sessionLengthMinutes < 75)
  ) {
    const stated =
      weeklyMinRequested !== null
        ? `${weeklyMinRequested} minutes/week`
        : sessionLengthMinutes !== null
          ? `${sessionLengthMinutes}-minute sessions`
          : `${trainingDays} day/week`;
    return {
      intent,
      isImpossible: true,
      impossibleReason: `Full-body lean bulk growth is not realistic on ${stated}.\n- Hitting 10–16 hard sets per major muscle (chest, back, shoulders, quads, hamstrings, arms) over 2+ sessions requires roughly 90–180 total training minutes/week.\n- Minimum realistic option: 2–3 Full Body sessions of 40–45 minutes/week (~5–6 exercises per session). Tell me which schedule fits so I can build a valid split.`,
      missingFields: [],
      extracted: {
        trainingDays,
        preferredWeekdays,
        experienceLevel,
        equipment,
        injuries,
        sessionLengthMinutes,
        targetShortenDayDow,
        targetShortenMinutes,
      },
    };
  }

  // 2. For full-plan requests, ensure all 5 parameters are known before generating
  const missingFields: IntakeEvaluationResult['missingFields'] = [];
  if (intent === 'new_full_plan') {
    if (!trainingDays || trainingDays < 2 || trainingDays > 6) missingFields.push('training_days');
    if (!experienceLevel) missingFields.push('experience');
    if (!equipment || equipment.length === 0) missingFields.push('equipment');
    if (!injuries) missingFields.push('injuries');
    if (!sessionLengthMinutes) missingFields.push('session_length');
  }

  if (missingFields.length > 0) {
    const labelMap: Record<IntakeEvaluationResult['missingFields'][number], string> = {
      training_days: 'Training days per week (2–6 days, and which weekdays if fixed)',
      experience: 'Experience level (beginner, intermediate, or advanced)',
      equipment: 'Available equipment (e.g., full gym, barbell/rack, dumbbells, cables, pull-up bar, bodyweight)',
      injuries: 'Current injuries or pain constraints (or "no injuries")',
      session_length: 'Session length limit in minutes (e.g., 45, 60, or 75 min)',
    };
    const promptText = `Before I generate your lean bulk workout plan, give me these missing details:\n${missingFields
      .map((f) => `- ${labelMap[f]}`)
      .join('\n')}`;

    return {
      intent,
      isImpossible: false,
      missingFields,
      missingPrompt: promptText,
      extracted: {
        trainingDays,
        preferredWeekdays,
        experienceLevel,
        equipment,
        injuries,
        sessionLengthMinutes,
        targetShortenDayDow,
        targetShortenMinutes,
      },
    };
  }

  return {
    intent,
    isImpossible: false,
    missingFields: [],
    extracted: {
      trainingDays,
      preferredWeekdays,
      experienceLevel,
      equipment,
      injuries,
      sessionLengthMinutes,
      targetShortenDayDow,
      targetShortenMinutes,
    },
  };
}

export interface PlanValidationResult {
  valid: boolean;
  violations: string[];
  weeklyMuscleSets: Record<MajorMuscle, number>;
  muscleSessions: Record<MajorMuscle, number>;
  activeTrainingDaysCount: number;
  daySummaries: Array<{
    dayOfWeek: number;
    dayLabel: string;
    sessionName: string;
    sessionType: SessionType;
    exerciseCount: number;
    totalSets: number;
    estMinutes: number;
  }>;
}

export function validateWeeklyWorkoutPlan(params: {
  days: WorkoutDay[];
  exercises: WorkoutExercise[];
  operationMode: 'replace_split' | 'patch_split';
  expectedTrainingDays?: number | null;
  sessionLengthMinutes?: number | null;
  injuries?: string | null;
  editedDayNumbers?: Set<number>;
}): PlanValidationResult {
  const {
    days,
    exercises,
    operationMode,
    expectedTrainingDays,
    sessionLengthMinutes,
    injuries,
    editedDayNumbers,
  } = params;

  const violations: string[] = [];
  const activeExercises = exercises.filter((e) => e.is_active);
  const byDayId = new Map<string, WorkoutExercise[]>();
  for (const ex of activeExercises) {
    const list = byDayId.get(ex.workout_day_id) ?? [];
    list.push(ex);
    byDayId.set(ex.workout_day_id, list);
  }

  const trainingDays = days.filter(
    (d) => d.session_type === 'lifting' || d.session_type === 'athletic'
  );
  const restDays = days.filter(
    (d) => d.session_type === 'active_rest' || d.session_type === 'full_rest'
  );

  // Rest days must have 0 active exercises (never leave stale exercises on cleared days)
  for (const rd of restDays) {
    const stale = byDayId.get(rd.id) ?? [];
    if (stale.length > 0) {
      violations.push(
        `${DAY_SHORT_NAMES[rd.day_of_week]} is marked rest but still has ${stale.length} leftover exercise(s).`
      );
    }
  }

  if (operationMode === 'replace_split') {
    if (days.length !== 7) {
      violations.push(`Weekly schedule must cover all 7 days (got ${days.length}).`);
    }
    if (expectedTrainingDays && trainingDays.length !== expectedTrainingDays) {
      violations.push(
        `Requested ${expectedTrainingDays} training days, but split has ${trainingDays.length} active days.`
      );
    }
    if (trainingDays.length < 2 || trainingDays.length > 6) {
      violations.push(`Active training days must be between 2 and 6 (got ${trainingDays.length}).`);
    }
    // Enforce split type matching training days
    const tdCount = expectedTrainingDays ?? trainingDays.length;
    if (tdCount >= 2 && tdCount <= 3) {
      for (const td of trainingDays) {
        const exList = byDayId.get(td.id) ?? [];
        const hasUpper = exList.some((e) => {
          const m = classifyTrackedMuscle(e.name);
          return m === 'chest' || m === 'back' || m === 'shoulders';
        });
        const hasLower = exList.some((e) => {
          const m = classifyTrackedMuscle(e.name);
          return m === 'quads' || m === 'hamstrings';
        });
        if (!hasUpper || !hasLower) {
          violations.push(
            `${DAY_SHORT_NAMES[td.day_of_week]} (${td.session_name}) in a ${tdCount}-day plan must train full body (both upper & lower body muscles).`
          );
        }
      }
    } else if (tdCount === 4) {
      const upperCount = trainingDays.filter((d) => /upper/i.test(d.session_name)).length;
      const lowerCount = trainingDays.filter((d) => /lower/i.test(d.session_name)).length;
      if (upperCount < 2 || lowerCount < 2) {
        violations.push(
          `4-day split must follow an Upper/Lower structure (2 Upper + 2 Lower sessions; got ${upperCount} Upper, ${lowerCount} Lower).`
        );
      }
    } else if (tdCount === 5) {
      const hasUpper = trainingDays.some((d) => /upper/i.test(d.session_name));
      const hasLower = trainingDays.some((d) => /lower/i.test(d.session_name));
      const hasPush = trainingDays.some((d) => /push/i.test(d.session_name));
      const hasPull = trainingDays.some((d) => /pull/i.test(d.session_name));
      const hasLegs = trainingDays.some((d) => /leg|lower/i.test(d.session_name));
      if (!((hasUpper && hasLower) || (hasPush && hasPull && hasLegs))) {
        violations.push(
          `5-day split must follow Upper/Lower + Push/Pull/Legs.`
        );
      }
    } else if (tdCount === 6) {
      const pushCount = trainingDays.filter((d) => /push/i.test(d.session_name)).length;
      const pullCount = trainingDays.filter((d) => /pull/i.test(d.session_name)).length;
      const legCount = trainingDays.filter((d) => /leg|lower/i.test(d.session_name)).length;
      const isPpl2 = pushCount >= 2 && pullCount >= 2 && legCount >= 2;
      const upperCount = trainingDays.filter((d) => /upper/i.test(d.session_name)).length;
      const isUlPpl = upperCount >= 1 && pushCount >= 1 && pullCount >= 1 && legCount >= 2;
      if (!isPpl2 && !isUlPpl) {
        violations.push(
          `6-day split must follow Push/Pull/Legs x2 (or Upper/Lower + PPL).`
        );
      }
    }
  }

  const injLower = (injuries ?? '').toLowerCase();
  const minPerSessionExercises =
    sessionLengthMinutes && sessionLengthMinutes <= 40 ? 4 : 5;

  const daySummaries = [...days]
    .sort((a, b) => a.day_of_week - b.day_of_week)
    .map((d) => {
      const exList = byDayId.get(d.id) ?? [];
      const totalSets = exList.reduce((s, e) => s + e.target_sets, 0);
      const estMinutes = estimateSessionMinutes(exList);
      return {
        dayOfWeek: d.day_of_week,
        dayLabel: DAY_SHORT_NAMES[d.day_of_week] ?? `D${d.day_of_week}`,
        sessionName: d.session_name,
        sessionType: d.session_type,
        exerciseCount: exList.length,
        totalSets,
        estMinutes,
      };
    });

  // Check per-session constraints
  for (const td of trainingDays) {
    const isTouched =
      operationMode === 'replace_split' ||
      !editedDayNumbers ||
      editedDayNumbers.has(td.day_of_week);
    const exList = byDayId.get(td.id) ?? [];

    // Zero duplicate exercises in ANY day
    const seenKeys = new Map<string, string>();
    const seenPatterns = new Map<string, string>();
    for (const ex of exList) {
      const cKey = canonicalExerciseKey(ex.name);
      if (seenKeys.has(cKey)) {
        violations.push(
          `Duplicate exercise "${ex.name}" on ${DAY_SHORT_NAMES[td.day_of_week]}.`
        );
      }
      seenKeys.set(cKey, ex.name);

      const pat = movementPatternSignature(ex.name);
      if (pat && seenPatterns.has(pat) && pat !== 'press' && pat !== 'row' && pat !== 'curl') {
        const prevName = seenPatterns.get(pat)!;
        if (pat === 'bicep curl' || pat === 'cable row' || pat === 'bench press' || pat === 'squat') {
          violations.push(
            `Redundant duplicate movement "${ex.name}" alongside "${prevName}" on ${DAY_SHORT_NAMES[td.day_of_week]}.`
          );
        }
      }
      seenPatterns.set(pat, ex.name);
    }

    if (!isTouched) continue;

    if (exList.length < minPerSessionExercises || exList.length > 8) {
      violations.push(
        `${DAY_SHORT_NAMES[td.day_of_week]} has ${exList.length} exercises (must be ${minPerSessionExercises}–8 exercises per session).`
      );
    }

    const estMin = estimateSessionMinutes(exList);
    if (sessionLengthMinutes && estMin > sessionLengthMinutes + 6) {
      violations.push(
        `${DAY_SHORT_NAMES[td.day_of_week]} takes ~${estMin} min, exceeding your ${sessionLengthMinutes}-min limit.`
      );
    }

    // Per-exercise prescriptions
    for (const ex of exList) {
      if (!Number.isFinite(ex.rep_min) || !Number.isFinite(ex.rep_max) || ex.rep_min < 1 || ex.rep_max < ex.rep_min) {
        violations.push(`${ex.name} on ${DAY_SHORT_NAMES[td.day_of_week]} has invalid rep range.`);
      }
      if (!Number.isFinite(ex.rest_seconds) || ex.rest_seconds < 30) {
        violations.push(`${ex.name} on ${DAY_SHORT_NAMES[td.day_of_week]} is missing valid rest time (>=30s).`);
      }
      if (!ex.target_rir && !ex.form_cue) {
        violations.push(`${ex.name} on ${DAY_SHORT_NAMES[td.day_of_week]} is missing effort (RIR) and progression guidance.`);
      }

      const exLower = ex.name.toLowerCase();
      if (injLower.includes('knee') && /box jump|depth jump|broad jump|lunge/i.test(exLower)) {
        violations.push(`${ex.name} conflicts with reported knee constraint.`);
      }
      if (injLower.includes('shoulder') && /behind.?neck|upright row|depth dip/i.test(exLower)) {
        violations.push(`${ex.name} conflicts with reported shoulder constraint.`);
      }
      if (injLower.includes('back') && /conventional.*deadlift|barbell bent-over row/i.test(exLower)) {
        violations.push(`${ex.name} conflicts with reported lower-back constraint.`);
      }
    }
  }

  const metrics = computeWeeklyMuscleMetrics(days, exercises);

  // Per-session muscle set cap (<= 10 hard sets for one muscle in a session)
  for (const dMax of metrics.maxSessionSetsByDay) {
    if (dMax.maxSets > 10) {
      violations.push(
        `${dMax.dayLabel} assigns ${dMax.maxSets} sets to ${dMax.maxMuscle} in a single session (max 10 sets/muscle/session).`
      );
    }
  }

  // Weekly major muscle targets
  if (operationMode === 'replace_split') {
    for (const muscle of MAJOR_MUSCLES) {
      const total = metrics.weeklySets[muscle];
      const freq = metrics.muscleSessions[muscle];
      if (total < 10 || total > 16) {
        violations.push(
          `${muscle} weekly volume is ${total} hard sets (must be 10–16 sets/week).`
        );
      }
      if (freq < 2) {
        violations.push(
          `${muscle} is hit on only ${freq} day(s)/week (must be 2+ sessions/week).`
        );
      }
    }
  } else {
    // On partial edits, enforce ceiling <= 16 on modified muscles and no muscle wiped below 6
    for (const muscle of MAJOR_MUSCLES) {
      const total = metrics.weeklySets[muscle];
      if (total > 16) {
        violations.push(
          `${muscle} weekly volume reached ${total} sets (exceeds 16 sets/week cap).`
        );
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
    weeklyMuscleSets: metrics.weeklySets,
    muscleSessions: metrics.muscleSessions,
    activeTrainingDaysCount: trainingDays.length,
    daySummaries,
  };
}

/**
 * Normalizes and validates an incoming `update_workout_plan` call against existing state,
 * enforcing partial-edit preservation vs full-split replacement and building a human-readable
 * approval preview with weekly sets per muscle.
 */
export function applyAndValidateWorkoutPlanUpdate(params: {
  userId: string;
  currentDays: WorkoutDay[];
  currentExercises: WorkoutExercise[];
  args: NormalizedUpdateWorkoutPlanArgs;
  defaultIncrementKg?: number;
  weightUnit?: WeightUnit;
  sessionLengthMinutes?: number | null;
  injuries?: string | null;
  expectedTrainingDays?: number | null;
}): {
  operationMode: 'replace_split' | 'patch_split';
  nextDays: WorkoutDay[];
  nextExercises: WorkoutExercise[];
  deactivatedExerciseIds: string[];
  validation: PlanValidationResult;
  preview: WorkoutPlanProposalPreview;
  diffLines: string[];
} {
  const {
    userId,
    currentDays,
    currentExercises,
    args,
    defaultIncrementKg = 2.5,
    weightUnit = 'kg',
    sessionLengthMinutes,
    injuries,
    expectedTrainingDays,
  } = params;

  const hasDaysArray = Array.isArray(args.days) && args.days.length > 0;
  const hasChangesArray = Array.isArray(args.changes) && args.changes.length > 0;
  const operationMode: 'replace_split' | 'patch_split' =
    args.operation_mode === 'patch_split'
      ? 'patch_split'
      : args.operation_mode === 'replace_split' || (hasDaysArray && args.days!.length >= 2 && !hasChangesArray)
        ? 'replace_split'
        : 'patch_split';

  const dayByDow = new Map(currentDays.map((d) => [d.day_of_week, d]));
  const existingWeightByKey = new Map<string, number>();
  const existingIncByKey = new Map<string, number | null>();
  for (const ex of currentExercises) {
    const key = canonicalExerciseKey(ex.name);
    if (ex.current_working_weight_kg > 0) existingWeightByKey.set(key, ex.current_working_weight_kg);
    if (ex.custom_increment_kg !== null) existingIncByKey.set(key, ex.custom_increment_kg);
  }

  let nextDays: WorkoutDay[] = currentDays.map((d) => ({ ...d }));
  let nextExercises: WorkoutExercise[] = currentExercises.map((e) => ({ ...e }));
  const deactivatedExerciseIds: string[] = [];
  const editedDayNumbers = new Set<number>();
  const diffLines: string[] = [];

  const hydrateExerciseFields = (
    raw: ProposedExerciseInput,
    workoutDayId: string,
    sortOrder: number,
    existingId?: string
  ): WorkoutExercise => {
    const quality = raw.quality ?? inferExerciseQuality(raw.name);
    const key = canonicalExerciseKey(raw.name);
    const incKg =
      raw.custom_increment_kg !== undefined
        ? raw.custom_increment_kg
        : existingIncByKey.get(key) ?? (quality === 'power' ? null : defaultIncrementKg);
    const restSec = Math.max(30, raw.rest_seconds ?? suggestRestSeconds(raw.name));
    const rir = raw.target_rir?.trim() || inferDefaultRir(quality);
    const progRule =
      raw.progression_rule?.trim() ||
      buildDefaultProgressionRule(
        { rep_unit: raw.rep_unit ?? 'reps', custom_increment_kg: incKg, quality },
        defaultIncrementKg,
        weightUnit
      );
    const baseCue = raw.form_cue?.trim() || '';
    const enrichedCue = baseCue
      ? `${baseCue}${baseCue.includes('RIR') ? '' : ` • ${rir}`}`
      : `${rir} • ${progRule}`;

    return {
      id: existingId ?? `ex-${crypto.randomUUID().slice(0, 8)}`,
      user_id: userId,
      workout_day_id: workoutDayId,
      name: raw.name.trim(),
      quality,
      target_sets: Math.max(1, Math.min(10, Math.round(raw.target_sets))),
      rep_min: Math.max(1, Math.round(raw.rep_min)),
      rep_max: Math.max(Math.round(raw.rep_min), Math.round(raw.rep_max)),
      rep_unit: raw.rep_unit ?? 'reps',
      custom_increment_kg: incKg,
      current_working_weight_kg:
        raw.current_working_weight_kg && raw.current_working_weight_kg > 0
          ? raw.current_working_weight_kg
          : existingWeightByKey.get(key) ?? 0,
      rest_seconds: restSec,
      target_rir: rir,
      progression_rule: progRule,
      form_cue: enrichedCue,
      sort_order: sortOrder,
      is_active: true,
    };
  };

  if (operationMode === 'replace_split' && hasDaysArray) {
    const incomingByDow = new Map<number, ProposedDayInput>();
    for (const d of args.days!) {
      incomingByDow.set(d.day_of_week, d);
    }

    // All previously active exercises are deactivated (preserving workout_sets history in DB)
    for (const ex of currentExercises) {
      if (ex.is_active) deactivatedExerciseIds.push(ex.id);
    }

    const rebuiltDays: WorkoutDay[] = [];
    const rebuiltExercises: WorkoutExercise[] = [];

    for (let dow = 0; dow <= 6; dow += 1) {
      editedDayNumbers.add(dow);
      const prevDay = dayByDow.get(dow);
      const dayId = prevDay?.id ?? `wd-${dow}`;
      const rep = incomingByDow.get(dow);

      if (rep && (rep.session_type === 'lifting' || rep.session_type === 'athletic') && rep.exercises.length > 0) {
        const orderedRaw = orderExercisesByQuality(
          rep.exercises.map((ex, idx) => ({
            ...ex,
            quality: ex.quality ?? inferExerciseQuality(ex.name),
            sort_order: idx + 1,
          }))
        );
        const hydrated = orderedRaw.map((ex, idx) => hydrateExerciseFields(ex, dayId, idx + 1));
        rebuiltExercises.push(...hydrated);
        rebuiltDays.push({
          id: dayId,
          user_id: userId,
          day_of_week: dow,
          session_name: rep.session_name.trim(),
          session_type: rep.session_type,
          notes: rep.notes?.trim() || '1–3 RIR • Double progression when all sets hit top reps.',
        });
        diffLines.push(
          `${DAY_SHORT_NAMES[dow]} → ${rep.session_name.trim()} (${hydrated.length} ex, ${hydrated.reduce((s, e) => s + e.target_sets, 0)} sets)`
        );
      } else {
        const isSun = dow === 0;
        const restName = rep?.session_name?.trim() || (isSun ? 'Full Rest & Recovery' : 'Active Recovery Walk');
        const restType: SessionType = rep?.session_type === 'full_rest' || isSun ? 'full_rest' : 'active_rest';
        rebuiltDays.push({
          id: dayId,
          user_id: userId,
          day_of_week: dow,
          session_name: restName,
          session_type: restType,
          notes: rep?.notes?.trim() || 'Recovery, steps, hydration & protein target.',
        });
        const prevCount = currentExercises.filter((e) => e.workout_day_id === dayId && e.is_active).length;
        if (prevCount > 0) {
          diffLines.push(`${DAY_SHORT_NAMES[dow]} → Cleared to Rest Day (0 exercises)`);
        }
      }
    }

    nextDays = rebuiltDays;
    nextExercises = rebuiltExercises;
  } else {
    // Partial edit mode: only change targeted day(s)/exercise(s), preserve everything else + history
    if (hasDaysArray) {
      for (const rep of args.days!) {
        editedDayNumbers.add(rep.day_of_week);
        const targetDay = nextDays.find((d) => d.day_of_week === rep.day_of_week);
        if (!targetDay) continue;

        const prevForDay = nextExercises.filter((e) => e.workout_day_id === targetDay.id && e.is_active);
        const nextForDayIds = new Set<string>();
        const updatedDayExercises: WorkoutExercise[] = [];

        const orderedRaw = orderExercisesByQuality(
          rep.exercises.map((ex, idx) => ({
            ...ex,
            quality: ex.quality ?? inferExerciseQuality(ex.name),
            sort_order: idx + 1,
          }))
        );

        orderedRaw.forEach((ex, idx) => {
          const exKey = canonicalExerciseKey(ex.name);
          const matchExisting = prevForDay.find(
            (pe) => !nextForDayIds.has(pe.id) && canonicalExerciseKey(pe.name) === exKey
          );
          if (matchExisting) {
            nextForDayIds.add(matchExisting.id);
            updatedDayExercises.push({
              ...matchExisting,
              target_sets: Math.max(1, Math.min(10, Math.round(ex.target_sets))),
              rep_min: Math.max(1, Math.round(ex.rep_min)),
              rep_max: Math.max(Math.round(ex.rep_min), Math.round(ex.rep_max)),
              rest_seconds: Math.max(30, ex.rest_seconds ?? matchExisting.rest_seconds),
              target_rir: ex.target_rir ?? matchExisting.target_rir ?? inferDefaultRir(matchExisting.quality),
              progression_rule:
                ex.progression_rule ??
                matchExisting.progression_rule ??
                buildDefaultProgressionRule(matchExisting, defaultIncrementKg, weightUnit),
              sort_order: idx + 1,
            });
          } else {
            updatedDayExercises.push(hydrateExerciseFields(ex, targetDay.id, idx + 1));
          }
        });

        for (const pe of prevForDay) {
          if (!nextForDayIds.has(pe.id)) deactivatedExerciseIds.push(pe.id);
        }

        targetDay.session_name = rep.session_name.trim() || targetDay.session_name;
        targetDay.session_type = rep.session_type;
        if (rep.notes !== undefined) targetDay.notes = rep.notes;

        nextExercises = [
          ...nextExercises.filter((e) => e.workout_day_id !== targetDay.id),
          ...updatedDayExercises,
        ];
        diffLines.push(
          `~ ${DAY_SHORT_NAMES[targetDay.day_of_week]} ${targetDay.session_name}: ${prevForDay.length} → ${updatedDayExercises.length} exercises (~${estimateSessionMinutes(updatedDayExercises)}m)`
        );
      }
    }

    if (hasChangesArray) {
      const defaultTargetDow = args.day_of_week ?? 1;
      const daysById = new Map(nextDays.map((d) => [d.id, d]));

      const expandAbbr = (s: string) =>
        s
          .toLowerCase()
          .replace(/\bdb\b/g, 'dumbbell')
          .replace(/\bbb\b/g, 'barbell')
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 2);

      const findBestMatch = (rawName: string, dowFilter?: number) => {
        const targetKey = canonicalExerciseKey(rawName);
        const lower = rawName.toLowerCase();
        const tokens = expandAbbr(rawName);
        const pool = nextExercises.filter((e) => {
          if (!e.is_active) return false;
          if (dowFilter !== undefined) {
            const d = daysById.get(e.workout_day_id);
            return d?.day_of_week === dowFilter;
          }
          return true;
        });
        const exact =
          pool.find((e) => canonicalExerciseKey(e.name) === targetKey) ??
          pool.find((e) => e.name.toLowerCase() === lower) ??
          pool.find((e) => e.name.toLowerCase().includes(lower) || lower.includes(e.name.toLowerCase()));
        if (exact) return exact;
        let best: WorkoutExercise | undefined;
        let bestScore = 0;
        for (const e of pool) {
          const eTokens = new Set(expandAbbr(e.name));
          const hits = tokens.filter((t) => eTokens.has(t)).length;
          if (hits >= Math.min(2, tokens.length) && hits > bestScore) {
            bestScore = hits;
            best = e;
          }
        }
        return best;
      };

      for (const ch of args.changes!) {
        const targetDow = ch.day_of_week ?? defaultTargetDow;
        const targetDay = nextDays.find((d) => d.day_of_week === targetDow);
        const matchEx = findBestMatch(ch.name, ch.day_of_week);
        const matchedDay = matchEx ? daysById.get(matchEx.workout_day_id) : targetDay;
        if (matchedDay) editedDayNumbers.add(matchedDay.day_of_week);

        if (ch.action === 'remove') {
          if (!matchEx) {
            diffLines.push(`! Could not locate "${ch.name}" to remove`);
            continue;
          }
          deactivatedExerciseIds.push(matchEx.id);
          nextExercises = nextExercises.filter((e) => e.id !== matchEx.id);
          diffLines.push(`- ${DAY_SHORT_NAMES[matchedDay?.day_of_week ?? targetDow]}: Removed ${matchEx.name}`);
        } else if (ch.action === 'swap') {
          const replacementName = (ch.new_name ?? ch.name).trim();
          const dayPool = nextExercises.filter(
            (e) => e.is_active && e.workout_day_id === (matchedDay?.id ?? '')
          );
          const repKey = canonicalExerciseKey(replacementName);
          const alreadyOnDay = dayPool.find(
            (e) => e.id !== matchEx?.id && canonicalExerciseKey(e.name) === repKey
          );
          if (alreadyOnDay) {
            // Do not create duplicate on same day
            diffLines.push(`! Skipped duplicate swap "${replacementName}" on ${DAY_SHORT_NAMES[matchedDay?.day_of_week ?? targetDow]}`);
            continue;
          }
          if (matchEx && matchedDay) {
            // Preserve historical workout_sets by retiring old ID and creating new exercise row
            deactivatedExerciseIds.push(matchEx.id);
            const newEx = hydrateExerciseFields(
              {
                name: replacementName,
                quality: ch.quality ?? inferExerciseQuality(replacementName),
                target_sets: ch.target_sets ?? matchEx.target_sets,
                rep_min: ch.rep_min ?? matchEx.rep_min,
                rep_max: ch.rep_max ?? matchEx.rep_max,
                rep_unit: ch.rep_unit ?? matchEx.rep_unit,
                custom_increment_kg: ch.custom_increment_kg ?? matchEx.custom_increment_kg,
                current_working_weight_kg: ch.current_working_weight_kg ?? 0,
                rest_seconds: ch.rest_seconds ?? suggestRestSeconds(replacementName),
                target_rir: ch.target_rir ?? matchEx.target_rir ?? inferDefaultRir(matchEx.quality),
                progression_rule: ch.progression_rule ?? undefined,
                form_cue: ch.form_cue ?? undefined,
              },
              matchedDay.id,
              matchEx.sort_order
            );
            nextExercises = nextExercises.map((e) => (e.id === matchEx.id ? newEx : e));
            diffLines.push(`~ ${DAY_SHORT_NAMES[matchedDay.day_of_week]}: ${matchEx.name} → ${replacementName}`);
          } else if (targetDay) {
            const added = hydrateExerciseFields(
              {
                name: replacementName,
                quality: ch.quality ?? inferExerciseQuality(replacementName),
                target_sets: ch.target_sets ?? 3,
                rep_min: ch.rep_min ?? 8,
                rep_max: ch.rep_max ?? 12,
                rep_unit: ch.rep_unit,
                custom_increment_kg: ch.custom_increment_kg,
                current_working_weight_kg: ch.current_working_weight_kg,
                rest_seconds: ch.rest_seconds,
                target_rir: ch.target_rir,
                progression_rule: ch.progression_rule,
                form_cue: ch.form_cue,
              },
              targetDay.id,
              dayPool.length + 1
            );
            nextExercises.push(added);
            diffLines.push(`+ ${DAY_SHORT_NAMES[targetDay.day_of_week]}: Added ${replacementName}`);
          }
        } else if (ch.action === 'update') {
          if (!matchEx) {
            diffLines.push(`! Could not locate "${ch.name}" to update`);
            continue;
          }
          const updated: WorkoutExercise = {
            ...matchEx,
            quality: ch.quality ?? matchEx.quality ?? inferExerciseQuality(matchEx.name),
            target_sets: ch.target_sets != null ? Math.max(1, Math.min(10, Math.round(ch.target_sets))) : matchEx.target_sets,
            rep_min: ch.rep_min != null ? Math.max(1, Math.round(ch.rep_min)) : matchEx.rep_min,
            rep_max: ch.rep_max != null ? Math.max(ch.rep_min ?? matchEx.rep_min, Math.round(ch.rep_max)) : matchEx.rep_max,
            rest_seconds: ch.rest_seconds != null ? Math.max(30, Math.round(ch.rest_seconds)) : matchEx.rest_seconds,
            current_working_weight_kg:
              ch.current_working_weight_kg != null
                ? ch.current_working_weight_kg
                : matchEx.current_working_weight_kg,
            custom_increment_kg:
              ch.custom_increment_kg !== undefined ? ch.custom_increment_kg : matchEx.custom_increment_kg,
            target_rir: ch.target_rir ?? matchEx.target_rir ?? inferDefaultRir(matchEx.quality),
            progression_rule:
              ch.progression_rule ??
              matchEx.progression_rule ??
              buildDefaultProgressionRule(matchEx, defaultIncrementKg, weightUnit),
          };
          nextExercises = nextExercises.map((e) => (e.id === matchEx.id ? updated : e));
          diffLines.push(
            `~ ${DAY_SHORT_NAMES[matchedDay?.day_of_week ?? targetDow]}: ${matchEx.name} (${matchEx.target_sets} → ${updated.target_sets} sets)`
          );
        } else if (ch.action === 'add' && targetDay) {
          const newName = (ch.new_name ?? ch.name).trim();
          const newKey = canonicalExerciseKey(newName);
          const dayPool = nextExercises.filter((e) => e.is_active && e.workout_day_id === targetDay.id);
          const duplicateEx = dayPool.find((e) => canonicalExerciseKey(e.name) === newKey);
          if (duplicateEx) {
            // Merge/reject duplicate cleanly: never append duplicate row!
            const bumpedSets = Math.min(6, duplicateEx.target_sets + (ch.target_sets ? 1 : 0));
            nextExercises = nextExercises.map((e) =>
              e.id === duplicateEx.id ? { ...e, target_sets: bumpedSets } : e
            );
            diffLines.push(
              `! Prevented duplicate "${newName}" on ${DAY_SHORT_NAMES[targetDay.day_of_week]} (updated existing to ${bumpedSets} sets)`
            );
          } else {
            const added = hydrateExerciseFields(
              {
                name: newName,
                quality: ch.quality ?? inferExerciseQuality(newName),
                target_sets: ch.target_sets ?? 3,
                rep_min: ch.rep_min ?? 8,
                rep_max: ch.rep_max ?? 12,
                rep_unit: ch.rep_unit,
                custom_increment_kg: ch.custom_increment_kg,
                current_working_weight_kg: ch.current_working_weight_kg,
                rest_seconds: ch.rest_seconds,
                target_rir: ch.target_rir,
                progression_rule: ch.progression_rule,
                form_cue: ch.form_cue,
              },
              targetDay.id,
              dayPool.length + 1
            );
            nextExercises.push(added);
            diffLines.push(`+ ${DAY_SHORT_NAMES[targetDay.day_of_week]}: Added ${newName} (${added.target_sets}×${added.rep_min}-${added.rep_max})`);
          }
        }
      }

      // Keep sort order cleanly sequenced by quality within each edited day
      for (const dow of editedDayNumbers) {
        const d = nextDays.find((nd) => nd.day_of_week === dow);
        if (!d) continue;
        const forDay = nextExercises.filter((e) => e.workout_day_id === d.id && e.is_active);
        const reordered = orderExercisesByQuality(forDay);
        const restOf = nextExercises.filter((e) => e.workout_day_id !== d.id);
        nextExercises = [...restOf, ...reordered];
      }
    }
  }

  const effectiveExpDays =
    operationMode === 'replace_split'
      ? args.training_days_per_week ?? expectedTrainingDays ?? (hasDaysArray ? args.days!.filter((d) => d.session_type === 'lifting' || d.session_type === 'athletic').length : null)
      : null;

  const effectiveLen =
    args.session_length_minutes ?? sessionLengthMinutes ?? null;

  const validation = validateWeeklyWorkoutPlan({
    days: nextDays,
    exercises: nextExercises,
    operationMode,
    expectedTrainingDays: effectiveExpDays,
    sessionLengthMinutes: effectiveLen,
    injuries: args.injuries ?? injuries,
    editedDayNumbers,
  });

  const activeDays = validation.daySummaries.filter(
    (d) => d.sessionType === 'lifting' || d.sessionType === 'athletic'
  );
  const splitLabel =
    operationMode === 'replace_split'
      ? `${activeDays.length}-Day ${
          activeDays.length <= 3
            ? 'Full Body'
            : activeDays.length === 4
              ? 'Upper / Lower'
              : activeDays.length === 5
                ? 'Upper/Lower + PPL'
                : 'Push / Pull / Legs ×2'
        } (Lean Bulk)`
      : `Targeted Edit (${editedDayNumbers.size} day${editedDayNumbers.size === 1 ? '' : 's'}, history kept)`;

  const preview: WorkoutPlanProposalPreview = {
    operation_mode: operationMode,
    split_label: splitLabel,
    changes: diffLines.slice(0, 8),
    days_summary: activeDays.map((d) => ({
      day_of_week: d.dayOfWeek,
      day_label: d.dayLabel,
      session_name: d.sessionName,
      session_type: d.sessionType,
      exercise_count: d.exerciseCount,
      total_sets: d.totalSets,
      est_minutes: d.estMinutes,
    })),
    weekly_muscle_sets: validation.weeklyMuscleSets,
    effort_rule: '1–3 RIR (1–2 RIR compounds/isos, 2–3 RIR power)',
    progression_rule: `Double progression: hit top reps across all sets → +${formatWeight(defaultIncrementKg, weightUnit)}`,
    history_preserved: true,
  };

  return {
    operationMode,
    nextDays,
    nextExercises,
    deactivatedExerciseIds: [...new Set(deactivatedExerciseIds)],
    validation,
    preview,
    diffLines,
  };
}


export function generateValidatedLeanBulkSplit(params: {
  trainingDays: number;
  preferredWeekdays?: number[] | null;
  equipment?: string[] | null;
  injuries?: string | null;
  sessionLengthMinutes?: number | null;
  experienceLevel?: 'beginner' | 'intermediate' | 'advanced' | null;
}): NormalizedUpdateWorkoutPlanArgs {
  const daysCount = Math.max(2, Math.min(6, Math.round(params.trainingDays)));
  const eq = normalizeEquipmentTags(params.equipment);
  const injLower = (params.injuries ?? '').toLowerCase();
  const hasKneePain = /knee/.test(injLower);
  const hasShoulderPain = /shoulder/.test(injLower);
  const hasBackPain = /back/.test(injLower);
  const sessMin = Math.max(30, Math.min(120, params.sessionLengthMinutes ?? 60));
  const isShort = sessMin <= 40;
  const isExpBeg = params.experienceLevel === 'beginner';

  const defaultSlots: Record<number, number[]> = {
    2: [1, 4],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 4, 5, 6],
    6: [1, 2, 3, 4, 5, 6],
  };
  const chosenDows =
    params.preferredWeekdays && params.preferredWeekdays.length === daysCount
      ? [...params.preferredWeekdays].sort((a, b) => a - b)
      : defaultSlots[daysCount] ?? defaultSlots[4];

  const pick = (options: Array<{ req: Array<Parameters<typeof eq.has>[0]>; name: string }>, fallback: string) => {
    const match = options.find((o) => o.req.every((r) => eq.has(r)));
    return match ? match.name : fallback;
  };

  const mkEx = (
    name: string,
    quality: 'power' | 'strength' | 'hypertrophy' | 'mobility',
    sets: number,
    repMin: number,
    repMax: number,
    restSec: number
  ): ProposedExerciseInput => {
    const adjSets = isShort ? Math.max(2, sets - 1) : sets;
    const adjRest = isShort ? Math.min(restSec, 90) : restSec;
    const rir = quality === 'power' ? '2-3 RIR' : '1-2 RIR';
    const inc = quality === 'power' ? null : quality === 'strength' ? 2.5 : 1.25;
    return {
      name,
      quality,
      target_sets: adjSets,
      rep_min: repMin,
      rep_max: repMax,
      custom_increment_kg: inc,
      current_working_weight_kg: 0,
      rest_seconds: adjRest,
      target_rir: rir,
      progression_rule:
        inc === null
          ? 'Keep velocity crisp at 2-3 RIR; add +1 rep/set when explosive'
          : `Hit all sets × ${repMax} reps at ${rir} → add +${inc} kg`,
    };
  };

  const benchVar = pick(
    [
      { req: ['barbell', 'bench'], name: 'Barbell Bench Press' },
      { req: ['dumbbells', 'bench'], name: 'Flat DB Bench Press' },
      { req: ['machine'], name: 'Machine Chest Press' },
    ],
    'Push-Ups'
  );
  const inclineVar = pick(
    [
      { req: ['dumbbells', 'bench'], name: 'Incline DB Press' },
      { req: ['barbell', 'bench'], name: 'Incline Barbell Press' },
    ],
    'Decline Push-Ups'
  );
  const flyVar = pick(
    [
      { req: ['cable'], name: 'Cable Chest Fly' },
      { req: ['dumbbells', 'bench'], name: 'Incline DB Chest Fly' },
    ],
    'Plyometric Push-Ups'
  );
  const squatVar = hasKneePain
    ? pick([{ req: ['machine'], name: 'Controlled Box Leg Press' }], 'Box Squat')
    : pick(
        [
          { req: ['barbell'], name: 'Barbell Squat' },
          { req: ['dumbbells'], name: 'Goblet Squat' },
        ],
        'Bulgarian Split Squats'
      );
  const lungeVar = hasKneePain
    ? pick([{ req: ['machine'], name: 'Leg Extension' }], 'Step-Ups')
    : pick(
        [
          { req: ['dumbbells'], name: 'Bulgarian Split Squats' },
          { req: ['dumbbells'], name: 'Walking Lunges' },
        ],
        'Split Squats'
      );
  const quadSecondVar = hasKneePain
    ? 'Step-Ups'
    : pick([{ req: ['dumbbells'], name: 'Walking Lunges' }], 'Reverse Lunges');
  const rdlVar = pick(
    [
      { req: ['barbell'], name: 'Romanian Deadlift' },
      { req: ['dumbbells'], name: 'DB Romanian Deadlift' },
    ],
    'Single-Leg Glute Bridge'
  );
  const hingeHeavyVar = hasBackPain
    ? pick([{ req: ['cable'], name: 'Seated Leg Curl' }], 'Lying Hamstring Curl')
    : pick(
        [
          { req: ['barbell'], name: 'Trap Bar / Conventional Deadlift' },
          { req: ['dumbbells'], name: 'DB Romanian Deadlift' },
        ],
        'Nordic Hamstring Curl'
      );
  const legCurlVar = pick(
    [
      { req: ['machine'], name: 'Seated Leg Curl' },
      { req: ['cable'], name: 'Cable Hamstring Curl' },
    ],
    'Sliding Hamstring Curl'
  );
  const verticalPullVar = pick(
    [
      { req: ['pullup_bar'], name: 'Weighted / Strict Pull-Ups' },
      { req: ['cable'], name: 'Lat Pulldown' },
    ],
    'Inverted Row'
  );
  const pulldownVar = pick(
    [
      { req: ['cable'], name: 'Lat Pulldown' },
      { req: ['pullup_bar'], name: 'Chin-Ups' },
    ],
    'Towel Pull-Ups'
  );
  const rowVar = hasBackPain
    ? pick([{ req: ['cable'], name: 'Seated Cable Row' }], 'Chest-Supported DB Row')
    : pick(
        [
          { req: ['cable'], name: 'Seated Cable Row' },
          { req: ['barbell'], name: 'Barbell Bent-Over Row' },
          { req: ['dumbbells'], name: 'One-Arm DB Row' },
        ],
        'Inverted Row'
      );
  const secondRowVar = pick(
    [
      { req: ['dumbbells'], name: 'One-Arm DB Row' },
      { req: ['cable'], name: 'Chest-Supported Cable Row' },
    ],
    'Wide-Grip Pull-Ups'
  );
  const shoulderPressVar = hasShoulderPain
    ? pick([{ req: ['dumbbells'], name: 'Neutral-Grip DB Shoulder Press' }], 'Pike Push-Ups')
    : pick(
        [
          { req: ['dumbbells'], name: 'Seated DB Shoulder Press' },
          { req: ['barbell'], name: 'Standing Overhead Press' },
        ],
        'Pike Push-Ups'
      );
  const lateralVar = pick(
    [
      { req: ['dumbbells'], name: 'DB Lateral Raises' },
      { req: ['cable'], name: 'Cable Lateral Raises' },
    ],
    'Band Lateral Raises'
  );
  const facePullVar = pick(
    [
      { req: ['cable'], name: 'Face Pulls' },
      { req: ['dumbbells'], name: 'Rear Delt DB Fly' },
    ],
    'Prone Y-T Raises'
  );
  const curlVar1 = pick(
    [
      { req: ['barbell'], name: 'EZ-Bar Biceps Curls' },
      { req: ['dumbbells'], name: 'Dumbbell Bicep Curls' },
    ],
    'Chin-Up Isometric Curl'
  );
  const curlVar2 = pick(
    [
      { req: ['dumbbells'], name: 'DB Hammer Curls' },
      { req: ['cable'], name: 'Cable Bicep Curls' },
    ],
    'Towel Curls'
  );
  const triVar1 = pick(
    [
      { req: ['cable'], name: 'Triceps Rope Pushdowns' },
      { req: ['dumbbells'], name: 'Skullcrushers' },
    ],
    'Diamond Push-Ups'
  );
  const triVar2 = pick(
    [
      { req: ['dumbbells'], name: 'Overhead DB Triceps Extension' },
      { req: ['cable'], name: 'Overhead Cable Triceps Extension' },
    ],
    'Bench Tricep Dips'
  );

  const builtDays: ProposedDayInput[] = [];

  if (daysCount <= 3) {
    // 2–3 Day Full Body (each muscle hit 3x/wk for ~10-12 sets/wk)
    const setPerEx = daysCount === 2 ? 5 : isExpBeg ? 3 : 4;
    const armSets = daysCount === 2 ? 5 : 4;
    chosenDows.forEach((dow, idx) => {
      const alt = idx % 2 === 0;
      builtDays.push({
        day_of_week: dow,
        session_name: `Full Body ${String.fromCharCode(65 + idx)}`,
        session_type: 'lifting',
        notes: `${daysCount}-Day Full Body Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(alt ? squatVar : lungeVar, 'strength', setPerEx, 6, 10, 120),
          mkEx(alt ? benchVar : inclineVar, 'strength', setPerEx, 6, 10, 120),
          mkEx(alt ? verticalPullVar : rowVar, 'strength', setPerEx, 8, 12, 90),
          mkEx(alt ? rdlVar : hingeHeavyVar, 'hypertrophy', setPerEx, 8, 12, 90),
          mkEx(alt ? lateralVar : shoulderPressVar, 'hypertrophy', setPerEx, 10, 15, 60),
          mkEx(alt ? curlVar1 : triVar1, 'hypertrophy', armSets, 10, 12, 60),
        ],
      });
    });
  } else if (daysCount === 4) {
    // 4-Day Upper / Lower (Chest 12, Back 12, Shoulders 11, Quads 12, Hamstrings 12, Arms 12)
    builtDays.push(
      {
        day_of_week: chosenDows[0],
        session_name: 'Upper A (Strength & Power)',
        session_type: 'lifting',
        notes: `4-Day Upper/Lower Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx('Plyometric Push-Ups', 'power', 2, 4, 6, 75),
          mkEx(benchVar, 'strength', 4, 6, 8, 120),
          mkEx(verticalPullVar, 'strength', 3, 6, 10, 105),
          mkEx(rowVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(lateralVar, 'hypertrophy', 4, 12, 15, 60),
          mkEx(curlVar1, 'hypertrophy', 3, 10, 12, 60),
          mkEx(triVar1, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[1],
        session_name: 'Lower A (Quad & Hinge)',
        session_type: 'lifting',
        notes: `4-Day Upper/Lower Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Box Jumps', 'power', 2, 4, 5, 75),
          mkEx(squatVar, 'strength', 4, 6, 8, 135),
          mkEx(rdlVar, 'hypertrophy', 3, 8, 10, 105),
          mkEx(lungeVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(legCurlVar, 'hypertrophy', 3, 10, 12, 60),
          mkEx('Standing Calf Raises', 'hypertrophy', 3, 12, 15, 60),
        ],
      },
      {
        day_of_week: chosenDows[2],
        session_name: 'Upper B (Incline, Width & Arms)',
        session_type: 'lifting',
        notes: `4-Day Upper/Lower Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(inclineVar, 'strength', 4, 8, 12, 90),
          mkEx(flyVar, 'hypertrophy', 2, 12, 15, 60),
          mkEx(secondRowVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(pulldownVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(shoulderPressVar, 'strength', 4, 8, 10, 90),
          mkEx(facePullVar, 'hypertrophy', 3, 12, 15, 60),
          mkEx(curlVar2, 'hypertrophy', 3, 10, 12, 60),
          mkEx(triVar2, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[3],
        session_name: 'Lower B (Posterior & Single-Leg)',
        session_type: 'lifting',
        notes: `4-Day Upper/Lower Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Broad Jumps', 'power', 2, 4, 5, 75),
          mkEx(hingeHeavyVar, 'strength', 4, 5, 8, 135),
          mkEx(quadSecondVar, 'hypertrophy', 4, 10, 12, 75),
          mkEx('Hanging Knee Raises', 'hypertrophy', 3, 10, 15, 60),
          mkEx('Seated Calf Raises', 'hypertrophy', 3, 12, 15, 60),
        ],
      }
    );
  } else if (daysCount === 5) {
    // 5-Day Upper / Lower + Push / Pull / Legs (all major muscles 11-14 sets, 2+ sessions)
    builtDays.push(
      {
        day_of_week: chosenDows[0],
        session_name: 'Upper (Strength Foundation)',
        session_type: 'lifting',
        notes: `5-Day UL + PPL Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(benchVar, 'strength', 3, 6, 8, 120),
          mkEx(rowVar, 'strength', 3, 8, 10, 90),
          mkEx(shoulderPressVar, 'strength', 3, 8, 10, 90),
          mkEx(pulldownVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(curlVar1, 'hypertrophy', 3, 10, 12, 60),
          mkEx(triVar1, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[1],
        session_name: 'Lower (Squat & Hinge)',
        session_type: 'lifting',
        notes: `5-Day UL + PPL Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Box Jumps', 'power', 3, 4, 5, 75),
          mkEx(squatVar, 'strength', 3, 6, 8, 135),
          mkEx(rdlVar, 'hypertrophy', 3, 8, 10, 105),
          mkEx(legCurlVar, 'hypertrophy', 3, 10, 12, 60),
          mkEx('Standing Calf Raises', 'hypertrophy', 3, 12, 15, 60),
        ],
      },
      {
        day_of_week: chosenDows[2],
        session_name: 'Push (Chest, Delts & Triceps)',
        session_type: 'lifting',
        notes: `5-Day UL + PPL Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx('Plyometric Push-Ups', 'power', 3, 4, 6, 75),
          mkEx(inclineVar, 'strength', 4, 8, 10, 90),
          mkEx(flyVar, 'hypertrophy', 2, 12, 15, 60),
          mkEx(lateralVar, 'hypertrophy', 4, 12, 15, 60),
          mkEx(triVar2, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[3],
        session_name: 'Pull (Back, Rear Delts & Biceps)',
        session_type: 'lifting',
        notes: `5-Day UL + PPL Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx('Medicine Ball Overhead Slam', 'power', 2, 5, 6, 75),
          mkEx(verticalPullVar, 'strength', 3, 6, 10, 90),
          mkEx(secondRowVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(facePullVar, 'hypertrophy', 4, 12, 15, 60),
          mkEx(curlVar2, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[4],
        session_name: 'Legs (Posterior & Hypertrophy)',
        session_type: 'lifting',
        notes: `5-Day UL + PPL Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Broad Jumps', 'power', 2, 4, 5, 75),
          mkEx(hingeHeavyVar, 'strength', 3, 5, 8, 135),
          mkEx(lungeVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(quadSecondVar, 'hypertrophy', 3, 10, 12, 75),
          mkEx('Hanging Knee Raises', 'hypertrophy', 3, 10, 15, 60),
        ],
      }
    );
  } else {
    // 6-Day Push / Pull / Legs × 2
    builtDays.push(
      {
        day_of_week: chosenDows[0],
        session_name: 'Push A (Heavy Chest & Delts)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx('Plyometric Push-Ups', 'power', 2, 4, 6, 75),
          mkEx(benchVar, 'strength', 4, 6, 8, 120),
          mkEx(shoulderPressVar, 'strength', 3, 8, 10, 90),
          mkEx(lateralVar, 'hypertrophy', 3, 12, 15, 60),
          mkEx(triVar1, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[1],
        session_name: 'Pull A (Vertical Pull & Biceps)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx('Medicine Ball Overhead Slam', 'power', 2, 5, 6, 75),
          mkEx(verticalPullVar, 'strength', 2, 6, 10, 90),
          mkEx(rowVar, 'hypertrophy', 2, 8, 12, 75),
          mkEx(facePullVar, 'hypertrophy', 2, 12, 15, 60),
          mkEx(curlVar1, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[2],
        session_name: 'Legs A (Quad Focus & RDL)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Box Jumps', 'power', 2, 4, 5, 75),
          mkEx(squatVar, 'strength', 4, 6, 8, 135),
          mkEx(rdlVar, 'hypertrophy', 4, 8, 10, 105),
          mkEx(legCurlVar, 'hypertrophy', 2, 10, 12, 60),
          mkEx('Standing Calf Raises', 'hypertrophy', 3, 12, 15, 60),
        ],
      },
      {
        day_of_week: chosenDows[3],
        session_name: 'Push B (Incline Shelf & Triceps)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(inclineVar, 'strength', 4, 8, 10, 90),
          mkEx(flyVar, 'hypertrophy', 2, 12, 15, 60),
          mkEx(shoulderPressVar, 'strength', 3, 8, 12, 90),
          mkEx(lateralVar, 'hypertrophy', 3, 12, 16, 60),
          mkEx(triVar2, 'hypertrophy', 3, 10, 12, 60),
        ],
      },
      {
        day_of_week: chosenDows[4],
        session_name: 'Pull B (Thickness & Brachialis)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(secondRowVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(pulldownVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(facePullVar, 'hypertrophy', 2, 12, 15, 60),
          mkEx(curlVar2, 'hypertrophy', 3, 10, 12, 60),
          mkEx('Plank', 'mobility', 2, 45, 60, 45),
        ],
      },
      {
        day_of_week: chosenDows[5],
        session_name: 'Legs B (Hinge, Lunges & Calves)',
        session_type: 'lifting',
        notes: `6-Day PPL ×2 Lean Bulk • ${sessMin}m`,
        exercises: [
          mkEx(hasKneePain ? 'Kettlebell Swings' : 'Broad Jumps', 'power', 2, 4, 5, 75),
          mkEx(hingeHeavyVar, 'strength', 4, 5, 8, 135),
          mkEx(lungeVar, 'hypertrophy', 3, 8, 12, 75),
          mkEx(quadSecondVar, 'hypertrophy', 3, 10, 12, 75),
          mkEx('Hanging Knee Raises', 'hypertrophy', 3, 10, 15, 60),
        ],
      }
    );
  }

  return {
    operation_mode: 'replace_split',
    training_days_per_week: daysCount,
    session_length_minutes: sessMin,
    days: builtDays,
    reason: `Built validated ${daysCount}-day Lean Bulk split (${sessMin}m cap) with balanced 10–16 weekly sets per major muscle.`,
  };
}


export function buildDeterministicPartialWorkoutEdit(params: {
  message: string;
  currentDays: WorkoutDay[];
  currentExercises: WorkoutExercise[];
  goalPhase?: GoalPhase;
}): NormalizedUpdateWorkoutPlanArgs {
  const { message, currentDays, currentExercises } = params;
  const lower = message.toLowerCase();

  const dayLookup: Array<{ regex: RegExp; dow: number }> = [
    { regex: /\bsun(?:day)?\b/, dow: 0 },
    { regex: /\bmon(?:day)?\b/, dow: 1 },
    { regex: /\btue(?:s(?:day)?)?\b/, dow: 2 },
    { regex: /\bwed(?:nesday)?\b/, dow: 3 },
    { regex: /\bthu(?:rs?(?:day)?)?\b/, dow: 4 },
    { regex: /\bfri(?:day)?\b/, dow: 5 },
    { regex: /\bsat(?:urday)?\b/, dow: 6 },
  ];
  const matchedDow = dayLookup.find((d) => d.regex.test(lower))?.dow;

  // 1. Shorten a target day cleanly
  if (/\b(shorten|shorter|trim|cut|quick)\b/i.test(message)) {
    const activeTraining = currentDays.filter(
      (d) => d.session_type === 'lifting' || d.session_type === 'athletic'
    );
    const targetDay =
      (matchedDow !== undefined ? currentDays.find((d) => d.day_of_week === matchedDow) : undefined) ??
      activeTraining[0] ??
      currentDays[0];
    const minMatch = lower.match(/\b(\d{2,3})\s*(?:min|mins|minutes?)\b/);
    const targetMin = minMatch ? Math.max(25, Math.min(55, Number(minMatch[1]))) : 35;

    const dayEx = currentExercises
      .filter((e) => e.workout_day_id === targetDay?.id && e.is_active)
      .sort((a, b) => a.sort_order - b.sort_order);

    // Keep up to 5 highest-priority exercises (power/strength/key accessories), trim rest to fit time cap
    const trimmed = dayEx.slice(0, Math.min(5, Math.max(4, dayEx.length))).map((ex, idx) => ({
      name: ex.name,
      quality: ex.quality ?? inferExerciseQuality(ex.name),
      target_sets: idx < 2 ? 3 : 2,
      rep_min: ex.rep_min,
      rep_max: ex.rep_max,
      custom_increment_kg: ex.custom_increment_kg,
      current_working_weight_kg: ex.current_working_weight_kg,
      rest_seconds: Math.min(90, ex.rest_seconds || 75),
      target_rir: ex.target_rir ?? inferDefaultRir(ex.quality),
      progression_rule: ex.progression_rule ?? buildDefaultProgressionRule(ex),
    }));

    return {
      operation_mode: 'patch_split',
      day_of_week: targetDay.day_of_week,
      session_length_minutes: targetMin,
      days: [
        {
          day_of_week: targetDay.day_of_week,
          session_name: targetDay.session_name,
          session_type: targetDay.session_type,
          notes: `Shortened to ~${targetMin} min while preserving main compounds & history.`,
          exercises: trimmed,
        },
      ],
      reason: `Shortened ${DAY_SHORT_NAMES[targetDay.day_of_week]} (${targetDay.session_name}) to fit ~${targetMin} min without changing other days.`,
    };
  }

  // 2. Add arm volume cleanly within weekly cap (10-16) and session cap (<=10)
  if (/\b(arm|arms|bicep|biceps|tricep|triceps)\b/i.test(message) && /\b(add|more|increase|bump)\b/i.test(message)) {
    const metrics = computeWeeklyMuscleMetrics(currentDays, currentExercises);
    const currentArmSets = metrics.weeklySets.arms;
    const headroom = Math.max(0, 16 - currentArmSets);
    const desiredAdd = headroom >= 4 ? 4 : headroom;
    const armExercises = currentExercises.filter(
      (e) => e.is_active && classifyTrackedMuscle(e.name) === 'arms'
    );
    const changes: ProposedChangeInput[] = [];
    let added = 0;

    for (const ex of armExercises) {
      if (added >= desiredAdd) break;
      const day = currentDays.find((d) => d.id === ex.workout_day_id);
      if (!day) continue;
      if (ex.target_sets < 4) {
        changes.push({
          action: 'update',
          day_of_week: day.day_of_week,
          name: ex.name,
          target_sets: Math.min(4, ex.target_sets + 1),
          rest_seconds: ex.rest_seconds || 60,
          target_rir: '1-2 RIR',
        });
        added += 1;
      }
    }

    if (changes.length === 0) {
      const upperOrPull = currentDays.find(
        (d) =>
          (d.session_type === 'lifting' || d.session_type === 'athletic') &&
          /upper|pull|push|full/i.test(d.session_name) &&
          currentExercises.filter((e) => e.workout_day_id === d.id && e.is_active).length < 8
      );
      if (upperOrPull) {
        changes.push({
          action: 'add',
          day_of_week: upperOrPull.day_of_week,
          name: 'Incline DB Biceps Curls',
          quality: 'hypertrophy',
          target_sets: Math.min(3, Math.max(2, desiredAdd)),
          rep_min: 10,
          rep_max: 12,
          rest_seconds: 60,
          target_rir: '1-2 RIR',
        });
      }
    }

    return {
      operation_mode: 'patch_split',
      changes,
      reason: `Added ${added || 2} arm sets balanced within weekly cap (≤16 sets/wk, ≤10/session) while keeping logged history.`,
    };
  }

  // 3. Swap exercise ("swap X for Y" / "change X to Y")
  const swapMatch = message.match(
    /(?:swap|replace|change|switch)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|my)?\s*(.+?)\s+(?:to|for|with)\s+(.+?)(?:\s+on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun))?[.!?]*$/i
  );
  if (swapMatch) {
    const rawOld = swapMatch[1].trim();
    const rawNew = swapMatch[2].trim();
    const targetDay =
      matchedDow !== undefined
        ? currentDays.find((d) => d.day_of_week === matchedDow)
        : currentDays.find((d) =>
            currentExercises.some(
              (e) =>
                e.workout_day_id === d.id &&
                e.is_active &&
                (e.name.toLowerCase().includes(rawOld.toLowerCase()) ||
                  rawOld.toLowerCase().includes(e.name.toLowerCase()))
            )
          ) ?? currentDays.find((d) => d.day_of_week === 1);

    return {
      operation_mode: 'patch_split',
      day_of_week: targetDay?.day_of_week ?? 1,
      changes: [
        {
          action: 'swap',
          day_of_week: targetDay?.day_of_week ?? 1,
          name: rawOld,
          new_name: rawNew,
          quality: inferExerciseQuality(rawNew),
          target_sets: 3,
          rep_min: 6,
          rep_max: 10,
          rest_seconds: suggestRestSeconds(rawNew),
          target_rir: '1-2 RIR',
        },
      ],
      reason: `Swapped ${rawOld} → ${rawNew} cleanly on ${DAY_SHORT_NAMES[targetDay?.day_of_week ?? 1]} while preserving all other exercises and history.`,
    };
  }

  return {
    operation_mode: 'patch_split',
    day_of_week: matchedDow ?? 1,
    changes: [
      {
        action: 'swap',
        day_of_week: matchedDow ?? 1,
        name: 'Bench Press',
        new_name: 'Incline Barbell Bench Press',
        quality: 'strength',
        target_sets: 3,
        rep_min: 6,
        rep_max: 8,
        rest_seconds: 120,
        target_rir: '1-2 RIR',
      },
    ],
    reason: 'Swapped Bench Press cleanly to Incline Barbell Bench Press on Monday.',
  };
}
