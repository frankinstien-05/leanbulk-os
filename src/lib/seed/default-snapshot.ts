import { buildSessionPrepAndCooldown, inferExerciseQuality } from '@/lib/training-engine';
import type {
  AiAuditLogEntry,
  AiChatMessage,
  AthleteBiometrics,
  BudgetItem,
  BudgetSettings,
  DailyCheckin,
  ExtraFoodLog,
  GearChecklistItem,
  Habit,
  MealScheduleBlock,
  NotificationSchedule,
  PartnerPulse,
  ProgressSnapshot,
  RecentWorkoutSet,
  UserPreferences,
  WeeklyMilestone,
  WorkoutDay,
  WorkoutExercise,
} from '@/lib/types';

export interface AppSnapshot {
  userId: string;
  displayName: string;
  authenticated: boolean;
  tourCompleted: boolean;
  todayDate: string;
  cumulativePriorXp: number;
  streakDays: number;
  preferences: UserPreferences;
  biometrics: AthleteBiometrics[];
  habits: Habit[];
  completedHabitIds: string[];
  todayCheckin: DailyCheckin;
  recentCheckins: Array<{
    checkin_date: string;
    total_xp: number;
    completion_pct: number;
    day_rank: 'S-Rank' | 'A-Rank' | 'B-Rank' | 'Reset';
    energy_rating?: number | null;
  }>;
  habit30DayCounts: Record<string, number>;
  workoutDays: WorkoutDay[];
  workoutExercises: WorkoutExercise[];
  recentWorkoutSets: RecentWorkoutSet[];
  weeklyMilestones: WeeklyMilestone[];
  mealBlocks: MealScheduleBlock[];
  completedMealBlockIds: string[];
  extraFoodLogs: ExtraFoodLog[];
  recentExtraFoodLogs?: ExtraFoodLog[];
  progressSnapshots: ProgressSnapshot[];
  partnerPulse: PartnerPulse | null;
  budgetSettings: BudgetSettings;
  budgetItems: BudgetItem[];
  gearItems: GearChecklistItem[];
  notificationSchedules: NotificationSchedule[];
  aiMessages: AiChatMessage[];
  aiAuditLog: AiAuditLogEntry[];
}

export const DEFAULT_NOTIFICATION_CADENCE: Array<{
  category: NotificationSchedule['category'];
  label: string;
  trigger_time: string;
  days_mask: number[];
}> = [
  { category: 'hydration', label: 'Wake & Hydrate (+500ml → 0.5L)', trigger_time: '07:00', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'meal', label: 'Breakfast: 5 Eggs + Oats', trigger_time: '07:45', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'hydration', label: 'Morning Hydration (+600ml → 1.1L)', trigger_time: '10:00', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'hydration', label: 'Midday Hydration (+650ml → 1.75L)', trigger_time: '12:30', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'meal', label: 'Office Lunch Protein Check', trigger_time: '13:00', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'hydration', label: 'Afternoon Hydration (+650ml → 2.4L)', trigger_time: '15:30', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'meal', label: '4:30 PM Pre-Gym Desk Snack', trigger_time: '16:30', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'workout', label: 'Gym Prep & Warm-Up (5:15 PM)', trigger_time: '17:15', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'hydration', label: 'Evening Hydration (+600ml → 3.0L)', trigger_time: '19:00', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'meal', label: 'Post-Gym Dinner Fuel', trigger_time: '19:45', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'meal', label: 'Warm Milk + Peanuts', trigger_time: '21:45', days_mask: [0, 1, 2, 3, 4, 5, 6] },
  { category: 'sleep', label: 'Sleep Wind-Down (10:15 PM)', trigger_time: '22:15', days_mask: [0, 1, 2, 3, 4, 5, 6] },
];

export function getTodayIsoDate(): string {
  // Use Asia/Kolkata calendar date as canonical default during SSR to avoid UTC/IST hydration drift
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function createDefaultSnapshot(userId = 'local-athlete-a', dateOverride?: string): AppSnapshot {
  const today = dateOverride ?? getTodayIsoDate();

  const habits: Habit[] = [
    { id: 'h-workout', user_id: userId, slug: 'workout', title: 'Workout / Rest Done', xp_value: 25, habit_type: 'workout_auto', target_numeric: 1, sort_order: 1, is_active: true },
    { id: 'h-surplus', user_id: userId, slug: 'surplus', title: 'Surplus ~2,850 kcal', xp_value: 20, habit_type: 'calorie_auto', target_numeric: 2850, sort_order: 2, is_active: true },
    { id: 'h-protein', user_id: userId, slug: 'protein', title: 'Protein ~125g+', xp_value: 20, habit_type: 'protein_auto', target_numeric: 125, sort_order: 3, is_active: true },
    { id: 'h-eggs', user_id: userId, slug: 'eggs_milk', title: '5 Eggs + 500ml Milk', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 4, is_active: true },
    { id: 'h-snack', user_id: userId, slug: 'pre_gym_snack', title: '4:30 PM Pre-Gym Snack', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 5, is_active: true },
    { id: 'h-mobility', user_id: userId, slug: 'mobility', title: 'Mobility 5–10 min', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 6, is_active: true },
    { id: 'h-hydration', user_id: userId, slug: 'hydration', title: 'Hydration 3L+', xp_value: 5, habit_type: 'hydration', target_numeric: 3000, sort_order: 7, is_active: true },
    { id: 'h-sleep', user_id: userId, slug: 'sleep', title: 'Sleep 7.5–8 hrs', xp_value: 15, habit_type: 'boolean', target_numeric: null, sort_order: 8, is_active: true },
  ];

  const workoutDays: WorkoutDay[] = [
    { id: 'wd-1', user_id: userId, day_of_week: 1, session_name: 'Upper A (Strength/Width)', session_type: 'lifting', notes: 'Strength & upper back width' },
    { id: 'wd-2', user_id: userId, day_of_week: 2, session_name: 'Lower A (Athletic/Quad)', session_type: 'lifting', notes: 'Squats, RDL & carries' },
    { id: 'wd-3', user_id: userId, day_of_week: 3, session_name: 'Active Rest (6–8k Steps)', session_type: 'active_rest', notes: '6–8k steps, full calories, 8h sleep' },
    { id: 'wd-4', user_id: userId, day_of_week: 4, session_name: 'Upper B (Incline/Lats/Arms)', session_type: 'lifting', notes: 'Incline shelf, lats, arms' },
    { id: 'wd-5', user_id: userId, day_of_week: 5, session_name: 'Lower B (Posterior/Core)', session_type: 'lifting', notes: 'Heavy hinge, lunges & calves' },
    { id: 'wd-6', user_id: userId, day_of_week: 6, session_name: 'Athletic & Functional', session_type: 'athletic', notes: 'Sled/KB swings + box jumps + jump rope (+1 banana & 20g peanuts)' },
    { id: 'wd-0', user_id: userId, day_of_week: 0, session_name: 'Full Rest & Budget Review', session_type: 'full_rest', notes: 'Meal prep & weekly budget review' },
  ];

  const rawExercises: WorkoutExercise[] = [
    // Mon Upper A (Power -> Strength -> Hypertrophy)
    { id: 'ex-1p', user_id: userId, workout_day_id: 'wd-1', name: 'Plyometric Push-Ups', quality: 'power', target_sets: 3, rep_min: 4, rep_max: 6, rep_unit: 'reps', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 75, form_cue: 'Max bar-off-floor speed while fresh, zero grind', sort_order: 1, is_active: true },
    { id: 'ex-1', user_id: userId, workout_day_id: 'wd-1', name: 'Flat Barbell/DB Bench Press', quality: 'strength', target_sets: 3, rep_min: 6, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 120, form_cue: '2s eccentric, arch & leg drive', sort_order: 2, is_active: true },
    { id: 'ex-2', user_id: userId, workout_day_id: 'wd-1', name: 'Pull-ups / Lat Pulldown', quality: 'strength', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Drive elbows to hips', sort_order: 3, is_active: true },
    { id: 'ex-3', user_id: userId, workout_day_id: 'wd-1', name: 'Seated DB Shoulder Press', quality: 'strength', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.0, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Ribs stacked, full lockout', sort_order: 4, is_active: true },
    { id: 'ex-4', user_id: userId, workout_day_id: 'wd-1', name: 'Seated Cable Row', quality: 'hypertrophy', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 90, form_cue: '1s pause at sternum', sort_order: 5, is_active: true },
    { id: 'ex-5', user_id: userId, workout_day_id: 'wd-1', name: 'DB Lateral Raises', quality: 'hypertrophy', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 1.0, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Lead with elbows, strict tempo', sort_order: 6, is_active: true },
    { id: 'ex-6', user_id: userId, workout_day_id: 'wd-1', name: 'Barbell/EZ-Bar Biceps Curls', quality: 'hypertrophy', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 1.25, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Pin elbows to sides', sort_order: 7, is_active: true },
    { id: 'ex-7', user_id: userId, workout_day_id: 'wd-1', name: 'Triceps Rope Pushdowns', quality: 'hypertrophy', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Flare rope at bottom', sort_order: 8, is_active: true },
    // Tue Lower A (Power -> Strength -> Hypertrophy)
    { id: 'ex-8p', user_id: userId, workout_day_id: 'wd-2', name: 'Box Jumps', quality: 'power', target_sets: 3, rep_min: 4, rep_max: 5, rep_unit: 'reps', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Max vertical intent, quiet landing, step down', sort_order: 1, is_active: true },
    { id: 'ex-8', user_id: userId, workout_day_id: 'wd-2', name: 'Barbell Squat', quality: 'strength', target_sets: 3, rep_min: 6, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 120, form_cue: '360° brace, hit depth cleanly', sort_order: 2, is_active: true },
    { id: 'ex-9', user_id: userId, workout_day_id: 'wd-2', name: 'Romanian Deadlift', quality: 'hypertrophy', target_sets: 3, rep_min: 8, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 120, form_cue: 'Hinge hips back, bar hugs shins', sort_order: 3, is_active: true },
    { id: 'ex-10', user_id: userId, workout_day_id: 'wd-2', name: 'Bulgarian Split Squats', quality: 'hypertrophy', target_sets: 3, rep_min: 8, rep_max: 10, rep_unit: 'reps/leg', custom_increment_kg: 2.0, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Control knee travel, drive front heel', sort_order: 4, is_active: true },
    { id: 'ex-11', user_id: userId, workout_day_id: 'wd-2', name: 'Standing Calf Raises', quality: 'hypertrophy', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 5.0, current_working_weight_kg: 0, rest_seconds: 60, form_cue: '2s pause at bottom stretch', sort_order: 5, is_active: true },
    { id: 'ex-12', user_id: userId, workout_day_id: 'wd-2', name: 'Plank', quality: 'mobility', target_sets: 3, rep_min: 45, rep_max: 60, rep_unit: 'sec', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Posterior pelvic tilt', sort_order: 6, is_active: true },
    { id: 'ex-13', user_id: userId, workout_day_id: 'wd-2', name: 'Heavy Farmer Carries', quality: 'strength', target_sets: 3, rep_min: 30, rep_max: 40, rep_unit: 'm', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Packed traps, tall stride', sort_order: 7, is_active: true },
    // Thu Upper B (Power -> Strength -> Hypertrophy)
    { id: 'ex-14p', user_id: userId, workout_day_id: 'wd-4', name: 'Medicine Ball Overhead Slam', quality: 'power', target_sets: 3, rep_min: 5, rep_max: 8, rep_unit: 'reps', custom_increment_kg: 1.0, current_working_weight_kg: 0, rest_seconds: 75, form_cue: 'Triple extend tall then rip fast to floor', sort_order: 1, is_active: true },
    { id: 'ex-14', user_id: userId, workout_day_id: 'wd-4', name: 'Incline DB Press', quality: 'strength', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 90, form_cue: '30° bench, 2s eccentric pause', sort_order: 2, is_active: true },
    { id: 'ex-15', user_id: userId, workout_day_id: 'wd-4', name: 'One-Arm DB Row', quality: 'hypertrophy', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Row to hip pocket, full stretch', sort_order: 3, is_active: true },
    { id: 'ex-16', user_id: userId, workout_day_id: 'wd-4', name: 'Cable / DB Lateral Raises', quality: 'hypertrophy', target_sets: 3, rep_min: 15, rep_max: 20, rep_unit: 'reps', custom_increment_kg: 1.0, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Constant tension in mid-range', sort_order: 4, is_active: true },
    { id: 'ex-17', user_id: userId, workout_day_id: 'wd-4', name: 'Face Pulls', quality: 'hypertrophy', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'External rotate at forehead', sort_order: 5, is_active: true },
    { id: 'ex-18', user_id: userId, workout_day_id: 'wd-4', name: 'Hammer Curls', quality: 'hypertrophy', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 1.25, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Strict neutral grip', sort_order: 6, is_active: true },
    { id: 'ex-19', user_id: userId, workout_day_id: 'wd-4', name: 'Overhead Triceps Extension', quality: 'hypertrophy', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Deep long-head stretch', sort_order: 7, is_active: true },
    // Fri Lower B (Power -> Strength -> Hypertrophy)
    { id: 'ex-20p', user_id: userId, workout_day_id: 'wd-5', name: 'Broad Jumps', quality: 'power', target_sets: 3, rep_min: 4, rep_max: 5, rep_unit: 'reps', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 90, form_cue: 'Violent hip snap, stick 2s landing', sort_order: 1, is_active: true },
    { id: 'ex-20', user_id: userId, workout_day_id: 'wd-5', name: 'Conventional / Trap Bar Deadlift', quality: 'strength', target_sets: 3, rep_min: 5, rep_max: 5, rep_unit: 'reps', custom_increment_kg: 5.0, current_working_weight_kg: 0, rest_seconds: 150, form_cue: 'Pull slack first, push floor away', sort_order: 2, is_active: true },
    { id: 'ex-21', user_id: userId, workout_day_id: 'wd-5', name: 'Walking Lunges', quality: 'hypertrophy', target_sets: 3, rep_min: 10, rep_max: 12, rep_unit: 'reps/leg', custom_increment_kg: 2.0, current_working_weight_kg: 0, rest_seconds: 90, form_cue: '90/90 split, upright torso', sort_order: 3, is_active: true },
    { id: 'ex-22', user_id: userId, workout_day_id: 'wd-5', name: 'Lying / Seated Leg Curl', quality: 'hypertrophy', target_sets: 3, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Hips pinned to bench', sort_order: 4, is_active: true },
    { id: 'ex-23', user_id: userId, workout_day_id: 'wd-5', name: 'Seated Calf Raises', quality: 'hypertrophy', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Full stretch at bottom', sort_order: 5, is_active: true },
    { id: 'ex-24', user_id: userId, workout_day_id: 'wd-5', name: 'Hanging Knee Raises', quality: 'hypertrophy', target_sets: 3, rep_min: 10, rep_max: 15, rep_unit: 'reps', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 60, form_cue: 'Curl pelvis up, no swing', sort_order: 6, is_active: true },
    // Sat Athletic
    { id: 'ex-25', user_id: userId, workout_day_id: 'wd-6', name: 'Sled Push / Kettlebell Swings', quality: 'power', target_sets: 4, rep_min: 15, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 0, rest_seconds: 75, form_cue: 'Crisp hip snap', sort_order: 1, is_active: true },
    { id: 'ex-26', user_id: userId, workout_day_id: 'wd-6', name: 'Box Jumps', quality: 'power', target_sets: 3, rep_min: 5, rep_max: 5, rep_unit: 'reps', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 75, form_cue: 'Quiet athletic landing', sort_order: 2, is_active: true },
    { id: 'ex-27', user_id: userId, workout_day_id: 'wd-6', name: 'Jump Rope Conditioning', quality: 'power', target_sets: 5, rep_min: 60, rep_max: 60, rep_unit: 'sec', custom_increment_kg: null, current_working_weight_kg: 0, rest_seconds: 45, form_cue: 'Light ankles, steady rhythm', sort_order: 3, is_active: true },
  ];

  const workoutExercises: WorkoutExercise[] = rawExercises.map((ex) => ({
    ...ex,
    quality: ex.quality ?? inferExerciseQuality(ex.name),
  }));

  const hydratedWorkoutDays: WorkoutDay[] = workoutDays.map((day) => {
    const dayEx = workoutExercises.filter((ex) => ex.workout_day_id === day.id);
    const prep = buildSessionPrepAndCooldown(day, dayEx, 'kg');
    return {
      ...day,
      warmup_blocks: prep.warmup,
      cooldown_blocks: prep.cooldown,
    };
  });

  const weeklyMilestones: WeeklyMilestone[] = Array.from({ length: 17 }, (_, week) => ({
    id: `wm-${week}`,
    user_id: userId,
    week_number: week,
    weigh_in_date: null,
    morning_weight_kg: null,
    target_weight_kg: 0,
    weekly_change_kg: null,
    status: 'Pending',
    hit_overload: false,
    budget_adhered: false,
    top_pr_note: null,
  }));

  const mealBlocks: MealScheduleBlock[] = [
    { id: 'mb-1', user_id: userId, block_time: '06:45:00', title: 'Wake & Hydrate', description: '500ml water + sunlight exposure', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'HYDRATION', sort_order: 1, is_active: true },
    { id: 'mb-2', user_id: userId, block_time: '07:45:00', title: 'Breakfast (5 Eggs + Oats)', description: '5 eggs + 60g oats + 1 banana', estimated_kcal: 680, estimated_protein_g: 36, source_tag: 'HOME', sort_order: 2, is_active: true },
    { id: 'mb-3', user_id: userId, block_time: '13:00:00', title: 'Office Lunch (Rice + Chicken/Soya)', description: '250g rice + 150g chicken or 60g soya + dal', estimated_kcal: 790, estimated_protein_g: 46, source_tag: 'OFFICE', sort_order: 3, is_active: true },
    { id: 'mb-4', user_id: userId, block_time: '16:30:00', title: 'Pre-Gym Desk Snack', description: '2 bananas + 30g peanuts (Sat: +1 banana & 20g peanuts)', estimated_kcal: 340, estimated_protein_g: 10, source_tag: 'DESK', sort_order: 4, is_active: true },
    { id: 'mb-5', user_id: userId, block_time: '17:30:00', title: 'Gym Session', description: '5:30 PM – 6:45 PM progressive overload', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'TRAINING', sort_order: 5, is_active: true },
    { id: 'mb-6', user_id: userId, block_time: '19:45:00', title: 'Post-Gym Dinner', description: '3 rotis/rice + chicken/soya + veggies', estimated_kcal: 740, estimated_protein_g: 38, source_tag: 'HOME', sort_order: 6, is_active: true },
    { id: 'mb-7', user_id: userId, block_time: '21:45:00', title: 'Warm Milk + Peanuts', description: '500ml warm milk + 30g peanuts', estimated_kcal: 300, estimated_protein_g: 18, source_tag: 'NIGHT', sort_order: 7, is_active: true },
    { id: 'mb-8', user_id: userId, block_time: '22:30:00', title: 'Sleep Wind-Down', description: '7.5–8 hrs recovery sleep', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'SLEEP', sort_order: 8, is_active: true },
  ];

  const budgetItems: BudgetItem[] = [
    { id: 'bi-1', user_id: userId, name: 'Eggs (5/day)', unit: 'eggs', qty_per_month: 150, unit_price: 6.5, notes: '30g protein/day', is_active: true, sort_order: 1 },
    { id: 'bi-2', user_id: userId, name: 'Toned Milk (500ml/day)', unit: 'L', qty_per_month: 15, unit_price: 52, notes: '16g protein + 300 kcal/day', is_active: true, sort_order: 2 },
    { id: 'bi-3', user_id: userId, name: 'Bananas (2–3/day)', unit: 'pcs', qty_per_month: 75, unit_price: 5.5, notes: 'Pre-gym glycogen', is_active: true, sort_order: 3 },
    { id: 'bi-4', user_id: userId, name: 'Raw Peanuts (60g/day)', unit: 'kg', qty_per_month: 1.8, unit_price: 130, notes: 'Calorie density + 15g protein', is_active: true, sort_order: 4 },
    { id: 'bi-5', user_id: userId, name: 'Soya Chunks (50g/day)', unit: 'kg', qty_per_month: 1.5, unit_price: 130, notes: '52g protein / 100g', is_active: true, sort_order: 5 },
    { id: 'bi-6', user_id: userId, name: 'Chicken Breast (~83g/day)', unit: 'kg', qty_per_month: 2.5, unit_price: 260, notes: 'Lean complete protein', is_active: true, sort_order: 6 },
  ];

  const gearItems: GearChecklistItem[] = [
    { id: 'gi-1', user_id: userId, priority: 'Must', name: 'Digital Kitchen Food Scale', rationale: 'Precision macro & calorie tracking', est_low: 450, est_high: 650, already_have: false, sort_order: 1 },
    { id: 'gi-2', user_id: userId, priority: 'Must', name: 'Gym Bag & 700ml Shaker', rationale: 'Office-to-gym 5:30 PM carry', est_low: 400, est_high: 700, already_have: false, sort_order: 2 },
    { id: 'gi-3', user_id: userId, priority: 'Must', name: 'Microfiber Towel', rationale: 'Bench hygiene', est_low: 150, est_high: 250, already_have: false, sort_order: 3 },
    { id: 'gi-4', user_id: userId, priority: 'Useful', name: 'Cotton Lifting Straps', rationale: 'Grip support on heavy RDLs', est_low: 350, est_high: 500, already_have: false, sort_order: 4 },
    { id: 'gi-5', user_id: userId, priority: 'Useful', name: 'Speed Jump Rope', rationale: 'Saturday conditioning (5×1m)', est_low: 250, est_high: 450, already_have: false, sort_order: 5 },
    { id: 'gi-6', user_id: userId, priority: 'Later', name: 'Creatine Monohydrate (250g)', rationale: 'Unlock after 12 consistent weeks', est_low: 750, est_high: 950, already_have: false, sort_order: 6 },
    { id: 'gi-7', user_id: userId, priority: 'Skip', name: 'Mass Gainer Powder', rationale: 'Expensive sugar; whole foods win', est_low: 1800, est_high: 3000, already_have: false, sort_order: 7 },
    { id: 'gi-8', user_id: userId, priority: 'Skip', name: 'BCAAs / Pre-Workout / Gloves', rationale: 'Unnecessary on 125g+ protein', est_low: 1500, est_high: 2800, already_have: false, sort_order: 8 },
  ];

  const recentCheckins: AppSnapshot['recentCheckins'] = [];
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const plannedDay = workoutDays.find((d) => d.day_of_week === dow) ?? workoutDays[0];

  return {
    userId,
    displayName: 'New Athlete',
    authenticated: false,
    tourCompleted: false,
    todayDate: today,
    cumulativePriorXp: 0,
    streakDays: 0,
    preferences: {
      user_id: userId,
      weight_unit: 'kg',
      height_unit: 'cm',
      volume_unit: 'ml',
      measurement_unit: 'cm',
      currency_symbol: '₹',
      currency_code: 'INR',
      default_weight_increment_kg: 2.5,
      theme_mode: 'light',
      sound_enabled: true,
      haptics_enabled: true,
      reduced_motion: false,
      ai_autonomy_mode: 'confirm_first',
      ai_voice_tts_enabled: true,
      ai_voice_preset: 'friday_female',
      ai_voice_rate: 1.08,
      ai_hd_voice_enabled: false,
      coach_memory: '',
      smart_adaptive_reminders: true,
      partner_nudge_enabled: false,
      rest_timer_sound_enabled: true,
      rest_timer_vibrate_enabled: true,
      rest_timer_notify_enabled: true,
      available_equipment: [
        'barbell',
        'dumbbells',
        'bench',
        'cable',
        'pullup_bar',
        'kettlebell',
        'plyo_box',
        'jump_rope',
      ],
      reference_workout_split: '',
      has_byok_gemini_key: false,
    },
    biometrics: [
      {
        id: 'bio-1',
        user_id: userId,
        recorded_at: new Date().toISOString(),
        age_years: 0,
        sex: 'unspecified',
        height_cm: 0,
        weight_kg: 0,
        body_type: 'custom',
        goal_phase: 'lean_bulk',
        activity_level: 'moderately_active',
        target_weight_kg: 0,
        weekly_rate_kg: 0.25,
        daily_calorie_target: 2850,
        daily_protein_target_g: 125,
        waist_cm: 0,
        chest_cm: 0,
        arms_cm: 0,
        shoulders_cm: 0,
        thighs_cm: 0,
        notes: 'Set your own starting biometrics in Body & Milestones.',
      },
    ],
    habits,
    completedHabitIds: [],
    todayCheckin: {
      id: `chk-${today}`,
      user_id: userId,
      checkin_date: today,
      planned_session: plannedDay.session_name,
      hydration_ml: 0,
      energy_rating: null,
      daily_note: '',
      total_xp: 0,
      completion_pct: 0,
      day_rank: 'Reset',
    },
    recentCheckins,
    habit30DayCounts: {},
    workoutDays: hydratedWorkoutDays,
    workoutExercises,
    recentWorkoutSets: [],
    weeklyMilestones,
    mealBlocks,
    completedMealBlockIds: [],
    extraFoodLogs: [],
    recentExtraFoodLogs: [],
    progressSnapshots: [],
    partnerPulse: null,
    budgetSettings: {
      user_id: userId,
      target_monthly_budget: 4500,
      hard_max_budget: 5000,
      gym_monthly_fee: 1350,
      gym_fee_cap: 1500,
    },
    budgetItems,
    gearItems,
    notificationSchedules: DEFAULT_NOTIFICATION_CADENCE.map((item, idx) => ({
      id: `ns-${idx + 1}`,
      user_id: userId,
      ...item,
      enabled: true,
    })),
    aiMessages: [
      {
        id: 'ai-welcome',
        role: 'assistant',
        content:
          'Performance Lab online. Your biometrics (61.8 kg, 2,850 kcal target) and ₹403.50 monthly budget buffer are synced. Ask me to optimize macros, swap foods for a tight budget, or log a meal by voice/text.',
        created_at: new Date().toISOString(),
      },
    ],
    aiAuditLog: [],
  };
}
