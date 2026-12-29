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
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ExpandableSection } from '@/components/motion/ExpandableSection';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { SWISS_SPRING_LAYOUT } from '@/lib/motion-tokens';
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
import {
  MAJOR_MUSCLES,
  buildDefaultProgressionRule,
  computeWeeklyMuscleMetrics,
  inferDefaultRir,
} from '@/lib/workout-plan-validator';
import { evaluateDoubleProgression } from '@/lib/scoring';
import {
  dispatchRestTimerNotification,
  playHabitCheckSound,
  playTimerCompleteBeep,
  requestTimerWakeLock,
  unlockAudioContext,
} from '@/lib/sound-haptics';
import {
  loadWorkoutWeeklyLogStore,
  loadWorkoutWeeklyLogStoreSync,
  saveWorkoutDateSession,
} from '@/lib/offline-queue';
import {
  getActiveCycleDateForWeekday,
  getLocalIsoDate,
  getWeekdayForIsoDate,
  resolveSetsForExerciseOnDate,
  type PersistedSetEntry,
  type ResolvedSetRow,
  type WorkoutDateSessionLog,
} from '@/lib/workout-logs';
import {
  displayWeightToKg,
  formatWeight,
  kgToDisplayWeight,
  resolveOverloadIncrementKg,
  roundTo,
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
    unlogWorkoutSet,
    todayWorkoutSession,
    swapWorkoutExercise,
    applyDeloadWeek,
    finishWorkoutSession,
  } = useAppData();
  const prefersReduced = useReducedMotion();
  const prefs = snapshot.preferences;

  const [todayLocalIso, setTodayLocalIso] = useState<string>(() => snapshot.todayDate);
  const initialDow = getWeekdayForIsoDate(snapshot.todayDate);
  const [selectedDow, setSelectedDow] = useState<number>(initialDow);
  const [sessionsByDate, setSessionsByDate] = useState<Record<string, WorkoutDateSessionLog>>({});
  const [workoutHydrated, setWorkoutHydrated] = useState(false);
  const [finishingSession, setFinishingSession] = useState(false);
  const [sessionLoggedMsg, setSessionLoggedMsg] = useState<string | null>(null);
  const [inputWarning, setInputWarning] = useState<string | null>(null);
  const [editingWeightCell, setEditingWeightCell] = useState<{ key: string; raw: string } | null>(null);
  const [editingIncExId, setEditingIncExId] = useState<string | null>(null);
  const [customIncInput, setCustomIncInput] = useState('');
  const [plateCalcOpenByEx, setPlateCalcOpenByEx] = useState<Record<string, boolean>>({});
  const [swapOpenExId, setSwapOpenExId] = useState<string | null>(null);
  const [deloadApplying, setDeloadApplying] = useState(false);
  const [deloadAppliedMsg, setDeloadAppliedMsg] = useState<string | null>(null);
  const [splitConfigOpen, setSplitConfigOpen] = useState(false);
  const [equipmentDraft, setEquipmentDraft] = useState<string[]>(
    prefs.available_equipment ?? ['barbell', 'dumbbells', 'bench', 'cable', 'pullup_bar', 'kettlebell', 'plyo_box', 'jump_rope']
  );
  const [referenceSplitDraft, setReferenceSplitDraft] = useState(prefs.reference_workout_split ?? '');

  const selectedDowRef = useRef(selectedDow);
  selectedDowRef.current = selectedDow;
  const todayLocalIsoRef = useRef(todayLocalIso);
  todayLocalIsoRef.current = todayLocalIso;
  const sessionsByDateRef = useRef(sessionsByDate);
  sessionsByDateRef.current = sessionsByDate;
  const activeCycleDate = useMemo(
    () => getActiveCycleDateForWeekday(selectedDow, todayLocalIso),
    [selectedDow, todayLocalIso]
  );
  const activeDateSession = sessionsByDate[activeCycleDate] ?? null;
  const checkedPrepIds = activeDateSession?.checkedPrepIds ?? {};
  const acceptedPrEx = activeDateSession?.acceptedPrEx ?? {};
  const finishedSession = activeDateSession?.finishedSession ?? null;

  const lastSetToggleAtRef = useRef<Record<string, number>>({});
  const setSyncTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingSetSyncPayloadsRef = useRef<
    Record<string, { exerciseId: string; setNumber: number; weightKg: number; repsCompleted: number; rpe: number; sessionDate: string }>
  >({});
  const finishingRef = useRef(false);
  const warningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevDraftUserIdRef = useRef<string>(snapshot.userId);
  const userPickedDowRef = useRef(false);
  const lastMonotonicMsRef = useRef(0);
  const nextMonotonicMs = () => {
    const next = Math.max(Date.now(), lastMonotonicMsRef.current + 1);
    lastMonotonicMsRef.current = next;
    return next;
  };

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

  function showInputWarning(msg: string) {
    setInputWarning(msg);
    if (warningTimerRef.current) clearTimeout(warningTimerRef.current);
    warningTimerRef.current = setTimeout(() => setInputWarning(null), 3500);
  }

  function updateDateSession(
    dateKey: string,
    updater: (prevSession: WorkoutDateSessionLog) => WorkoutDateSessionLog,
    dowOverride?: number
  ) {
    const prevMap = sessionsByDateRef.current;
    const stamp = nextMonotonicMs();
    const baseSession: WorkoutDateSessionLog = prevMap[dateKey] ?? {
      date: dateKey,
      exerciseSets: {},
      checkedPrepIds: {},
      acceptedPrEx: {},
      finishedSession: null,
      updatedAt: stamp,
    };
    const nextSession: WorkoutDateSessionLog = {
      ...updater(baseSession),
      date: dateKey,
      updatedAt: stamp,
    };
    const nextMap = { ...prevMap, [dateKey]: nextSession };
    sessionsByDateRef.current = nextMap;
    setSessionsByDate(nextMap);
    void saveWorkoutDateSession(
      snapshot.userId,
      nextSession,
      dowOverride ?? selectedDowRef.current,
      todayLocalIsoRef.current
    );
  }

  function flushPendingSetSync(onlyKey?: string, keepalive = false) {
    const keys = onlyKey
      ? pendingSetSyncPayloadsRef.current[onlyKey]
        ? [onlyKey]
        : []
      : Object.keys(pendingSetSyncPayloadsRef.current);
    for (const key of keys) {
      if (setSyncTimersRef.current[key]) {
        clearTimeout(setSyncTimersRef.current[key]);
        delete setSyncTimersRef.current[key];
      }
      const payload = pendingSetSyncPayloadsRef.current[key];
      delete pendingSetSyncPayloadsRef.current[key];
      if (payload) {
        void logWorkoutSet({ ...payload, keepalive });
      }
    }
  }

  // Flush pending debounced weight/reps/RPE edits before pagehide/unload so rapid reload never drops them
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUnloadOrHide = () => {
      flushPendingSetSync(undefined, true);
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSetSync(undefined, true);
      }
    };
    window.addEventListener('pagehide', onUnloadOrHide);
    window.addEventListener('beforeunload', onUnloadOrHide);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('pagehide', onUnloadOrHide);
      window.removeEventListener('beforeunload', onUnloadOrHide);
      document.removeEventListener('visibilitychange', onVisChange);
      flushPendingSetSync(undefined, true);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Hydrate multi-day local workout logs + resolve browser local calendar date
  useEffect(() => {
    let active = true;
    const localToday = getLocalIsoDate();
    todayLocalIsoRef.current = localToday;
    setTodayLocalIso(localToday);
    const localTodayDow = getWeekdayForIsoDate(localToday);

    const userChanged = prevDraftUserIdRef.current !== snapshot.userId;
    prevDraftUserIdRef.current = snapshot.userId;
    if (userChanged) {
      for (const key of Object.keys(setSyncTimersRef.current)) {
        clearTimeout(setSyncTimersRef.current[key]);
        delete setSyncTimersRef.current[key];
      }
      pendingSetSyncPayloadsRef.current = {};
      sessionsByDateRef.current = {};
      setSessionsByDate({});
    }

    const syncStore = loadWorkoutWeeklyLogStoreSync(snapshot.userId);
    if (Object.keys(syncStore.sessionsByDate).length > 0) {
      const merged = { ...syncStore.sessionsByDate, ...sessionsByDateRef.current };
      sessionsByDateRef.current = merged;
      setSessionsByDate(merged);
    }
    if (!userPickedDowRef.current) {
      const nextDow =
        typeof syncStore.selectedDow === 'number' && syncStore.selectedDowDate === localToday
          ? syncStore.selectedDow
          : localTodayDow;
      selectedDowRef.current = nextDow;
      setSelectedDow(nextDow);
    }
    setWorkoutHydrated(true);

    void loadWorkoutWeeklyLogStore(snapshot.userId).then((idbStore) => {
      if (!active) return;
      const merged: Record<string, WorkoutDateSessionLog> = { ...idbStore.sessionsByDate };
      for (const [dKey, sVal] of Object.entries(sessionsByDateRef.current)) {
        const prevVal = merged[dKey];
        if (!prevVal || (sVal.updatedAt ?? 0) >= (prevVal.updatedAt ?? 0)) {
          merged[dKey] = sVal;
        }
      }
      sessionsByDateRef.current = merged;
      setSessionsByDate(merged);
    });

    return () => {
      active = false;
    };
  }, [snapshot.userId]);

  function getExerciseSets(ex: (typeof dayExercises)[number]): ResolvedSetRow[] {
    return resolveSetsForExerciseOnDate({
      exercise: ex,
      cycleDate: activeCycleDate,
      sessionsByDate,
      recentWorkoutSets: snapshot.recentWorkoutSets ?? [],
    });
  }

  function updateSet(
    ex: (typeof dayExercises)[number],
    setIdx: number,
    patch: Partial<LocalSetState>,
    syncIfDone = false
  ) {
    const cycleDate = getActiveCycleDateForWeekday(selectedDowRef.current, todayLocalIsoRef.current);
    const currentResolved = resolveSetsForExerciseOnDate({
      exercise: ex,
      cycleDate,
      sessionsByDate: sessionsByDateRef.current,
      recentWorkoutSets: snapshot.recentWorkoutSets ?? [],
    });

    const nowMs = nextMonotonicMs();
    const nextPersisted: PersistedSetEntry[] = currentResolved.map((s, idx) => ({
      setNumber: idx + 1,
      weightKg: idx === setIdx && patch.weightKg !== undefined ? patch.weightKg : s.weightKg,
      reps: idx === setIdx && patch.reps !== undefined ? patch.reps : s.reps,
      rpe: idx === setIdx && patch.rpe !== undefined ? patch.rpe : s.rpe,
      done: idx === setIdx && patch.done !== undefined ? patch.done : s.done,
      updatedAt: idx === setIdx ? nowMs : nowMs - 1,
    }));

    updateDateSession(cycleDate, (prevSess) => ({
      ...prevSess,
      exerciseSets: {
        ...prevSess.exerciseSets,
        [ex.id]: {
          name: ex.name,
          targetSets: ex.target_sets,
          sets: nextPersisted,
        },
      },
    }));

    const updatedRow = nextPersisted[setIdx];
    const syncKey = `${cycleDate}:${ex.id}:${setIdx}`;
    if (syncIfDone && updatedRow?.done) {
      pendingSetSyncPayloadsRef.current[syncKey] = {
        exerciseId: ex.id,
        setNumber: setIdx + 1,
        weightKg: updatedRow.weightKg,
        repsCompleted: updatedRow.reps,
        rpe: Number(updatedRow.rpe) || 8,
        sessionDate: cycleDate,
      };
      if (setSyncTimersRef.current[syncKey]) {
        clearTimeout(setSyncTimersRef.current[syncKey]);
      }
      setSyncTimersRef.current[syncKey] = setTimeout(() => {
        flushPendingSetSync(syncKey, false);
      }, 250);
    } else if (updatedRow && !updatedRow.done) {
      if (setSyncTimersRef.current[syncKey]) {
        clearTimeout(setSyncTimersRef.current[syncKey]);
        delete setSyncTimersRef.current[syncKey];
      }
      delete pendingSetSyncPayloadsRef.current[syncKey];
    }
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
      setDeloadAppliedMsg(`-${fatigueAssessment.suggestedDeloadPct || 10}% DELOAD APPLIED ACROSS LIFTS`);
    } finally {
      setDeloadApplying(false);
    }
  }

  const mm = String(Math.floor(restSeconds / 60)).padStart(2, '0');
  const ss = String(restSeconds % 60).padStart(2, '0');

  const isSessionFinishedToday = Boolean(
    finishedSession ||
      (todayWorkoutSession?.notes && todayWorkoutSession.session_date === activeCycleDate)
  );

  async function handleFinishSession() {
    if (!activeDay || finishingRef.current) return;
    finishingRef.current = true;
    setFinishingSession(true);
    try {
      const overloadCount = Object.keys(acceptedPrEx).length;
      const cycleDate = getActiveCycleDateForWeekday(selectedDowRef.current, todayLocalIsoRef.current);
      await finishWorkoutSession(activeDay.session_name, overloadCount, cycleDate);
      const nextFinished = {
        sessionName: activeDay.session_name,
        overloadCount,
        finishedAt: new Date().toISOString(),
      };
      updateDateSession(cycleDate, (prevSess) => ({
        ...prevSess,
        finishedSession: nextFinished,
      }));
      setSessionLoggedMsg('SESSION LOGGED • +25 XP AWARDED');
      setTimeout(() => setSessionLoggedMsg(null), 4000);
    } finally {
      finishingRef.current = false;
      setFinishingSession(false);
    }
  }

  return (
    <AppShell title="WORKOUT LAB" subtitle="DOUBLE PROGRESSION ENGINE">
      {/* Weekly Split Selector Strip */}
      <SlidingTabList
        id="workout-split-tabs"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
        aria-label="Weekly Split"
        data-workout-hydrated={workoutHydrated ? 'true' : 'false'}
      >
        {orderedDays.map((day) => {
          const active = day.day_of_week === selectedDow;
          const shortName = day.session_name.split('(')[0].trim();
          return (
            <SlidingTabButton
              key={day.id}
              active={active}
              layoutId="workout-split-tab"
              onClick={() => {
                userPickedDowRef.current = true;
                selectedDowRef.current = day.day_of_week;
                setSelectedDow(day.day_of_week);
                const cycle = getActiveCycleDateForWeekday(day.day_of_week, todayLocalIsoRef.current);
                const store = loadWorkoutWeeklyLogStoreSync(snapshot.userId);
                const existing = store.sessionsByDate[cycle] ?? {
                  date: cycle,
                  exerciseSets: {},
                  checkedPrepIds: {},
                  acceptedPrEx: {},
                  finishedSession: null,
                  updatedAt: nextMonotonicMs(),
                };
                void saveWorkoutDateSession(snapshot.userId, existing, day.day_of_week, todayLocalIsoRef.current);
              }}
              className={`editorial-border shrink-0 min-h-[44px] md:min-h-0 px-3 py-2 md:py-1.5 rounded-sm font-mono text-label-sm uppercase ${
                active
                  ? 'text-light-on-primary dark:text-dark-on-primary'
                  : 'bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface'
              }`}
            >
              {DAY_LABELS[day.day_of_week]} {shortName}
            </SlidingTabButton>
          );
        })}
      </SlidingTabList>

      {inputWarning && (
        <div
          role="status"
          aria-label="Workout input warning"
          className="editorial-border rounded-sm bg-light-warn/20 dark:bg-dark-warn/20 px-3 py-2 font-mono text-label-sm text-light-on-surface dark:text-dark-on-surface"
        >
          {inputWarning}
        </div>
      )}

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
            <MotionButton
              type="button"
              magnetic
              disabled={deloadApplying}
              onClick={() => void handleApplyDeload()}
              className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase disabled:opacity-50 inline-flex items-center justify-center"
            >
              {deloadApplying ? 'APPLYING...' : `Apply -${fatigueAssessment.suggestedDeloadPct}% Deload`}
            </MotionButton>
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
            <MotionButton
              key={sec}
              type="button"
              onClick={() => resetRest(sec)}
              className={`border min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-1 rounded-sm font-mono text-label-sm tabular-nums ${
                selectedPresetSec === sec && !restAlertActive
                  ? 'border-light-primary dark:border-dark-primary bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border-light-border-ink/30 dark:border-dark-border-ink/40 bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface'
              }`}
            >
              {sec}s
            </MotionButton>
          ))}
          <MotionButton
            type="button"
            onClick={pauseOrResumeRest}
            className="tactile-keycap min-h-[44px] md:min-h-0 px-3 md:px-2.5 py-2 md:py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface font-mono text-label-sm uppercase inline-flex items-center gap-1"
          >
            <MorphIcon
              active={restRunning}
              inactiveIcon={<Play className="w-3.5 h-3.5" />}
              activeIcon={<Pause className="w-3.5 h-3.5" />}
              className="w-3.5 h-3.5"
            />
            <span>{restRunning ? 'PAUSE' : 'START'}</span>
          </MotionButton>
          <MotionButton
            type="button"
            onClick={() => resetRest()}
            tooltip="Reset timer"
            aria-label="Reset rest timer"
            className="border border-light-border-ink/30 dark:border-dark-border-ink/40 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-2 md:p-1.5 rounded-sm bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface flex items-center justify-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </MotionButton>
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
          <MotionButton
            type="button"
            aria-expanded={splitConfigOpen}
            onClick={() => setSplitConfigOpen((v) => !v)}
            className="editorial-border min-h-[44px] md:min-h-0 px-3 md:px-2.5 py-2 md:py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1 shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {splitConfigOpen ? 'Hide' : 'Equipment & Split'}
          </MotionButton>
        </div>

        <div
          aria-label="Weekly Sets Per Muscle"
          className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-light-border-ink/15 dark:border-dark-border-ink/25"
        >
          {(() => {
            const metrics = computeWeeklyMuscleMetrics(
              snapshot.workoutDays,
              snapshot.workoutExercises
            );
            return MAJOR_MUSCLES.map((m) => (
              <span
                key={m}
                className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-[11px] uppercase tabular-nums"
              >
                {m === 'shoulders' ? 'delts' : m}: {metrics.weeklySets[m]}s/wk
              </span>
            ));
          })()}
        </div>

        <ExpandableSection open={splitConfigOpen}>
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
                    className={`border min-h-[44px] md:min-h-0 px-2.5 py-1 rounded-sm font-mono text-label-sm uppercase ${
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
              <MotionButton
                type="button"
                magnetic
                onClick={() =>
                  void updatePreferences({
                    available_equipment: equipmentDraft,
                    reference_workout_split: referenceSplitDraft.trim(),
                  })
                }
                className="tactile-keycap min-h-[44px] md:min-h-0 px-3.5 py-2 md:py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center"
              >
                Save &amp; Regenerate Split
              </MotionButton>
            </div>
          </div>
        </ExpandableSection>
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
                    updateDateSession(activeCycleDate, (prevSess) => ({
                      ...prevSess,
                      checkedPrepIds: {
                        ...prevSess.checkedPrepIds,
                        [item.id]: !prevSess.checkedPrepIds[item.id],
                      },
                    }));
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

      {/* Rest Day Card OR Empty State OR Exercises */}
      {!activeDay ? (
        <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-5 flex flex-col gap-2">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
            NO WORKOUT PLAN FOUND
          </span>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            Configure your equipment &amp; reference split above to generate a training program.
          </p>
        </section>
      ) : activeDay.session_type === 'active_rest' || activeDay.session_type === 'full_rest' ? (
        <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-5 flex flex-col gap-3">
          <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success">
            RECOVERY PROTOCOL
          </span>
          <h2 className="font-headline text-headline-md uppercase">{activeDay.session_name}</h2>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            {activeDay.notes}
          </p>
        </section>
      ) : dayExercises.length === 0 ? (
        <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-5 flex flex-col gap-2">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
            NO EXERCISES SCHEDULED
          </span>
          <h2 className="font-headline text-headline-md uppercase">{activeDay.session_name}</h2>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            No active exercises match this day. Adjust Equipment &amp; Split above or ask AI Coach to populate exercises.
          </p>
        </section>
      ) : (
        <div className="flex flex-col gap-4">
          {dayExercises.map((ex, idx) => {
            const incrementKg = resolveOverloadIncrementKg(
              ex.custom_increment_kg,
              prefs.default_weight_increment_kg
            );
            const sets = getExerciseSets(ex);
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
            const firstHintSet = sets.find((s) => !s.done && s.hintWeightKg !== null && s.hintWeightKg > 0);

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
                        • REST {ex.rest_seconds || autoRest}s • {ex.target_rir ?? inferDefaultRir(ex.quality)}
                      </span>
                    </div>
                    <h2 className="font-headline text-headline-md-mobile uppercase break-words">
                      {idx + 1}. {ex.name}
                    </h2>
                    <p className="font-mono text-[11px] text-light-muted dark:text-dark-muted mt-0.5">
                      {ex.progression_rule ??
                        buildDefaultProgressionRule(ex, prefs.default_weight_increment_kg, prefs.weight_unit)}
                    </p>
                    {firstHintSet && firstHintSet.hintWeightKg !== null && (
                      <p className="font-mono text-[11px] text-light-primary dark:text-dark-primary mt-0.5">
                        LAST ({firstHintSet.hintDate}): {formatWeight(firstHintSet.hintWeightKg, prefs.weight_unit)} × {firstHintSet.hintReps ?? ex.rep_min} • NEW WEEK UNCHECKED
                      </p>
                    )}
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
                          className="editorial-border min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums"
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
                    aria-expanded={plateCalcOpen}
                    onClick={() =>
                      setPlateCalcOpenByEx((prev) => ({ ...prev, [ex.id]: !prev[ex.id] }))
                    }
                    className={`border min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-1 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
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
                    aria-expanded={swapOpen}
                    onClick={() => setSwapOpenExId(swapOpen ? null : ex.id)}
                    className={`border min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-1 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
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
                <ExpandableSection open={plateCalcOpen}>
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
                </ExpandableSection>

                {/* 1-Tap Equipment Swap Popover / Drawer */}
                <ExpandableSection open={swapOpen}>
                  <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary">
                        1-TAP BUSY-GYM SWAP
                      </span>
                      <MotionButton
                        type="button"
                        onClick={() => setSwapOpenExId(null)}
                        tooltip="Close swap options"
                        aria-label="Close swap options"
                        className="text-light-muted hover:text-light-on-surface min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 flex items-center justify-center rounded-sm"
                      >
                        <X className="w-4 h-4" />
                      </MotionButton>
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
                          className="w-full min-h-[44px] md:min-h-0 py-2 px-1 text-left flex items-center justify-between gap-2 hover:bg-light-subtle/50 dark:hover:bg-dark-subtle/50 rounded-sm"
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
                </ExpandableSection>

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
                      const maxDispWeight = prefs.weight_unit === 'lb' ? 1102.3 : 500;
                      const weightCellKey = `${activeCycleDate}:${ex.id}:${sIdx}`;
                      const isEditingWeight = editingWeightCell?.key === weightCellKey;
                      const hintDisp =
                        setItem.hintWeightKg && setItem.hintWeightKg > 0
                          ? roundTo(kgToDisplayWeight(setItem.hintWeightKg, prefs.weight_unit), 2)
                          : null;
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
                                const nextDisp = Math.max(0, roundTo(dispWeight - dispStep, 2));
                                setEditingWeightCell(null);
                                updateSet(
                                  ex,
                                  sIdx,
                                  { weightKg: displayWeightToKg(nextDisp, prefs.weight_unit) },
                                  true
                                );
                              }}
                              aria-label="Decrease set weight"
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-8 md:w-6 h-11 md:h-7 shrink-0 rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 font-mono text-label-sm"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.5"
                              min={0}
                              max={maxDispWeight}
                              placeholder={hintDisp !== null ? `Last ${hintDisp}` : undefined}
                              value={isEditingWeight ? editingWeightCell.raw : String(roundTo(dispWeight, 2))}
                              onFocus={() =>
                                setEditingWeightCell({
                                  key: weightCellKey,
                                  raw: String(roundTo(dispWeight, 2)),
                                })
                              }
                              onChange={(e) => {
                                const rawStr = e.target.value;
                                if (rawStr === '') {
                                  setEditingWeightCell({ key: weightCellKey, raw: '' });
                                  updateSet(ex, sIdx, { weightKg: 0 }, true);
                                  return;
                                }
                                const parsed = Number(rawStr);
                                if (!Number.isFinite(parsed)) return;
                                let clamped = parsed;
                                if (parsed < 0) {
                                  clamped = 0;
                                  showInputWarning(`Weight cannot be negative — clamped to 0 ${prefs.weight_unit}.`);
                                } else if (parsed > maxDispWeight) {
                                  clamped = maxDispWeight;
                                  showInputWarning(`Max weight is ${maxDispWeight} ${prefs.weight_unit} — clamped.`);
                                }
                                setEditingWeightCell({
                                  key: weightCellKey,
                                  raw: clamped !== parsed ? String(clamped) : rawStr,
                                });
                                updateSet(
                                  ex,
                                  sIdx,
                                  { weightKg: roundTo(displayWeightToKg(clamped, prefs.weight_unit), 2) },
                                  true
                                );
                              }}
                              onBlur={() => {
                                setEditingWeightCell(null);
                                flushPendingSetSync(weightCellKey, false);
                              }}
                              aria-label={`Set ${sIdx + 1} weight`}
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-full min-w-[32px] h-11 md:h-7 text-center rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm sm:text-mono-md tabular-nums px-0.5 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const nextDisp = Math.min(maxDispWeight, roundTo(dispWeight + dispStep, 2));
                                setEditingWeightCell(null);
                                updateSet(
                                  ex,
                                  sIdx,
                                  { weightKg: displayWeightToKg(nextDisp, prefs.weight_unit) },
                                  true
                                );
                              }}
                              aria-label="Increase set weight"
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-8 md:w-6 h-11 md:h-7 shrink-0 rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 font-mono text-label-sm"
                            >
                              +
                            </button>
                          </div>

                          <div className="col-span-2 flex items-center justify-center">
                            <input
                              type="number"
                              min={0}
                              max={500}
                              value={setItem.reps}
                              onChange={(e) => {
                                const raw = Number(e.target.value);
                                if (!Number.isFinite(raw)) {
                                  updateSet(ex, sIdx, { reps: 0 }, true);
                                  return;
                                }
                                let clamped = Math.round(raw);
                                if (raw < 0) {
                                  clamped = 0;
                                  showInputWarning('Reps cannot be negative — clamped to 0.');
                                } else if (raw > 500) {
                                  clamped = 500;
                                  showInputWarning('Max reps per set is 500 — clamped.');
                                }
                                updateSet(ex, sIdx, { reps: clamped }, true);
                              }}
                              onBlur={() => flushPendingSetSync(weightCellKey, false)}
                              aria-label={`Set ${sIdx + 1} reps`}
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-10 sm:w-11 h-11 md:h-7 text-center rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm sm:text-mono-md tabular-nums p-0"
                            />
                          </div>

                          <div className="col-span-2 flex items-center justify-center">
                            <select
                              value={setItem.rpe}
                              onChange={(e) =>
                                updateSet(ex, sIdx, { rpe: e.target.value }, true)
                              }
                              onBlur={() => flushPendingSetSync(weightCellKey, false)}
                              aria-label={`Set ${sIdx + 1} RPE`}
                              className="border border-light-border-ink/30 dark:border-dark-border-ink/40 w-10 sm:w-11 h-11 md:h-7 text-center rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm tabular-nums px-0.5"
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
                                const toggleKey = `${activeCycleDate}:${ex.id}:${sIdx}`;
                                const now = Date.now();
                                if (now - (lastSetToggleAtRef.current[toggleKey] ?? 0) < 350) {
                                  return;
                                }
                                lastSetToggleAtRef.current[toggleKey] = now;
                                const nextDone = !setItem.done;
                                updateSet(ex, sIdx, { done: nextDone });
                                if (nextDone) {
                                  playHabitCheckSound(prefs.sound_enabled, prefs.haptics_enabled);
                                  startRest(ex.rest_seconds || suggestRestSeconds(ex.name));
                                  void logWorkoutSet({
                                    exerciseId: ex.id,
                                    setNumber: sIdx + 1,
                                    weightKg: setItem.weightKg,
                                    repsCompleted: setItem.reps,
                                    rpe: Number(setItem.rpe) || 8,
                                    sessionDate: activeCycleDate,
                                    keepalive: true,
                                  });
                                } else {
                                  void unlogWorkoutSet({
                                    exerciseId: ex.id,
                                    setNumber: sIdx + 1,
                                    sessionDate: activeCycleDate,
                                    keepalive: true,
                                  });
                                }
                              }}
                              aria-label={`Mark Set ${sIdx + 1} done`}
                              aria-pressed={setItem.done}
                              className={`editorial-border w-11 md:w-8 h-11 md:h-7 rounded-sm flex items-center justify-center ${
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
                      <MotionButton
                        type="button"
                        outerClassName="shrink-0"
                        onClick={async () => {
                          await updateExerciseConfig(ex.id, {
                            current_working_weight_kg: progression.suggestedWeightKg,
                          });
                          updateDateSession(activeCycleDate, (prevSess) => ({
                            ...prevSess,
                            acceptedPrEx: {
                              ...prevSess.acceptedPrEx,
                              [ex.id]: progression.suggestedWeightKg,
                            },
                          }));
                        }}
                        className="tactile-keycap shrink-0 px-3 py-1.5 rounded-sm bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface font-mono text-label-sm uppercase"
                      >
                        Accept New Target
                      </MotionButton>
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
                    updateDateSession(activeCycleDate, (prevSess) => ({
                      ...prevSess,
                      checkedPrepIds: {
                        ...prevSess.checkedPrepIds,
                        [item.id]: !prevSess.checkedPrepIds[item.id],
                      },
                    }));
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
      <MotionButton
        type="button"
        magnetic
        outerClassName="w-full"
        disabled={finishingSession || !activeDay}
        onClick={handleFinishSession}
        className={`tactile-keycap w-full min-h-[44px] py-3 rounded font-headline text-headline-md-mobile uppercase tracking-wider inline-flex items-center justify-center disabled:opacity-60 ${
          sessionLoggedMsg || isSessionFinishedToday
            ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
            : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
        }`}
      >
        {finishingSession
          ? 'SAVING SESSION...'
          : sessionLoggedMsg ??
            (isSessionFinishedToday
              ? 'SESSION LOGGED • +25 XP AWARDED'
              : 'FINISH SESSION (+25 XP)')}
      </MotionButton>
    </AppShell>
  );
}
