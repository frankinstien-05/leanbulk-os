import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_NOTIFICATION_CADENCE } from '@/lib/seed/default-snapshot';

const inflightSeedByUser = new Map<string, Promise<void>>();

/**
 * Idempotent baseline seeder for User A's exact LeanBulk OS protocol
 * (21yo, 176 cm, 61.0 kg -> 65.0 kg, 8 habits = 115 XP, Mon-Sun split,
 * 6:45 AM - 10:30 PM meals, ₹3,246.50 food extras + ₹1,350 gym fee, gear list).
 */
export async function seedUserABaseline(supabase: SupabaseClient, userId: string) {
  const existing = inflightSeedByUser.get(userId);
  if (existing) {
    return existing;
  }

  const run = seedUserABaselineInternal(supabase, userId).finally(() => {
    if (inflightSeedByUser.get(userId) === run) {
      inflightSeedByUser.delete(userId);
    }
  });
  inflightSeedByUser.set(userId, run);
  return run;
}

async function seedUserABaselineInternal(supabase: SupabaseClient, userId: string) {
  await supabase.from('profiles').upsert(
    {
      id: userId,
      display_name: 'Athlete',
      timezone: 'Asia/Kolkata',
      onboarding_completed: false,
      tour_completed: false,
    },
    { onConflict: 'id', ignoreDuplicates: true }
  );

  await supabase.from('user_preferences').upsert(
    {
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
    },
    { onConflict: 'user_id' }
  );

  const { count: bioCount } = await supabase
    .from('athlete_biometrics_log')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!bioCount) {
    await supabase.from('athlete_biometrics_log').insert({
      user_id: userId,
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
    });
  }

  // 8 Default Habits = 115 XP/day
  const defaultHabits = [
    { slug: 'workout', title: 'Workout / Rest Done', xp_value: 25, habit_type: 'workout_auto', target_numeric: 1, sort_order: 1 },
    { slug: 'surplus', title: 'Surplus ~2,850 kcal', xp_value: 20, habit_type: 'calorie_auto', target_numeric: 2850, sort_order: 2 },
    { slug: 'protein', title: 'Protein ~125g+', xp_value: 20, habit_type: 'protein_auto', target_numeric: 125, sort_order: 3 },
    { slug: 'eggs_milk', title: '5 Eggs + 500ml Milk', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 4 },
    { slug: 'pre_gym_snack', title: '4:30 PM Pre-Gym Snack', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 5 },
    { slug: 'mobility', title: 'Mobility 5–10 min', xp_value: 10, habit_type: 'boolean', target_numeric: null, sort_order: 6 },
    { slug: 'hydration', title: 'Hydration 3L+', xp_value: 5, habit_type: 'hydration', target_numeric: 3000, sort_order: 7 },
    { slug: 'sleep', title: 'Sleep 7.5–8 hrs', xp_value: 15, habit_type: 'boolean', target_numeric: null, sort_order: 8 },
  ];

  await supabase.from('habits').upsert(
    defaultHabits.map((h) => ({ ...h, user_id: userId, is_active: true })),
    { onConflict: 'user_id,slug' }
  );

  // 7-Day Workout Split
  const { count: dayCount } = await supabase
    .from('workout_days')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!dayCount) {
    const split = [
      {
        day_of_week: 1,
        session_name: 'Upper A (Strength/Width)',
        session_type: 'lifting',
        notes: 'Compound push/pull focus + width',
        exercises: [
          { name: 'Flat Barbell/DB Bench Press', target_sets: 3, rep_min: 6, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 50, form_cue: 'Control 2s eccentric, drive feet into floor' },
          { name: 'Pull-ups / Lat Pulldown', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 55, form_cue: 'Drive elbows toward hips, full lat stretch' },
          { name: 'Seated DB Shoulder Press', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.0, current_working_weight_kg: 16, form_cue: 'Ribs down, stack wrists over elbows' },
          { name: 'Seated Cable Row', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 45, form_cue: 'Pause 1s at sternum, keep torso tall' },
          { name: 'DB Lateral Raises', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 1.0, current_working_weight_kg: 7.5, form_cue: 'Lead with pinky/elbow, zero momentum' },
          { name: 'Barbell/EZ-Bar Biceps Curls', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 1.25, current_working_weight_kg: 22.5, form_cue: 'Pin elbows to ribs, squeeze top' },
          { name: 'Triceps Rope Pushdowns', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 20, form_cue: 'Flare rope apart at lockout' },
        ],
      },
      {
        day_of_week: 2,
        session_name: 'Lower A (Athletic/Quad)',
        session_type: 'lifting',
        notes: 'Quad dominance + posterior hinge + carries',
        exercises: [
          { name: 'Barbell Squat', target_sets: 3, rep_min: 6, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 65, form_cue: 'Brace core 360°, break parallel cleanly' },
          { name: 'Romanian Deadlift', target_sets: 3, rep_min: 8, rep_max: 10, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 70, form_cue: 'Push hips straight back, bar stays on shins' },
          { name: 'Bulgarian Split Squats', target_sets: 3, rep_min: 8, rep_max: 10, rep_unit: 'reps/leg', custom_increment_kg: 2.0, current_working_weight_kg: 12, form_cue: 'Slight forward torso lean for glute/quad drive' },
          { name: 'Standing Calf Raises', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 5.0, current_working_weight_kg: 40, form_cue: '2s pause at bottom stretch' },
          { name: 'Plank', target_sets: 3, rep_min: 45, rep_max: 60, rep_unit: 'sec', custom_increment_kg: 0, current_working_weight_kg: 0, form_cue: 'Posterior pelvic tilt, squeeze glutes' },
          { name: 'Heavy Farmer Carries', target_sets: 3, rep_min: 30, rep_max: 40, rep_unit: 'm', custom_increment_kg: 2.5, current_working_weight_kg: 24, form_cue: 'Shoulders packed down, crisp posture' },
        ],
      },
      {
        day_of_week: 3,
        session_name: 'Active Rest (6–8k Steps)',
        session_type: 'active_rest',
        notes: '6–8k steps, full calories, 8h sleep',
        exercises: [],
      },
      {
        day_of_week: 4,
        session_name: 'Upper B (Incline/Lats/Arms)',
        session_type: 'lifting',
        notes: 'Upper chest shelf + rear delts + arms',
        exercises: [
          { name: 'Incline DB Press', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 20, form_cue: '30° bench angle, 2s controlled lowering' },
          { name: 'One-Arm DB Row', target_sets: 3, rep_min: 8, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 22.5, form_cue: 'Row to hip pocket, full protraction at bottom' },
          { name: 'Cable / DB Lateral Raises', target_sets: 3, rep_min: 15, rep_max: 20, rep_unit: 'reps', custom_increment_kg: 1.0, current_working_weight_kg: 7.5, form_cue: 'Constant tension in mid-range' },
          { name: 'Face Pulls', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 17.5, form_cue: 'External rotate thumbs back at forehead' },
          { name: 'Hammer Curls', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 1.25, current_working_weight_kg: 10, form_cue: 'Neutral grip, no shoulder swing' },
          { name: 'Overhead Triceps Extension', target_sets: 2, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 17.5, form_cue: 'Deep long-head stretch behind head' },
        ],
      },
      {
        day_of_week: 5,
        session_name: 'Lower B (Posterior/Core)',
        session_type: 'lifting',
        notes: 'Heavy hinge + unilateral lunges + hamstrings',
        exercises: [
          { name: 'Conventional / Trap Bar Deadlift', target_sets: 3, rep_min: 5, rep_max: 5, rep_unit: 'reps', custom_increment_kg: 5.0, current_working_weight_kg: 85, form_cue: 'Pull slack out of bar before leg drive' },
          { name: 'Walking Lunges', target_sets: 3, rep_min: 10, rep_max: 12, rep_unit: 'reps/leg', custom_increment_kg: 2.0, current_working_weight_kg: 12, form_cue: '90/90 knee angles, upright chest' },
          { name: 'Lying / Seated Leg Curl', target_sets: 3, rep_min: 10, rep_max: 12, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 35, form_cue: 'Pin hips to pad, slow negative' },
          { name: 'Seated Calf Raises', target_sets: 3, rep_min: 12, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 30, form_cue: 'Full ankle dorsiflexion at bottom' },
          { name: 'Hanging Knee Raises', target_sets: 3, rep_min: 10, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 0, current_working_weight_kg: 0, form_cue: 'Curl pelvis up, control descent' },
        ],
      },
      {
        day_of_week: 6,
        session_name: 'Athletic & Functional',
        session_type: 'athletic',
        notes: 'Power, conditioning & mobility (+1 banana & 20g peanuts extra fuel)',
        exercises: [
          { name: 'Sled Push / Kettlebell Swings', target_sets: 4, rep_min: 15, rep_max: 15, rep_unit: 'reps', custom_increment_kg: 2.5, current_working_weight_kg: 16, form_cue: 'Explosive hip snap, neutral spine' },
          { name: 'Box Jumps', target_sets: 3, rep_min: 5, rep_max: 5, rep_unit: 'reps', custom_increment_kg: 0, current_working_weight_kg: 0, form_cue: 'Soft athletic landing, step down' },
          { name: 'Jump Rope Conditioning', target_sets: 5, rep_min: 60, rep_max: 60, rep_unit: 'sec', custom_increment_kg: 0, current_working_weight_kg: 0, form_cue: 'Light balls of feet, relaxed wrists' },
        ],
      },
      {
        day_of_week: 0,
        session_name: 'Full Rest & Budget Review',
        session_type: 'full_rest',
        notes: 'Meal prep & weekly budget audit',
        exercises: [],
      },
    ];

    for (const day of split) {
      const { data: insertedDay } = await supabase
        .from('workout_days')
        .insert({
          user_id: userId,
          day_of_week: day.day_of_week,
          session_name: day.session_name,
          session_type: day.session_type,
          notes: day.notes,
        })
        .select('id')
        .single();

      if (insertedDay && day.exercises.length > 0) {
        await supabase.from('workout_exercises').insert(
          day.exercises.map((ex, idx) => ({
            user_id: userId,
            workout_day_id: insertedDay.id,
            name: ex.name,
            target_sets: ex.target_sets,
            rep_min: ex.rep_min,
            rep_max: ex.rep_max,
            rep_unit: ex.rep_unit,
            custom_increment_kg: ex.custom_increment_kg > 0 ? ex.custom_increment_kg : null,
            current_working_weight_kg: 0,
            rest_seconds: 90,
            form_cue: ex.form_cue,
            sort_order: idx + 1,
            is_active: true,
          }))
        );
      }
    }
  }

  // 16-Week Milestones (Week 0 baseline = 61.0 kg -> Week 16 = 65.0 kg)
  const { count: milestoneCount } = await supabase
    .from('weekly_milestones')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!milestoneCount) {
    const milestones = Array.from({ length: 17 }, (_, week) => ({
      user_id: userId,
      week_number: week,
      morning_weight_kg: null,
      target_weight_kg: 0,
      weekly_change_kg: null,
      status: 'Pending',
      hit_overload: false,
      budget_adhered: false,
      top_pr_note: null,
    }));
    await supabase.from('weekly_milestones').insert(milestones);
  }

  // Meal Schedule Blocks
  const { count: mealCount } = await supabase
    .from('meal_schedule_blocks')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!mealCount) {
    const meals = [
      { block_time: '06:45:00', title: 'Wake & Hydrate', description: '500ml water + sunlight exposure', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'HYDRATION', sort_order: 1 },
      { block_time: '07:45:00', title: 'Breakfast (5 Eggs + Oats)', description: '5 whole/white eggs + 60g oats + banana', estimated_kcal: 680, estimated_protein_g: 36, source_tag: 'HOME', sort_order: 2 },
      { block_time: '13:00:00', title: 'Office Lunch (Rice + Chicken/Soya)', description: '250g cooked rice + 150g chicken or 60g soya + dal/veg', estimated_kcal: 790, estimated_protein_g: 46, source_tag: 'OFFICE', sort_order: 3 },
      { block_time: '16:30:00', title: 'Pre-Gym Desk Snack', description: '2 bananas + 30g roasted peanuts (Sat: +1 banana & 20g peanuts)', estimated_kcal: 340, estimated_protein_g: 10, source_tag: 'DESK', sort_order: 4 },
      { block_time: '17:30:00', title: 'Gym Training Window', description: '5:30 PM – 6:45 PM progressive overload session', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'TRAINING', sort_order: 5 },
      { block_time: '19:45:00', title: 'Post-Gym Dinner', description: '3 rotis/rice + chicken/soya + curd + veggies', estimated_kcal: 740, estimated_protein_g: 38, source_tag: 'HOME', sort_order: 6 },
      { block_time: '21:45:00', title: 'Warm Milk + Peanuts', description: '500ml warm toned milk + 30g peanuts', estimated_kcal: 300, estimated_protein_g: 18, source_tag: 'NIGHT', sort_order: 7 },
      { block_time: '22:30:00', title: 'Sleep Wind-Down', description: 'Target 7.5–8 hrs recovery sleep', estimated_kcal: 0, estimated_protein_g: 0, source_tag: 'SLEEP', sort_order: 8 },
    ];
    await supabase.from('meal_schedule_blocks').insert(
      meals.map((m) => ({ ...m, user_id: userId, is_active: true }))
    );
  }

  // Monthly Budget (₹3,246.50 food extras + ₹1,350 gym fee = ₹4,596.50)
  await supabase.from('budget_settings').upsert(
    {
      user_id: userId,
      target_monthly_budget: 4500,
      hard_max_budget: 5000,
      gym_monthly_fee: 1350,
      gym_fee_cap: 1500,
    },
    { onConflict: 'user_id' }
  );

  const { count: budgetCount } = await supabase
    .from('budget_items')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!budgetCount) {
    const budgetItems = [
      { name: 'Eggs (5/day)', unit: 'eggs', qty_per_month: 150, unit_price: 6.5, notes: '30g protein/day baseline', sort_order: 1 },
      { name: 'Toned Milk (500ml/day)', unit: 'L', qty_per_month: 15, unit_price: 52, notes: '16g protein + 300 kcal/day', sort_order: 2 },
      { name: 'Bananas (2–3/day)', unit: 'pcs', qty_per_month: 75, unit_price: 5.5, notes: 'Pre-gym fast carbs', sort_order: 3 },
      { name: 'Raw Peanuts (60g/day)', unit: 'kg', qty_per_month: 1.8, unit_price: 130, notes: 'Calorie density + 15g protein', sort_order: 4 },
      { name: 'Soya Chunks (50g/day)', unit: 'kg', qty_per_month: 1.5, unit_price: 130, notes: '52g protein per 100g', sort_order: 5 },
      { name: 'Chicken Breast (~83g/day)', unit: 'kg', qty_per_month: 2.5, unit_price: 260, notes: 'Lean complete protein', sort_order: 6 },
    ];
    await supabase.from('budget_items').insert(
      budgetItems.map((b) => ({ ...b, user_id: userId, is_active: true }))
    );
  }

  // Gear Checklist (Must, Useful, Later, Skip)
  const { count: gearCount } = await supabase
    .from('gear_checklist_items')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!gearCount) {
    const gear = [
      { priority: 'Must', name: 'Digital Kitchen Food Scale', rationale: 'Precision macro & calorie tracking for peanuts/rice/chicken', est_low: 450, est_high: 650, already_have: false, sort_order: 1 },
      { priority: 'Must', name: 'Gym Bag & 700ml Shaker', rationale: 'Office-to-gym 5:30 PM carry setup', est_low: 400, est_high: 700, already_have: false, sort_order: 2 },
      { priority: 'Must', name: 'Microfiber Gym Towel', rationale: 'Bench hygiene', est_low: 150, est_high: 250, already_have: false, sort_order: 3 },
      { priority: 'Useful', name: 'Cotton Lifting Straps', rationale: 'Stops grip from limiting heavy RDLs & rows', est_low: 350, est_high: 500, already_have: false, sort_order: 4 },
      { priority: 'Useful', name: 'Speed Jump Rope', rationale: 'Saturday athletic conditioning (5×1m)', est_low: 250, est_high: 450, already_have: false, sort_order: 5 },
      { priority: 'Later', name: 'Creatine Monohydrate (250g)', rationale: 'Unlock after 12 weeks >=80% adherence', est_low: 750, est_high: 950, already_have: false, sort_order: 6 },
      { priority: 'Skip', name: 'Mass Gainer Powder', rationale: 'Expensive sugar; whole food + peanuts beats it', est_low: 1800, est_high: 3000, already_have: false, sort_order: 7 },
      { priority: 'Skip', name: 'BCAAs / Pre-Workout / Gloves', rationale: 'Unnecessary on 125g+ protein & black coffee', est_low: 1500, est_high: 2800, already_have: false, sort_order: 8 },
    ];
    await supabase.from('gear_checklist_items').insert(
      gear.map((g) => ({ ...g, user_id: userId }))
    );
  }

  // Notification Schedules
  const { count: notifCount } = await supabase
    .from('notification_schedules')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!notifCount) {
    await supabase.from('notification_schedules').insert(
      DEFAULT_NOTIFICATION_CADENCE.map((s) => ({
        ...s,
        trigger_time: s.trigger_time.length === 5 ? `${s.trigger_time}:00` : s.trigger_time,
        user_id: userId,
        enabled: true,
      }))
    );
  }

  await supabase
    .from('profiles')
    .update({ onboarding_completed: true })
    .eq('id', userId);
}
