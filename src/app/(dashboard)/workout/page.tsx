'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Check,
  Disc,
  Flame,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { AppShell } from '@/components/swiss/AppShell';
import { useAppData } from '@/lib/store/AppDataProvider';
import {
  calculateBarbellPlates,
  evaluateFatigueAndDeload,
  getExerciseSwaps,
  suggestRestSeconds,
} from '@/lib/intelligence';
import {
  ALL_EQUIPMENT_OPTIONS,
  buildSessionPrepAndCooldown,
  inferExerciseQuality,
  orderExercisesByQuality,
} from '@/lib/training-engine';
import { evaluateDoubleProgression } from '@/lib/scoring';
import {
  dispatchRestTimerNotification,
  playHabitCheckSound,
  playTimerCompleteBeep,
  requestTimerWakeLock,
  unlockAudioContext,
} from '@/lib/sound-haptics';
import {
  displayWeightToKg,
  formatWeight,
  kgToDisplayWeight,
  resolveOverloadIncrementKg,
} from '@/lib/units';

interface LocalSetState {
  weightKg: number;
  reps: number;
  rpe: string;
  done: boolean;
}

const DAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const REST_PRESETS = [60, 90, 150, 180] as const;
const RPE_OPTIONS = ['6', '7', '8', '9', '10'] as const;

export default function WorkoutPage() {
  const {
    snapshot,
    updatePreferences,
    updateExerciseConfig,
    logWorkoutSet,
    swapWorkoutExercise,
    applyDeloadWeek,
    finishWorkoutSession,
  } = useAppData();
  const prefersReduced = useReducedMotion();
  const prefs = snapshot.preferences;

  const todayDow = new Date(`${snapshot.todayDate}T12:00:00Z`).getUTCDay();
  const [selectedDow, setSelectedDow] = useState<number>(todayDow);
  const [setsByEx, setSetsByEx] = useState<Record<string, LocalSetState[]>>({});
  const [acceptedPrEx, setAcceptedPrEx] = useState<Record<string, number>>({});
  const [sessionLoggedMsg, setSessionLoggedMsg] = useState<string | null>(null);
  const [editingIncExId, setEditingIncExId] = useState<string | null>(null);
  const [customIncInput, setCustomIncInput] = useState('');
  const [plateCalcOpenByEx, setPlateCalcOpenByEx] = useState<Record<string, boolean>>({});
  const [swapOpenExId, setSwapOpenExId] = useState<string | null>(null);
  const [deloadApplying, setDeloadApplying] = useState(false);
  const [deloadAppliedMsg, setDeloadAppliedMsg] = useState<string | null>(null);
  const [checkedPrepIds, setCheckedPrepIds] = useState<Record<string, boolean>>({});
  const [splitConfigOpen, setSplitConfigOpen] = useState(false);
  const [equipmentDraft, setEquipmentDraft] = useState<string[]>(
    prefs.available_equipment ?? ['barbell', 'dumbbells', 'bench', 'cable', 'pullup_bar', 'kettlebell', 'plyo_box', 'jump_rope']
  );
  const [referenceSplitDraft, setReferenceSplitDraft] = useState(prefs.reference_workout_split ?? '');

  // Timestamp-based Rest timer state (survives background/throttle + WakeLock + Audio unlock)
  const [selectedPresetSec, setSelectedPresetSec] = useState<number>(90);
  const [restSeconds, setRestSeconds] = useState(90);
  const [restRunning, setRestRunning] = useState(false);
  const [restEndTimeMs, setRestEndTimeMs] = useState<number | null>(null);
  const [restAlertActive, setRestAlertActive] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const firedEndMsRef = useRef<number | null>(null);

  // Restore active timestamped timer on reload
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem('lbos_rest_timer');
      if (!raw) return;
      const saved = JSON.parse(raw) as { endTimeMs?: number; presetSec?: number };
      if (saved.presetSec) setSelectedPresetSec(saved.presetSec);
      if (typeof saved.endTimeMs === 'number' && saved.endTimeMs > Date.now()) {
        setRestEndTimeMs(saved.endTimeMs);
        setRestSeconds(Math.max(1, Math.ceil((saved.endTimeMs - Date.now()) / 1000)));
        setRestRunning(true);
      } else if (
        typeof saved.endTimeMs === 'number' &&
        Date.now() - saved.endTimeMs < 15 * 60 * 1000 &&
        firedEndMsRef.current !== saved.endTimeMs
      ) {
        firedEndMsRef.current = saved.endTimeMs;
        window.localStorage.removeItem('lbos_rest_timer');
        setRestSeconds(0);
        setRestRunning(false);
        setRestAlertActive(true);
        const soundOn = prefs.sound_enabled && prefs.rest_timer_sound_enabled !== false;
        const vibOn = prefs.haptics_enabled && prefs.rest_timer_vibrate_enabled !== false;
        playTimerCompleteBeep(soundOn, vibOn);
        if (prefs.rest_timer_notify_enabled !== false) {
          void dispatchRestTimerNotification();
        }
      } else {
        window.localStorage.removeItem('lbos_rest_timer');
      }
    } catch {
      // Ignore invalid persisted timer
    }
  }, []);

  useEffect(() => {
    const releaseLock = () => {
      const sentinel = wakeLockRef.current;
      wakeLockRef.current = null;
      if (sentinel) void sentinel.release().catch(() => {});
    };

    if (!restRunning || !restEndTimeMs) {
      if (timerRef.current) clearInterval(timerRef.current);
      releaseLock();
      return;
    }

    let cancelled = false;
    void requestTimerWakeLock().then((sentinel) => {
      if (cancelled) {
        if (sentinel) void sentinel.release().catch(() => {});
      } else {
        wakeLockRef.current = sentinel;
      }
    });

    const syncRemaining = () => {
      const diffMs = restEndTimeMs - Date.now();
      if (diffMs <= 0) {
        setRestSeconds(0);
        setRestRunning(false);
        setRestEndTimeMs(null);
        if (typeof window !== 'undefined') {
          window.localStorage.removeItem('lbos_rest_timer');
        }
        if (firedEndMsRef.current !== restEndTimeMs) {
          firedEndMsRef.current = restEndTimeMs;
          setRestAlertActive(true);
          const soundOn = prefs.sound_enabled && prefs.rest_timer_sound_enabled !== false;
          const vibOn = prefs.haptics_enabled && prefs.rest_timer_vibrate_enabled !== false;
          playTimerCompleteBeep(soundOn, vibOn);
          if (prefs.rest_timer_notify_enabled !== false) {
            void dispatchRestTimerNotification();
          }
        }
        releaseLock();
        return;
      }
      setRestSeconds(Math.ceil(diffMs / 1000));
    };

    syncRemaining();
    timerRef.current = setInterval(syncRemaining, 250);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncRemaining();
        if (!wakeLockRef.current) {
          void requestTimerWakeLock().then((s) => {
            if (!cancelled && s) wakeLockRef.current = s;
          });
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseLock();
    };
  }, [
    restRunning,
    restEndTimeMs,
    prefs.sound_enabled,
    prefs.haptics_enabled,
    prefs.rest_timer_sound_enabled,
    prefs.rest_timer_vibrate_enabled,
    prefs.rest_timer_notify_enabled,
  ]);

  const orderedDays = useMemo(() => {
    const order = [1, 2, 3, 4, 5, 6, 0];
    return order
      .map((dow) => snapshot.workoutDays.find((d) => d.day_of_week === dow))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));
  }, [snapshot.workoutDays]);

  const activeDay =
    snapshot.workoutDays.find((d) => d.day_of_week === selectedDow) ?? orderedDays[0];

  const dayExercises = useMemo(
    () =>
      orderExercisesByQuality(
        snapshot.workoutExercises
          .filter((ex) => ex.workout_day_id === activeDay?.id && ex.is_active)
          .map((ex) => ({ ...ex, quality: ex.quality ?? inferExerciseQuality(ex.name) }))
      ),
    [snapshot.workoutExercises, activeDay?.id]
  );

  const sessionPrep = useMemo(() => {
    if (!activeDay) return { warmup: [], cooldown: [] };
    if (activeDay.warmup_blocks && activeDay.warmup_blocks.length > 0) {
      return {
        warmup: activeDay.warmup_blocks,
        cooldown: activeDay.cooldown_blocks ?? [],
      };
    }
    return buildSessionPrepAndCooldown(activeDay, dayExercises, prefs.weight_unit);
  }, [activeDay, dayExercises, prefs.weight_unit]);

  // Auto-select rest preset for the first active exercise on the selected day
  useEffect(() => {
    if (dayExercises.length > 0 && !restRunning) {
      const suggested = suggestRestSeconds(dayExercises[0].name);
      setSelectedPresetSec(suggested);
      setRestSeconds(suggested);
    }
  }, [activeDay?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const fatigueAssessment = useMemo(
    () =>
      evaluateFatigueAndDeload(
        snapshot.recentWorkoutSets ?? [],
        snapshot.recentCheckins,
        snapshot.workoutExercises
      ),
    [snapshot.recentWorkoutSets, snapshot.recentCheckins, snapshot.workoutExercises]
  );

  const prevExerciseSigRef = useRef<Record<string, string>>({});
  useEffect(() => {
    const nextSig: Record<string, string> = {};
    for (const ex of snapshot.workoutExercises) {
      nextSig[ex.id] = `${ex.name}|${ex.target_sets}|${ex.rep_min}|${ex.current_working_weight_kg}`;
    }
    const prevSig = prevExerciseSigRef.current;
    prevExerciseSigRef.current = nextSig;

    setSetsByEx((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      let changed = false;
      const next: Record<string, LocalSetState[]> = {};
      for (const [exId, rows] of Object.entries(prev)) {
        const exerciseUpdated = !nextSig[exId] || (prevSig[exId] !== undefined && prevSig[exId] !== nextSig[exId]);
        if (exerciseUpdated && !rows.some((r) => r.done)) {
          changed = true;
          continue;
        }
        next[exId] = rows;
      }
      return changed ? next : prev;
    });
  }, [snapshot.workoutExercises]);

  function getExerciseSets(
    exId: string,
    targetSets: number,
    defaultWeightKg: number,
    defaultReps: number
  ): LocalSetState[] {
    const existing = setsByEx[exId];
    if (existing && existing.length === targetSets) return existing;
    return Array.from({ length: targetSets }, () => ({
      weightKg: defaultWeightKg,
      reps: defaultReps,
      rpe: '8',
      done: false,
    }));
  }

  function updateSet(
    exId: string,
    targetSets: number,
    defaultWeightKg: number,
    defaultReps: number,
    setIdx: number,
    patch: Partial<LocalSetState>
  ) {
    setSetsByEx((prev) => {
      const current =
        prev[exId] ??
        Array.from({ length: targetSets }, () => ({
          weightKg: defaultWeightKg,
          reps: defaultReps,
          rpe: '8',
          done: false,
        }));
      const next = current.map((s, idx) => (idx === setIdx ? { ...s, ...patch } : s));
      return { ...prev, [exId]: next };
    });
  }

  function startRest(seconds: number) {
    unlockAudioContext();
    setRestAlertActive(false);
    if (
      prefs.rest_timer_notify_enabled !== false &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      void Promise.resolve(Notification.requestPermission()).catch(() => {});
    }
    const endMs = Date.now() + seconds * 1000;
    firedEndMsRef.current = null;
    setSelectedPresetSec(seconds);
    setRestSeconds(seconds);
    setRestEndTimeMs(endMs);
    setRestRunning(true);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          'lbos_rest_timer',
          JSON.stringify({ endTimeMs: endMs, presetSec: seconds })
        );
      } catch {
        // Ignore storage error
      }
    }
  }

  function pauseOrResumeRest() {
    unlockAudioContext();
    if (restRunning) {
      setRestRunning(false);
      setRestEndTimeMs(null);
      if (typeof window !== 'undefined') window.localStorage.removeItem('lbos_rest_timer');
    } else {
      const secToRun = restSeconds > 0 ? restSeconds : selectedPresetSec;
      startRest(secToRun);
    }
  }

  function resetRest(presetOverride?: number) {
    const nextSec = presetOverride ?? selectedPresetSec;
    setRestRunning(false);
    setRestEndTimeMs(null);
    setRestAlertActive(false);
    setSelectedPresetSec(nextSec);
    setRestSeconds(nextSec);
    if (typeof window !== 'undefined') window.localStorage.removeItem('lbos_rest_timer');
  }

  async function handleApplyDeload() {
    setDeloadApplying(true);
    try {
      await applyDeloadWeek(fatigueAssessment.suggestedDeloadPct || 10);
      setSetsByEx({});
      setDeloadAppliedMsg(`-${fatigueAssessment.suggestedDeloadPct || 10}% DELOAD APPLIED ACROSS LIFTS`);
    } finally {
      setDeloadApplying(false);
    }
  }

  const mm = String(Math.floor(restSeconds / 60)).padStart(2, '0');
  const ss = String(restSeconds % 60).padStart(2, '0');

  async function handleFinishSession() {
    if (!activeDay) return;
    const overloadCount = Object.keys(acceptedPrEx).length;
    await finishWorkoutSession(activeDay.session_name, overloadCount);
    setSessionLoggedMsg('SESSION LOGGED • +25 XP AWARDED');
    setTimeout(() => setSessionLoggedMsg(null), 4000);
  }

  return (
    <AppShell title="WORKOUT LAB" subtitle="DOUBLE PROGRESSION ENGINE">
      {/* Weekly Split Selector Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Weekly Split">
        {orderedDays.map((day) => {
          const active = day.day_of_week === selectedDow;
          const shortName = day.session_name.split('(')[0].trim();
          return (
            <button
              key={day.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedDow(day.day_of_week)}
              className={`editorial-border shrink-0 px-3 py-1.5 rounded-sm font-mono text-label-sm uppercase ${
                active
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface'
              }`}
            >
              {DAY_LABELS[day.day_of_week]} {shortName}
            </button>
          );
        })}
      </div>

      {/* Fatigue & Auto-Deload Guardrail Banner */}
      <section
        aria-label="Fatigue & Deload Guardrail"
        className={`editorial-card rounded p-3.5 flex flex-col gap-2 ${
          fatigueAssessment.status === 'deload_recommended'
            ? 'bg-light-warn/15 dark:bg-dark-warn/15'
            : 'bg-light-surface dark:bg-dark-surface'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {fatigueAssessment.status === 'deload_recommended' ? (
              <AlertTriangle className="w-4 h-4 text-light-warn dark:text-dark-warn shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-light-success dark:text-dark-success shrink-0" />
            )}
            <span className="font-mono text-label-sm uppercase font-bold">
              FATIGUE GUARDRAIL:{' '}
              {fatigueAssessment.status === 'deload_recommended'
                ? 'DELOAD RECOMMENDED'
                : fatigueAssessment.status === 'monitor'
                  ? 'MONITOR STRAIN'
                  : 'FRESH / GREEN'}
            </span>
          </div>
          {fatigueAssessment.avgRecentRpe !== null && (
            <span className="font-mono text-label-sm tabular-nums text-light-muted dark:text-dark-muted">
              AVG RPE {fatigueAssessment.avgRecentRpe} • {fatigueAssessment.highRpeSetCount} HIGH-RPE SETS
            </span>
          )}
        </div>

        <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
          {deloadAppliedMsg ?? fatigueAssessment.summary}
        </p>

        {fatigueAssessment.triggers.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {fatigueAssessment.triggers.map((t) => (
              <span
                key={t}
                className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm text-light-muted dark:text-dark-muted"
              >
                {t}
              </span>
            ))}
          </div>
        )}

        {fatigueAssessment.status === 'deload_recommended' && !deloadAppliedMsg && (
          <div className="pt-1">
            <button
              type="button"
              disabled={deloadApplying}
              onClick={() => void handleApplyDeload()}
              className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase disabled:opacity-50"
            >
              {deloadApplying ? 'APPLYING...' : `Apply -${fatigueAssessment.suggestedDeloadPct}% Deload`}
            </button>
          </div>
        )}
      </section>

      {/* Integrated Timestamped Rest Timer Pill */}
      <section
        aria-label="Rest Timer"
        className={`editorial-card rounded p-3.5 sm:p-4 flex flex-col gap-2.5 ${
          restAlertActive
            ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
            : 'bg-light-surface dark:bg-dark-surface'
        }`}
      >
        {restAlertActive && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/25">
            <span className="font-mono text-label-sm uppercase font-bold">
              REST COMPLETE — NEXT WORKING SET READY
            </span>
            <button
              type="button"
              onClick={() => setRestAlertActive(false)}
              className="px-2 py-0.5 rounded-sm border border-current font-mono text-label-sm uppercase"
            >
              ACK
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <Timer className={`w-5 h-5 shrink-0 ${restAlertActive ? 'text-current' : 'text-light-primary dark:text-dark-primary'}`} />
          <div>
            <span className={`font-mono text-label-sm uppercase block leading-none ${restAlertActive ? 'text-current/85' : 'text-light-muted dark:text-dark-muted'}`}>
              REST TIMER (AUTO {selectedPresetSec}s)
            </span>
            <span className="font-mono text-headline-md-mobile font-bold tabular-nums">
              {mm}:{ss}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {REST_PRESETS.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => resetRest(sec)}
              className={`border px-2 py-1 rounded-sm font-mono text-label-sm tabular-nums ${
                selectedPresetSec === sec && !restAlertActive
                  ? 'border-light-primary dark:border-dark-primary bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border-light-border-ink/30 dark:border-dark-border-ink/40 bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface'
              }`}
            >
              {sec}s
            </button>
          ))}
          <button
            type="button"
            onClick={pauseOrResumeRest}
            className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface font-mono text-label-sm uppercase inline-flex items-center gap-1"
          >
            {restRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {restRunning ? 'PAUSE' : 'START'}
          </button>
          <button
            type="button"
            onClick={() => resetRest()}
            aria-label="Reset rest timer"
            className="border border-light-border-ink/30 dark:border-dark-border-ink/40 p-1.5 rounded-sm bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
        </div>
      </section>

      {/* Equipment & Reference Split Controls (triggers Item 1 Auto-Regeneration) */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-3.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              ATHLETIC PERIODIZATION • POWER + STRENGTH + EXPLOSIVENESS + AESTHETICS
            </span>
            <span className="font-body text-body-md font-semibold">
              Equipment Filter ({equipmentDraft.length} active) {prefs.reference_workout_split ? '• Custom Split Saved' : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSplitConfigOpen((v) => !v)}
            className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {splitConfigOpen ? 'Hide' : 'Equipment & Split'}
          </button>
        </div>

        {splitConfigOpen && (
          <div className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {ALL_EQUIPMENT_OPTIONS.map((eq) => {
                const active = equipmentDraft.includes(eq.id);
                return (
                  <button
                    key={eq.id}
                    type="button"
                    onClick={() =>
                      setEquipmentDraft((prev) =>
                        prev.includes(eq.id) ? prev.filter((x) => x !== eq.id) : [...prev, eq.id]
                      )
                    }
                    className={`border px-2 py-1 rounded-sm font-mono text-label-sm uppercase ${
                      active
                        ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle dark:bg-dark-subtle'
                    }`}
                  >
                    {eq.label}
                  </button>
                );
              })}
            </div>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                Reference Workout Split (optional, e.g. &quot;Mon: Upper Push, Tue: Lower Squat, Thu: Pull, Fri: Hinge&quot;)
              </span>
              <textarea
                rows={2}
                value={referenceSplitDraft}
                onChange={(e) => setReferenceSplitDraft(e.target.value)}
                placeholder="Leave blank for balanced 4-day Upper/Lower + Sat Athletic Power split..."
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md"
              />
            </label>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void updatePreferences({
                    available_equipment: equipmentDraft,
                    reference_workout_split: referenceSplitDraft.trim(),
                  })
                }
                className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase"
              >
                Save &amp; Regenerate Split
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Distinct Checkable Warm-Up, Mobility & Potentiation Ramp-Up Section */}
      {sessionPrep.warmup.length > 0 && (
        <section
          aria-label="Warm-Up and Mobility Prep"
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-3.5 sm:p-4 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary block">
                PRE-SESSION PREP &amp; POTENTIATION
              </span>
              <h2 className="font-headline text-headline-md-mobile uppercase">
                WARM-UP &amp; MOBILITY BLOCK
              </h2>
            </div>
            <span className="font-mono text-label-sm uppercase tabular-nums text-light-muted dark:text-dark-muted">
              {sessionPrep.warmup.filter((w) => checkedPrepIds[w.id]).length}/{sessionPrep.warmup.length} READY
            </span>
          </div>
          <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
            {sessionPrep.warmup.map((item) => {
              const checked = Boolean(checkedPrepIds[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playHabitCheckSound(prefs.sound_enabled, prefs.haptics_enabled);
                    setCheckedPrepIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                  }}
                  className="w-full py-2.5 px-1 flex items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="editorial-border px-1.5 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-[10px] uppercase">
                        {item.kind.replace('_', ' ')}
                      </span>
                      <span className={`font-label text-label-lg ${checked ? 'line-through text-light-muted dark:text-dark-muted' : ''}`}>
                        {item.name}
                      </span>
                    </div>
                    <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted block mt-0.5">
                      {item.prescription} • {item.focus}
                    </span>
                  </div>
                  <span
                    className={`editorial-border w-7 h-7 rounded-sm flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                        : 'bg-light-surface dark:bg-dark-surface text-light-muted'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Rest Day Card OR Exercises */}
      {activeDay && (activeDay.session_type === 'active_rest' || activeDay.session_type === 'full_rest') ? (
        <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-5 flex flex-col gap-3">
          <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success">
            RECOVERY PROTOCOL
          </span>
          <h2 className="font-headline text-headline-md uppercase">{activeDay.session_name}</h2>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            {activeDay.notes}
          </p>
        </section>
      ) : (
        <div className="flex flex-col gap-4">
          {dayExercises.map((ex, idx) => {
            const incrementKg = resolveOverloadIncrementKg(
              ex.custom_increment_kg,
              prefs.default_weight_increment_kg
            );
            const sets = getExerciseSets(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min);
            const doneSets = sets.filter((s) => s.done);
            const progression = evaluateDoubleProgression({
              sets: doneSets.map((s) => ({ reps_completed: s.reps, weight_kg: s.weightKg })),
              targetSets: ex.target_sets,
              repMax: ex.rep_max,
              currentWorkingWeightKg: ex.current_working_weight_kg,
              incrementKg,
            });
            const acceptedTarget = acceptedPrEx[ex.id];
            const autoRest = suggestRestSeconds(ex.name);
            const plateCalcOpen = Boolean(plateCalcOpenByEx[ex.id]);
            const activeWeightKg = sets[0]?.weightKg ?? ex.current_working_weight_kg;
            const plateBreakdown = calculateBarbellPlates(activeWeightKg, 20, prefs.weight_unit);
            const swapOpen = swapOpenExId === ex.id;
            const swapOptions = swapOpen ? getExerciseSwaps(ex.name) : [];

            return (
              <article
                key={ex.id}
                className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-3.5 sm:p-4 flex flex-col gap-3"
              >
                <header className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                      <span
                        className={`editorial-border px-1.5 py-0.5 rounded-sm font-mono text-[10px] uppercase font-bold ${
                          (ex.quality ?? inferExerciseQuality(ex.name)) === 'power'
                            ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                            : (ex.quality ?? inferExerciseQuality(ex.name)) === 'strength'
                              ? 'bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn'
                              : 'bg-light-subtle dark:bg-dark-subtle'
                        }`}
                      >
                        {(ex.quality ?? inferExerciseQuality(ex.name)).toUpperCase()}
                      </span>
                      <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                        {ex.target_sets} × {ex.rep_min === ex.rep_max ? ex.rep_min : `${ex.rep_min}–${ex.rep_max}`}{' '}
                        {ex.rep_unit.toUpperCase()} • TARGET:{' '}
                        {ex.current_working_weight_kg > 0
                          ? formatWeight(ex.current_working_weight_kg, prefs.weight_unit)
                          : 'BODYWEIGHT'}{' '}
                        • REST {autoRest}s
                      </span>
                    </div>
                    <h2 className="font-headline text-headline-md-mobile uppercase break-words">
                      {idx + 1}. {ex.name}
                    </h2>
                    {ex.form_cue && (
                      <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
                        {ex.form_cue}
                      </p>
                    )}
                  </div>

                  {/* Customizable Per-Exercise Overload Increment Pill */}
                  {(ex.rep_unit === 'reps' || ex.rep_unit === 'reps/leg' || ex.rep_unit === 'm') && (
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {editingIncExId === ex.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const val = parseFloat(customIncInput);
                            if (val > 0) {
                              const kgVal = displayWeightToKg(val, prefs.weight_unit);
                              void updateExerciseConfig(ex.id, { custom_increment_kg: kgVal });
                            }
                            setEditingIncExId(null);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="number"
                            step="0.25"
                            min="0.25"
                            value={customIncInput}
                            onChange={(e) => setCustomIncInput(e.target.value)}
                            className="editorial-border w-16 px-1.5 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums"
                          />
                          <button
                            type="submit"
                            className="editorial-border px-2 py-0.5 rounded-sm bg-light-primary text-light-on-primary font-mono text-label-sm uppercase"
                          >
                            OK
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIncExId(ex.id);
                            setCustomIncInput(String(kgToDisplayWeight(incrementKg, prefs.weight_unit)));
                          }}
                          className="editorial-border px-2 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums"
                          title="Tap to customize overload increment for this exercise"
                        >
                          +{kgToDisplayWeight(incrementKg, prefs.weight_unit)} {prefs.weight_unit} step
                        </button>
                      )}
                    </div>
                  )}
                </header>

                {/* Gym-Floor Utility Strip: Plate Calculator + 1-Tap Equipment Swap */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setPlateCalcOpenByEx((prev) => ({ ...prev, [ex.id]: !prev[ex.id] }))
                    }
                    className={`border px-2 py-1 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
                      plateCalcOpen
                        ? 'border-light-primary dark:border-dark-primary bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'border-light-border-ink/30 dark:border-dark-border-ink/40 bg-light-subtle dark:bg-dark-subtle'
                    }`}
                  >
                    <Disc className="w-3.5 h-3.5" />
                    Plates
                  </button>
                  <button
                    type="button"
                    onClick={() => setSwapOpenExId(swapOpen ? null : ex.id)}
                    className={`border px-2 py-1 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
                      swapOpen
                        ? 'border-light-primary dark:border-dark-primary bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'border-light-border-ink/30 dark:border-dark-border-ink/40 bg-light-subtle dark:bg-dark-subtle'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Swap Equipment
                  </button>
                </div>

                {/* Inline Plate Calculator Row */}
                {plateCalcOpen && (
                  <div className="border-t border-light-border-ink/15 dark:border-dark-border-ink/25 pt-2.5 flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-label-sm">
                      <span className="uppercase text-light-muted dark:text-dark-muted">
                        BAR: {plateBreakdown.barWeight} {plateBreakdown.unit} • TARGET:{' '}
                        {plateBreakdown.targetWeight} {plateBreakdown.unit}
                      </span>
                      <span className="tabular-nums font-bold">
                        {plateBreakdown.isBarOnly
                          ? 'BAR ONLY'
                          : `${plateBreakdown.perSideWeight} ${plateBreakdown.unit} / SIDE`}
                      </span>
                    </div>
                    {plateBreakdown.platesPerSide.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                          PER SIDE:
                        </span>
                        {plateBreakdown.platesPerSide.map((p) => (
                          <span
                            key={p.plate}
                            className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums"
                          >
                            {p.count}× {p.plate} {plateBreakdown.unit}
                          </span>
                        ))}
                        {plateBreakdown.remainderPerSide > 0 && (
                          <span className="font-mono text-label-sm text-light-warn dark:text-dark-warn tabular-nums">
                            (+{plateBreakdown.remainderPerSide} {plateBreakdown.unit} micro)
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                        {plateBreakdown.belowBarWeight
                          ? `Target is below standard ${plateBreakdown.barWeight} ${plateBreakdown.unit} barbell — use dumbbells or lighter bar.`
                          : `Load empty ${plateBreakdown.barWeight} ${plateBreakdown.unit} barbell (0 plates per side).`}
                      </p>
                    )}
                  </div>
                )}

                {/* 1-Tap Equipment Swap Popover / Drawer */}
                {swapOpen && (
                  <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary">
                        1-TAP BUSY-GYM SWAP
                      </span>
                      <button
                        type="button"
                        onClick={() => setSwapOpenExId(null)}
                        aria-label="Close swap options"
                        className="text-light-muted hover:text-light-on-surface"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
                      {swapOptions.map((opt) => (
                        <button
                          key={opt.name}
                          type="button"
                          onClick={async () => {
                            await swapWorkoutExercise(ex.id, opt.name);
                            setSwapOpenExId(null);
                          }}
                          className="w-full py-2 px-1 text-left flex items-center justify-between gap-2 hover:bg-light-subtle/50 dark:hover:bg-dark-subtle/50 rounded-sm"
                        >
                          <div className="min-w-0">
                            <span className="font-label text-label-lg block truncate">
                              {opt.name}
                            </span>
                            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted block">
                              [{opt.equipment.toUpperCase()}] • {opt.rationale}
                            </span>
                          </div>
                          <span className="editorial-border shrink-0 px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase">
                            USE
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Set-by-Set Table (Zero horizontal overflow on 390px) */}
                <div className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
                  <div className="grid grid-cols-12 gap-1 font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted px-0.5 pb-2">
                    <span className="col-span-1">SET</span>
                    <span className="col-span-5 text-center">{prefs.weight_unit.toUpperCase()}</span>
                    <span className="col-span-2 text-center">{ex.rep_unit === 'sec' ? 'SEC' : 'REPS'}</span>
                    <span className="col-span-2 text-center">RPE</span>
                    <span className="col-span-2 text-right">DONE</span>
                  </div>

                  <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
                    {sets.map((setItem, sIdx) => {
                      const dispWeight = kgToDisplayWeight(setItem.weightKg, prefs.weight_unit);
                      const dispStep = kgToDisplayWeight(incrementKg, prefs.weight_unit);
                      return (
                        <div
                          key={sIdx}
                          className={`grid grid-cols-12 gap-1 items-center py-2.5 px-0.5 rounded-sm transition-colors ${
                            setItem.done
                              ? 'bg-light-subtle/45 dark:bg-dark-subtle/45'
                              : ''
                          }`}
                        >
                          <span className="col-span-1 font-mono text-label-sm tabular-nums">
                            {String(sIdx + 1).padStart(2, '0')}
                          </span>

                          <div className="col-span-5 flex items-center gap-0.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                const nextDisp = Math.max(0, dispWeight - dispStep);
                                updateSet(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min, sIdx, {
                                  weightKg: displayWeightToKg(nextDisp, prefs.weight_unit),
                                });
                              }}
                              aria-label="Decrease set weight"
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-6 h-7 shrink-0 rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 font-mono text-label-sm"
                            >
                              -
                            </button>
                            <span className="font-mono text-label-sm sm:text-mono-md tabular-nums flex-1 text-center min-w-0 truncate">
                              {dispWeight.toFixed(1)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const nextDisp = dispWeight + dispStep;
                                updateSet(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min, sIdx, {
                                  weightKg: displayWeightToKg(nextDisp, prefs.weight_unit),
                                });
                              }}
                              aria-label="Increase set weight"
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-6 h-7 shrink-0 rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 font-mono text-label-sm"
                            >
                              +
                            </button>
                          </div>

                          <div className="col-span-2 flex items-center justify-center">
                            <input
                              type="number"
                              value={setItem.reps}
                              onChange={(e) =>
                                updateSet(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min, sIdx, {
                                  reps: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={`Set ${sIdx + 1} reps`}
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-11 h-7 text-center rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm sm:text-mono-md tabular-nums p-0"
                            />
                          </div>

                          <div className="col-span-2 flex items-center justify-center">
                            <select
                              value={setItem.rpe}
                              onChange={(e) =>
                                updateSet(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min, sIdx, {
                                  rpe: e.target.value,
                                })
                              }
                              aria-label={`Set ${sIdx + 1} RPE`}
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-11 h-7 text-center rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm tabular-nums px-0.5"
                            >
                              {RPE_OPTIONS.map((rpeVal) => (
                                <option key={rpeVal} value={rpeVal}>
                                  {rpeVal}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="col-span-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                const nextDone = !setItem.done;
                                updateSet(ex.id, ex.target_sets, ex.current_working_weight_kg, ex.rep_min, sIdx, {
                                  done: nextDone,
                                });
                                if (nextDone) {
                                  playHabitCheckSound(prefs.sound_enabled, prefs.haptics_enabled);
                                  startRest(suggestRestSeconds(ex.name));
                                  void logWorkoutSet({
                                    exerciseId: ex.id,
                                    setNumber: sIdx + 1,
                                    weightKg: setItem.weightKg,
                                    repsCompleted: setItem.reps,
                                    rpe: Number(setItem.rpe) || 8,
                                  });
                                }
                              }}
                              aria-label={`Mark Set ${sIdx + 1} done`}
                              className={`editorial-border w-8 h-7 rounded-sm flex items-center justify-center ${
                                setItem.done
                                  ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                                  : 'bg-light-surface dark:bg-dark-surface text-light-muted'
                              }`}
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Double Progression Overload Banner */}
                {progression.overloadReady &&
                  (ex.rep_unit === 'reps' || ex.rep_unit === 'reps/leg' || ex.rep_unit === 'm') && (
                  <motion.div
                    initial={prefersReduced ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`editorial-border rounded-sm p-3 flex items-center justify-between gap-2 ${
                      acceptedTarget
                        ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                        : 'bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn'
                    }`}
                  >
                    <div className="flex flex-col">
                      <span className="font-mono text-label-sm uppercase font-bold inline-flex items-center gap-1">
                        <Flame className="w-3.5 h-3.5" />
                        {acceptedTarget
                          ? 'PR TARGET LOCKED'
                          : `REP CEILING HIT (${ex.target_sets}×${ex.rep_max})`}
                      </span>
                      <span className="font-body text-body-md">
                        {acceptedTarget
                          ? `Next session working weight set to ${formatWeight(acceptedTarget, prefs.weight_unit)}`
                          : `Bump +${formatWeight(incrementKg, prefs.weight_unit)} next session (${formatWeight(progression.suggestedWeightKg, prefs.weight_unit)})`}
                      </span>
                    </div>
                    {!acceptedTarget ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateExerciseConfig(ex.id, {
                            current_working_weight_kg: progression.suggestedWeightKg,
                          });
                          setAcceptedPrEx((prev) => ({
                            ...prev,
                            [ex.id]: progression.suggestedWeightKg,
                          }));
                        }}
                        className="tactile-keycap shrink-0 px-3 py-1.5 rounded-sm bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface font-mono text-label-sm uppercase"
                      >
                        Accept New Target
                      </button>
                    ) : (
                      <span className="editorial-border px-2 py-1 rounded-sm bg-light-surface text-light-on-surface font-mono text-label-sm uppercase inline-flex items-center gap-1">
                        <Award className="w-3.5 h-3.5" /> PR
                      </span>
                    )}
                  </motion.div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Checkable Cooldown / Mobility Finisher */}
      {sessionPrep.cooldown.length > 0 && (
        <section
          aria-label="Cooldown and Mobility Finisher"
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-3.5 sm:p-4 flex flex-col gap-2"
        >
          <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success">
            POST-SESSION COOLDOWN &amp; RECOVERY MOBILITY
          </span>
          <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
            {sessionPrep.cooldown.map((item) => {
              const checked = Boolean(checkedPrepIds[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playHabitCheckSound(prefs.sound_enabled, prefs.haptics_enabled);
                    setCheckedPrepIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                  }}
                  className="w-full py-2 px-1 flex items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <span className={`font-label text-label-lg block ${checked ? 'line-through text-light-muted dark:text-dark-muted' : ''}`}>
                      {item.name}
                    </span>
                    <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                      {item.prescription} • {item.focus}
                    </span>
                  </div>
                  <span
                    className={`editorial-border w-7 h-7 rounded-sm flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                        : 'bg-light-surface dark:bg-dark-surface text-light-muted'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Finish Session CTA */}
      <button
        type="button"
        onClick={handleFinishSession}
        className={`tactile-keycap w-full py-3 rounded font-headline text-headline-md-mobile uppercase tracking-wider ${
          sessionLoggedMsg
            ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
            : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
        }`}
      >
        {sessionLoggedMsg ?? 'FINISH SESSION (+25 XP)'}
      </button>
    </AppShell>
  );
}
