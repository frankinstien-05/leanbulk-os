export type WeightUnit = 'kg' | 'lb';
export type HeightUnit = 'cm' | 'ft_in';
export type VolumeUnit = 'ml' | 'oz';
export type MeasurementUnit = 'cm' | 'in';
export type CurrencySymbol = '₹' | '$' | '€' | '£';
export type ThemeMode = 'light' | 'dark' | 'system';
export type ExerciseQuality = 'power' | 'strength' | 'hypertrophy' | 'mobility';
export type AiAutonomyMode = 'confirm_first' | 'autopilot';
export type AiVoicePreset = 'us_male' | 'british_male' | 'friday_female' | 'calm_female';
export type GoalPhase = 'lean_bulk' | 'cut' | 'maintenance' | 'recomp';
export type DayRank = 'S-Rank' | 'A-Rank' | 'B-Rank' | 'Reset';
export type HabitType = 'boolean' | 'calorie_auto' | 'protein_auto' | 'hydration' | 'workout_auto';
export type SessionType = 'lifting' | 'athletic' | 'active_rest' | 'full_rest';
export type MilestoneStatus =
  | 'Baseline'
  | 'Pending'
  | 'On Track'
  | 'Too fast: trim slightly'
  | 'Stalled 3 wks: add ~300 kcal'
  | 'Goal Achieved';
export type GearPriority = 'Must' | 'Useful' | 'Later' | 'Skip';

export interface UserPreferences {
  user_id: string;
  weight_unit: WeightUnit;
  height_unit: HeightUnit;
  volume_unit: VolumeUnit;
  measurement_unit: MeasurementUnit;
  currency_symbol: CurrencySymbol;
  currency_code: string;
  default_weight_increment_kg: number;
  theme_mode: ThemeMode;
  sound_enabled: boolean;
  haptics_enabled: boolean;
  reduced_motion: boolean;
  ai_autonomy_mode: AiAutonomyMode;
  ai_voice_tts_enabled: boolean;
  ai_voice_preset: AiVoicePreset;
  ai_voice_rate: number;
  ai_hd_voice_enabled: boolean;
  coach_memory: string;
  smart_adaptive_reminders: boolean;
  partner_nudge_enabled: boolean;
  rest_timer_sound_enabled?: boolean;
  rest_timer_vibrate_enabled?: boolean;
  rest_timer_notify_enabled?: boolean;
  available_equipment?: string[];
  reference_workout_split?: string;
  training_profile?: TrainingProfileMetadata;
  has_byok_gemini_key?: boolean;
  updated_at?: string;
}

export interface TrainingProfileMetadata {
  training_days_per_week?: number | null;
  experience_level?: 'beginner' | 'intermediate' | 'advanced' | null;
  injuries?: string | null;
  session_length_minutes?: number | null;
  equipment_confirmed?: boolean;
}

export interface WarmupDrillItem {
  id: string;
  name: string;
  prescription: string;
  kind: 'mobility' | 'activation' | 'ramp_up' | 'cooldown';
  focus: string;
}

export interface AthleteBiometrics {
  id: string;
  user_id: string;
  recorded_at: string;
  age_years: number | null;
  sex: 'male' | 'female' | 'unspecified' | null;
  height_cm: number | null;
  weight_kg: number;
  body_fat_pct?: number | null;
  body_type: string | null;
  goal_phase: GoalPhase;
  activity_level: string;
  target_weight_kg: number | null;
  weekly_rate_kg: number;
  daily_calorie_target: number;
  daily_protein_target_g: number;
  waist_cm: number | null;
  chest_cm: number | null;
  arms_cm: number | null;
  shoulders_cm: number | null;
  thighs_cm: number | null;
  notes?: string | null;
}

export interface Habit {
  id: string;
  user_id: string;
  slug: string;
  title: string;
  xp_value: number;
  habit_type: HabitType;
  target_numeric: number | null;
  sort_order: number;
  is_active: boolean;
}

export interface HabitCompletion {
  id: string;
  user_id: string;
  checkin_date: string;
  habit_id: string;
  status: 'done' | 'missed' | 'pending';
  xp_awarded: number;
}

export interface DailyCheckin {
  id: string;
  user_id: string;
  checkin_date: string;
  planned_session: string | null;
  hydration_ml: number;
  energy_rating: number | null;
  daily_note?: string | null;
  total_xp: number;
  completion_pct: number;
  day_rank: DayRank | null;
}

export interface WorkoutDay {
  id: string;
  user_id: string;
  day_of_week: number;
  session_name: string;
  session_type: SessionType;
  notes: string | null;
  warmup_blocks?: WarmupDrillItem[];
  cooldown_blocks?: WarmupDrillItem[];
}

export interface WorkoutExercise {
  id: string;
  user_id: string;
  workout_day_id: string;
  name: string;
  quality?: ExerciseQuality;
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rep_unit: string;
  custom_increment_kg: number | null;
  current_working_weight_kg: number;
  rest_seconds: number;
  target_rir?: string | null;
  progression_rule?: string | null;
  form_cue: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface WorkoutSet {
  id: string;
  session_id: string;
  exercise_id: string;
  set_number: number;
  weight_kg: number;
  reps_completed: number;
  rpe: number | null;
  is_pr: boolean;
}

export interface WeeklyMilestone {
  id: string;
  user_id: string;
  week_number: number;
  weigh_in_date: string | null;
  morning_weight_kg: number | null;
  target_weight_kg: number;
  weekly_change_kg: number | null;
  status: MilestoneStatus;
  hit_overload: boolean;
  budget_adhered: boolean;
  top_pr_note: string | null;
}

export interface MealScheduleBlock {
  id: string;
  user_id: string;
  block_time: string;
  title: string;
  description: string;
  estimated_kcal: number;
  estimated_protein_g: number;
  source_tag: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface ExtraFoodItem {
  name: string;
  quantity: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export interface ExtraFoodLog {
  id: string;
  user_id: string;
  log_date: string;
  logged_at: string;
  input_mode: 'text' | 'image' | 'voice' | 'manual';
  raw_query: string | null;
  storage_image_path: string | null;
  items_json: ExtraFoodItem[];
  total_kcal: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  ai_confidence: 'high' | 'medium' | 'low' | 'manual' | null;
}

export interface BudgetSettings {
  user_id: string;
  target_monthly_budget: number;
  hard_max_budget: number;
  gym_monthly_fee: number;
  gym_fee_cap: number;
}

export interface BudgetItem {
  id: string;
  user_id: string;
  name: string;
  unit: string;
  qty_per_month: number;
  unit_price: number;
  notes: string | null;
  is_active: boolean;
  sort_order: number;
}

export interface GearChecklistItem {
  id: string;
  user_id: string;
  priority: GearPriority;
  name: string;
  rationale: string | null;
  est_low: number;
  est_high: number;
  already_have: boolean;
  sort_order: number;
}

export interface NotificationSchedule {
  id: string;
  user_id: string;
  category: 'meal' | 'hydration' | 'workout' | 'sleep' | 'weigh_in';
  label: string;
  trigger_time: string;
  days_mask: number[];
  enabled: boolean;
}

export interface WorkoutPlanProposalPreview {
  operation_mode: 'replace_split' | 'patch_split';
  split_label: string;
  changes: string[];
  days_summary: Array<{
    day_of_week: number;
    day_label: string;
    session_name: string;
    session_type: SessionType;
    exercise_count: number;
    total_sets: number;
    est_minutes: number;
  }>;
  weekly_muscle_sets: Record<string, number>;
  effort_rule: string;
  progression_rule: string;
  history_preserved: boolean;
}

export interface ProposedCoachAction {
  proposal_id: string;
  tool_name: string;
  title: string;
  rationale: string;
  before_label: string;
  after_label: string;
  preview?: WorkoutPlanProposalPreview;
  args: Record<string, unknown>;
}

export interface AiAuditLogEntry {
  id: string;
  user_id: string;
  tool_name: string;
  execution_mode: AiAutonomyMode;
  summary: string;
  payload_args: Record<string, unknown>;
  before_snapshot: Record<string, unknown>;
  after_snapshot: Record<string, unknown>;
  reverted_at: string | null;
  created_at: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  attached_images?: Array<{ name: string; dataUrl?: string; sizeKb?: number }>;
  proposed_actions?: ProposedCoachAction[] | null;
  applied_audit_ids?: string[];
  created_at: string;
}

export interface ProgressSnapshot {
  id: string;
  user_id: string;
  snapshot_date: string;
  storage_path: string;
  signed_url?: string | null;
  note: string;
  weight_kg: number | null;
  created_at: string;
}

export interface PartnerNudge {
  id: string;
  sender_id: string;
  recipient_id: string;
  is_from_me?: boolean;
  message: string;
  created_at: string;
}

export interface PartnerPulse {
  partner_available: boolean;
  self_enabled: boolean;
  partner_nudge_enabled: boolean;
  display_name: string | null;
  latest_day_rank: DayRank | null;
  streak_days: number;
  recent_nudges: PartnerNudge[];
}

export interface RecentWorkoutSet {
  id: string;
  exercise_id: string;
  exercise_name?: string;
  session_date: string;
  set_number: number;
  weight_kg: number;
  reps_completed: number;
  rpe: number | null;
  is_pr: boolean;
}

export interface PlateBreakdown {
  targetWeight: number;
  barWeight: number;
  unit: WeightUnit;
  perSideWeight: number;
  achievableTotal: number;
  remainderPerSide: number;
  platesPerSide: Array<{ plate: number; count: number }>;
  flatPlatesPerSide: number[];
  isBarOnly: boolean;
  belowBarWeight: boolean;
}

export type FatigueStatus = 'fresh' | 'monitor' | 'deload_recommended';

export interface FatigueDeloadAssessment {
  status: FatigueStatus;
  triggers: string[];
  suggestedDeloadPct: number;
  avgRecentRpe: number | null;
  highRpeSetCount: number;
  lowEnergyDays: number;
  stalledExercisesCount: number;
  summary: string;
}

export interface AdaptiveTdeeSummary {
  rollingAvgKcal: number;
  rollingAvgProteinG: number;
  rollingDaysCount: number;
  rollingWeightAvgKg: number | null;
  weightDeltaKg: number | null;
  targetKcal: number;
  targetProteinG: number;
  dailyKcalDelta: number;
  formulaTdee: number;
  backSolvedTdee: number | null;
  confidence: 'early' | 'calibrated';
  balancingNote: string;
}

export interface GroceryListItem {
  id: string;
  name: string;
  unit: string;
  weeklyQty: number;
  unitPrice: number;
  weeklyCost: number;
  estimatedWeeklyProteinG: number;
  costPer10gProtein: number | null;
  matchedMealBlocks: string[];
  notes: string | null;
}

export interface WeeklyReviewSummary {
  weekRangeLabel: string;
  avgKcal: number;
  avgProteinG: number;
  targetKcal: number;
  targetProteinG: number;
  sRankDays: number;
  aRankDays: number;
  checkedInDays: number;
  avgCompletionPct: number;
  totalWeeklyXp: number;
  weightChangeKg: number | null;
  targetWeeklyRateKg: number;
  latestWeightKg: number | null;
  totalSetsLast7Days: number;
  prSetsLast7Days: number;
  fatigueStatus: FatigueStatus;
  fatigueVerdict: string;
  adherenceVerdict: string;
  markdownSummary: string;
  csvSummary: string;
}

export interface ExerciseSwapOption {
  name: string;
  equipment: 'barbell' | 'dumbbell' | 'cable' | 'machine' | 'bodyweight' | 'kettlebell';
  rationale: string;
  restSeconds: number;
}
