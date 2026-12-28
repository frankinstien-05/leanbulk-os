import { inferExerciseQuality } from './training-engine';
import { canonicalExerciseKey, MAJOR_MUSCLES } from './workout-plan-validator';
import type { RecentWorkoutSet, WeightUnit, WorkoutExercise } from './types';
import { formatWeight, resolveOverloadIncrementKg, roundTo } from './units';

export interface PersistedSetEntry {
  setNumber: number;
  weightKg: number;
  reps: number;
  rpe: string;
  done: boolean;
  updatedAt: number;
}

export interface WorkoutDateSessionLog {
  date: string; // YYYY-MM-DD (local calendar date)
  exerciseSets: Record<
    string,
    {
      name: string;
      targetSets: number;
      sets: PersistedSetEntry[];
    }
  >;
  checkedPrepIds: Record<string, boolean>;
  acceptedPrEx: Record<string, number>;
  finishedSession: {
    sessionName: string;
    overloadCount: number;
    finishedAt: string;
  } | null;
  updatedAt: number;
}

export interface WorkoutWeeklyLogStore {
  userId: string;
  selectedDow?: number;
  selectedDowDate?: string;
  sessionsByDate: Record<string, WorkoutDateSessionLog>;
}

export interface ResolvedSetRow {
  weightKg: number;
  reps: number;
  rpe: string;
  done: boolean;
  hintWeightKg: number | null;
  hintReps: number | null;
  hintDate: string | null;
}

export interface ExerciseProgressTrend {
  exerciseId: string;
  exerciseName: string;
  latestDate: string;
  latestTopWeightKg: number;
  latestAvgReps: number;
  latestSetCount: number;
  latestAvgRpe: number | null;
  previousDate: string | null;
  previousTopWeightKg: number | null;
  previousAvgReps: number | null;
  trend: 'up' | 'flat' | 'down' | 'baseline';
  targetSets: number;
  repMin: number;
  repMax: number;
  incrementKg: number;
  progressionRule: string;
  suggestedNextWeightKg: number;
  suggestedTargetReps: string;
  suggestionReason: string;
}

export interface WorkoutProgressionSummary {
  hasLoggedHistory: boolean;
  totalLoggedSets: number;
  exercises: ExerciseProgressTrend[];
  summaryText: string;
}

/**
 * Formats a JS Date into YYYY-MM-DD using the runtime's local calendar clock.
 */
export function getLocalIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns local weekday (0=Sun..6=Sat) for a YYYY-MM-DD calendar date.
 */
export function getWeekdayForIsoDate(isoDate: string): number {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return new Date().getDay();
  }
  return new Date(parts[0], parts[1] - 1, parts[2]).getDay();
}

/**
 * Adds deltaDays calendar days to a YYYY-MM-DD date cleanly without DST drift.
 */
export function addDaysIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns exact whole calendar days (toIso - fromIso).
 */
export function diffDaysIsoDate(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / 86400000);
}

/**
 * Maps a weekday tab (0=Sun..6=Sat) to its active 7-day cycle date ending on todayLocalIso:
 * - On Mon 2026-12-28: MON -> 2026-12-28, SUN -> 2026-12-27, ..., TUE -> 2026-12-22.
 * - On Tue 2026-12-29: MON -> 2026-12-28 (still kept!), TUE -> 2026-12-29 (rolled over!).
 * - On Next Mon 2027-01-04: MON -> 2027-01-04 (old 2026-12-28 entry is 7 days old -> unchecked + hint!).
 */
export function getActiveCycleDateForWeekday(targetDow: number, todayLocalIso: string): string {
  const todayDow = getWeekdayForIsoDate(todayLocalIso);
  const daysBack = (todayDow - targetDow + 7) % 7;
  return addDaysIsoDate(todayLocalIso, -daysBack);
}

/**
 * Collects historical weight/rep hints strictly older than `cycleDate` (`date < cycleDate`),
 * checking both `recentWorkoutSets` (Postgres/snapshot) and local `sessionsByDate` logs,
 * matching by exact exercise ID first, then canonical exercise name (preserves hints across plan edits).
 */
export function findLastWeightHintsForExercise(params: {
  exercise: Pick<WorkoutExercise, 'id' | 'name' | 'target_sets'>;
  cycleDate: string;
  sessionsByDate: Record<string, WorkoutDateSessionLog>;
  recentWorkoutSets: RecentWorkoutSet[];
}): Map<number, { weightKg: number; reps: number; date: string }> {
  const { exercise, cycleDate, sessionsByDate, recentWorkoutSets } = params;
  const exCanonical = canonicalExerciseKey(exercise.name);
  const hintsBySetNum = new Map<number, { weightKg: number; reps: number; date: string }>();

  interface Candidate {
    date: string;
    setNumber: number;
    weightKg: number;
    reps: number;
    exactIdMatch: boolean;
  }
  const candidates: Candidate[] = [];

  for (const s of recentWorkoutSets) {
    if (!s.session_date || s.session_date >= cycleDate) continue;
    const exactId = s.exercise_id === exercise.id;
    const nameMatch =
      !exactId &&
      Boolean(s.exercise_name) &&
      canonicalExerciseKey(s.exercise_name!) === exCanonical;
    if (!exactId && !nameMatch) continue;
    if (s.weight_kg <= 0 && s.reps_completed <= 0) continue;
    candidates.push({
      date: s.session_date,
      setNumber: s.set_number,
      weightKg: Number(s.weight_kg),
      reps: Number(s.reps_completed),
      exactIdMatch: exactId,
    });
  }

  for (const [dateKey, session] of Object.entries(sessionsByDate)) {
    if (!dateKey || dateKey >= cycleDate) continue;
    for (const [exId, entry] of Object.entries(session.exerciseSets ?? {})) {
      const exactId = exId === exercise.id;
      const nameMatch = !exactId && Boolean(entry.name) && canonicalExerciseKey(entry.name) === exCanonical;
      if (!exactId && !nameMatch) continue;
      for (const st of entry.sets ?? []) {
        if (!st.done && st.weightKg <= 0) continue;
        if (st.weightKg <= 0 && st.reps <= 0) continue;
        candidates.push({
          date: dateKey,
          setNumber: st.setNumber,
          weightKg: Number(st.weightKg),
          reps: Number(st.reps),
          exactIdMatch: exactId,
        });
      }
    }
  }

  // Sort newest date first, prioritizing exact exercise ID match on ties
  candidates.sort((a, b) => {
    const dc = b.date.localeCompare(a.date);
    if (dc !== 0) return dc;
    if (a.exactIdMatch !== b.exactIdMatch) return a.exactIdMatch ? -1 : 1;
    return a.setNumber - b.setNumber;
  });

  // Pick newest session's values per set_number (and keep Set 1 as fallback hint for higher sets)
  for (const c of candidates) {
    if (!hintsBySetNum.has(c.setNumber)) {
      hintsBySetNum.set(c.setNumber, {
        weightKg: c.weightKg,
        reps: c.reps,
        date: c.date,
      });
    }
  }
  const fallbackTop = candidates[0];
  if (fallbackTop) {
    for (let sNum = 1; sNum <= exercise.target_sets; sNum += 1) {
      if (!hintsBySetNum.has(sNum)) {
        hintsBySetNum.set(sNum, {
          weightKg: fallbackTop.weightKg,
          reps: fallbackTop.reps,
          date: fallbackTop.date,
        });
      }
    }
  }

  return hintsBySetNum;
}

/**
 * Resolves set rows for a given exercise on a weekday's active cycle date:
 * - Preserves logged weights & completed checkboxes for `cycleDate` (until that weekday next week).
 * - When the week rolls over (`cycleDate` has no entry yet), returns unchecked sets (`done: false`)
 *   alongside `hintWeightKg` / `hintReps` / `hintDate` from the previous week!
 */
export function resolveSetsForExerciseOnDate(params: {
  exercise: WorkoutExercise;
  cycleDate: string;
  sessionsByDate: Record<string, WorkoutDateSessionLog>;
  recentWorkoutSets: RecentWorkoutSet[];
}): ResolvedSetRow[] {
  const { exercise, cycleDate, sessionsByDate, recentWorkoutSets } = params;
  const session = sessionsByDate[cycleDate];
  const draftEntry = session?.exerciseSets?.[exercise.id];
  const hintsBySet = findLastWeightHintsForExercise({
    exercise,
    cycleDate,
    sessionsByDate,
    recentWorkoutSets,
  });

  const rows: ResolvedSetRow[] = [];
  for (let idx = 0; idx < exercise.target_sets; idx += 1) {
    const setNum = idx + 1;
    const draftSet = draftEntry?.sets?.find((s) => s.setNumber === setNum) ?? draftEntry?.sets?.[idx];
    const serverSet = recentWorkoutSets.find(
      (s) => s.session_date === cycleDate && s.exercise_id === exercise.id && s.set_number === setNum
    );
    const hint = hintsBySet.get(setNum);

    if (draftSet && (!serverSet || draftSet.updatedAt >= 0)) {
      // If server confirms done while stale draft wasn't done, preserve done=true;
      // if draft explicitly unchecked later, draft holds updatedAt.
      const done = serverSet ? (draftSet.updatedAt > 0 ? draftSet.done : true) : draftSet.done;
      rows.push({
        weightKg: Number(draftSet.weightKg),
        reps: Number(draftSet.reps),
        rpe: String(draftSet.rpe || '8'),
        done,
        hintWeightKg: hint?.weightKg ?? null,
        hintReps: hint?.reps ?? null,
        hintDate: hint?.date ?? null,
      });
    } else if (serverSet) {
      rows.push({
        weightKg: Number(serverSet.weight_kg),
        reps: Number(serverSet.reps_completed),
        rpe: serverSet.rpe != null ? String(serverSet.rpe) : '8',
        done: true,
        hintWeightKg: hint?.weightKg ?? null,
        hintReps: hint?.reps ?? null,
        hintDate: hint?.date ?? null,
      });
    } else {
      // Fresh/rolled-over weekday: UNCHECKED sets, with last weights as hints
      rows.push({
        weightKg: exercise.current_working_weight_kg > 0 ? exercise.current_working_weight_kg : 0,
        reps: exercise.rep_min,
        rpe: '8',
        done: false,
        hintWeightKg: hint?.weightKg ?? null,
        hintReps: hint?.reps ?? null,
        hintDate: hint?.date ?? null,
      });
    }
  }

  return rows;
}

/**
 * Analyzes logged workout set history across sessions to compute trend & next weight/rep suggestions
 * strictly following each exercise's progression rule. Never guesses when no sets are logged.
 */
export function buildWorkoutProgressionSummary(params: {
  exercises: WorkoutExercise[];
  recentSets: RecentWorkoutSet[];
  defaultIncrementKg?: number;
  weightUnit?: WeightUnit;
}): WorkoutProgressionSummary {
  const { exercises, recentSets, defaultIncrementKg = 2.5, weightUnit = 'kg' } = params;

  const validSets = recentSets.filter(
    (s) => s.weight_kg > 0 || s.reps_completed > 0
  );
  if (validSets.length === 0) {
    return {
      hasLoggedHistory: false,
      totalLoggedSets: 0,
      exercises: [],
      summaryText:
        'No logged workout sets found yet. Do NOT guess weights or trends — ask the athlete to log working sets in Workout Lab first.',
    };
  }

  const activeById = new Map(exercises.map((e) => [e.id, e]));
  const activeByCanon = new Map(exercises.map((e) => [canonicalExerciseKey(e.name), e]));

  interface GroupBucket {
    exercise: WorkoutExercise;
    byDate: Map<string, RecentWorkoutSet[]>;
  }
  const buckets = new Map<string, GroupBucket>();

  for (const s of validSets) {
    const matchedEx =
      activeById.get(s.exercise_id) ??
      (s.exercise_name ? activeByCanon.get(canonicalExerciseKey(s.exercise_name)) : undefined);
    const key = matchedEx?.id ?? s.exercise_id;
    const fallbackEx: WorkoutExercise = matchedEx ?? {
      id: s.exercise_id,
      user_id: 'athlete',
      workout_day_id: '',
      name: s.exercise_name ?? 'Logged Exercise',
      quality: inferExerciseQuality(s.exercise_name ?? ''),
      target_sets: 3,
      rep_min: 6,
      rep_max: 10,
      rep_unit: 'reps',
      custom_increment_kg: defaultIncrementKg,
      current_working_weight_kg: s.weight_kg,
      rest_seconds: 90,
      form_cue: null,
      sort_order: 1,
      is_active: true,
    };

    if (!buckets.has(key)) {
      buckets.set(key, { exercise: fallbackEx, byDate: new Map() });
    }
    const bucket = buckets.get(key)!;
    const dateKey = s.session_date;
    const list = bucket.byDate.get(dateKey) ?? [];
    list.push(s);
    bucket.byDate.set(dateKey, list);
  }

  const trends: ExerciseProgressTrend[] = [];

  for (const { exercise, byDate } of buckets.values()) {
    const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a));
    const latestDate = dates[0];
    const previousDate = dates[1] ?? null;
    const latestSets = byDate.get(latestDate) ?? [];
    const prevSets = previousDate ? byDate.get(previousDate) ?? [] : [];

    const latestTopWeightKg = roundTo(Math.max(...latestSets.map((s) => Number(s.weight_kg))), 2);
    const latestAvgReps = roundTo(
      latestSets.reduce((sum, s) => sum + Number(s.reps_completed), 0) / latestSets.length,
      1
    );
    const rpeVals = latestSets.map((s) => s.rpe).filter((r): r is number => r !== null && r !== undefined);
    const latestAvgRpe =
      rpeVals.length > 0
        ? roundTo(rpeVals.reduce((a, b) => a + b, 0) / rpeVals.length, 1)
        : null;

    const previousTopWeightKg =
      prevSets.length > 0 ? roundTo(Math.max(...prevSets.map((s) => Number(s.weight_kg))), 2) : null;
    const previousAvgReps =
      prevSets.length > 0
        ? roundTo(prevSets.reduce((sum, s) => sum + Number(s.reps_completed), 0) / prevSets.length, 1)
        : null;

    let trend: ExerciseProgressTrend['trend'] = 'baseline';
    if (previousTopWeightKg !== null && previousAvgReps !== null) {
      if (
        latestTopWeightKg > previousTopWeightKg ||
        (latestTopWeightKg === previousTopWeightKg && latestAvgReps > previousAvgReps + 0.2)
      ) {
        trend = 'up';
      } else if (
        latestTopWeightKg < previousTopWeightKg ||
        (latestTopWeightKg === previousTopWeightKg && latestAvgReps < previousAvgReps - 0.5)
      ) {
        trend = 'down';
      } else {
        trend = 'flat';
      }
    }

    const incKg = resolveOverloadIncrementKg(exercise.custom_increment_kg, defaultIncrementKg);
    const relevant = latestSets.slice(0, exercise.target_sets);
    const hitTargetSetsCount = relevant.length >= exercise.target_sets;
    const allHitCeiling = hitTargetSetsCount && relevant.every((s) => s.reps_completed >= exercise.rep_max);
    const highRpe = latestAvgRpe !== null && latestAvgRpe >= 9.5;

    let suggestedNextWeightKg = latestTopWeightKg;
    let suggestedTargetReps = `${exercise.rep_min}–${exercise.rep_max}`;
    let suggestionReason = '';

    if (trend === 'down' || (highRpe && latestAvgReps < exercise.rep_min)) {
      suggestedNextWeightKg = latestTopWeightKg;
      suggestedTargetReps = `${exercise.rep_min}–${exercise.rep_max}`;
      suggestionReason = `Hold ${formatWeight(latestTopWeightKg, weightUnit)} and rebuild clean reps (1–3 RIR) before adding weight.`;
    } else if (allHitCeiling && !highRpe) {
      suggestedNextWeightKg = roundTo(latestTopWeightKg + incKg, 2);
      suggestedTargetReps = `${exercise.rep_min}–${exercise.rep_max}`;
      suggestionReason = `Hit ${exercise.rep_max}+ reps across all ${exercise.target_sets} sets at ${formatWeight(latestTopWeightKg, weightUnit)} → increase to ${formatWeight(suggestedNextWeightKg, weightUnit)} for ${exercise.rep_min} reps.`;
    } else {
      const nextRepGoal = Math.min(exercise.rep_max, Math.ceil(latestAvgReps) + 1);
      suggestedNextWeightKg = latestTopWeightKg;
      suggestedTargetReps = `${nextRepGoal}–${exercise.rep_max}`;
      suggestionReason = `Stay at ${formatWeight(latestTopWeightKg, weightUnit)} and aim for ${nextRepGoal}–${exercise.rep_max} reps across all ${exercise.target_sets} sets before bumping +${formatWeight(incKg, weightUnit)}.`;
    }

    const progRule =
      exercise.progression_rule ??
      `Hit ${exercise.target_sets}×${exercise.rep_max} at 1–2 RIR → +${formatWeight(incKg, weightUnit)}`;

    trends.push({
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      latestDate,
      latestTopWeightKg,
      latestAvgReps,
      latestSetCount: latestSets.length,
      latestAvgRpe,
      previousDate,
      previousTopWeightKg,
      previousAvgReps,
      trend,
      targetSets: exercise.target_sets,
      repMin: exercise.rep_min,
      repMax: exercise.rep_max,
      incrementKg: incKg,
      progressionRule: progRule,
      suggestedNextWeightKg,
      suggestedTargetReps,
      suggestionReason,
    });
  }

  trends.sort((a, b) => b.latestDate.localeCompare(a.latestDate));
  const summaryLines = trends.slice(0, 8).map((t) => {
    const prevPart =
      t.previousTopWeightKg !== null
        ? ` (prev ${t.previousDate}: ${formatWeight(t.previousTopWeightKg, weightUnit)} × ${t.previousAvgReps})`
        : '';
    return `- ${t.exerciseName} [${t.trend.toUpperCase()}]: last ${t.latestDate} logged ${t.latestSetCount} set(s) @ ${formatWeight(t.latestTopWeightKg, weightUnit)} avg ${t.latestAvgReps} reps${t.latestAvgRpe !== null ? ` RPE ${t.latestAvgRpe}` : ''}${prevPart} → Next: ${t.suggestionReason}`;
  });

  return {
    hasLoggedHistory: true,
    totalLoggedSets: validSets.length,
    exercises: trends,
    summaryText: summaryLines.join('\n'),
  };
}
