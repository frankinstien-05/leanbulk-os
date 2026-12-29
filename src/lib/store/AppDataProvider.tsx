'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeAthleteTier,
  computeDailyCheckinScore,
  evaluateMilestoneStatus,
  type AthleteTier,
} from '@/lib/scoring';
import {
  enqueueMutation,
  flushMutationQueue,
  getQueuedCount,
  loadLocalSnapshot,
  loadLocalSnapshotSync,
  saveLocalSnapshot,
} from '@/lib/offline-queue';
import {
  buildWorkoutProgressionSummary,
  getLocalIsoDate,
} from '@/lib/workout-logs';
import {
  DEFAULT_NOTIFICATION_CADENCE,
  createDefaultSnapshot,
  getTodayIsoDate,
  type AppSnapshot,
} from '@/lib/seed/default-snapshot';
import { syncExistingPushPermission } from '@/lib/push-client';
import {
  normalizeVoicePreset,
  playBase64Audio,
  speakWithPreset,
} from '@/lib/gemini/voice-presets';
import {
  playHabitCheckSound,
  playLevelUpFanfare,
  playSRankStampSound,
} from '@/lib/sound-haptics';
import {
  computeAdaptiveTdeeAndRollingFuel,
  evaluateFatigueAndDeload,
  getExerciseSwaps,
  suggestRestSeconds,
} from '@/lib/intelligence';
import {
  resolveOverloadIncrementKg,
  roundTo,
} from '@/lib/units';
import { resolveEffectiveThemeMode } from '@/lib/theme-tokens';
import { regenerateAthletePlan } from '@/lib/plan-regeneration';
import { buildSessionPrepAndCooldown, inferExerciseQuality, orderExercisesByQuality } from '@/lib/training-engine';
import {
  applyAndValidateWorkoutPlanUpdate,
  type NormalizedUpdateWorkoutPlanArgs,
} from '@/lib/workout-plan-validator';
import type {
  AiAuditLogEntry,
  AiChatMessage,
  AthleteBiometrics,
  BudgetItem,
  BudgetSettings,
  ExtraFoodItem,
  Habit,
  MealScheduleBlock,
  ProgressSnapshot,
  ProposedCoachAction,
  RecentWorkoutSet,
  UserPreferences,
  WorkoutDay,
  WorkoutExercise,
} from '@/lib/types';

interface CelebrationState {
  sRankTriggerCount: number;
  levelUpModalOpen: boolean;
  levelUpTier: AthleteTier;
  floatingXpByHabit: Record<string, Array<{ id: string; xp: number }>>;
}

interface ChatAttachedImageInput {
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  dataBase64: string;
  dataUrl: string;
  name: string;
  sizeKb: number;
}

interface AutoRegenNotice {
  id: string;
  summary: string;
  bullets: string[];
  auditId?: string;
  applied: boolean;
  clampWarnings: string[];
  budgetShortfall?: {
    shortfallAmount: number;
    minFeasibleMonthlyBudget: number;
    explanation: string;
  };
}

export interface CoachErrorState {
  targetUserMsgId: string;
  prompt: string;
  images?: ChatAttachedImageInput[];
  message: string;
  code?: 'offline' | 'timeout' | 'rate_limit' | 'empty' | 'validation' | 'server' | 'interrupted';
}

export interface DeletedUndoState {
  id: string;
  label: string;
  kind: 'habit' | 'food_log' | 'budget_item' | 'progress_snapshot';
}

export interface MutationNoticeState {
  id: string;
  message: string;
}

interface AppDataContextValue {
  snapshot: AppSnapshot;
  loading: boolean;
  syncError: { category: 'auth' | 'permission' | 'network' | 'bootstrap'; message: string } | null;
  mutationNotice: MutationNoticeState | null;
  dismissMutationNotice: () => void;
  lastDeletedUndo: DeletedUndoState | null;
  triggerDeleteUndo: () => Promise<void>;
  dismissDeleteUndo: () => void;
  retryBootstrap: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  tourOpen: boolean;
  completeTour: () => Promise<void>;
  replayTour: () => void;
  offlineQueueCount: number;
  isOnline: boolean;
  coachOpen: boolean;
  setCoachOpen: (open: boolean) => void;
  foodModalOpen: boolean;
  setFoodModalOpen: (open: boolean) => void;
  celebrations: CelebrationState;
  closeLevelUpModal: () => void;
  openLevelUpPreview: () => void;
  // Computed telemetry
  todayScore: ReturnType<typeof computeDailyCheckinScore>;
  totalCumulativeXp: number;
  athleteTier: ReturnType<typeof computeAthleteTier>;
  todayNutrition: {
    plannedKcal: number;
    plannedProteinG: number;
    extraKcal: number;
    extraProteinG: number;
    totalKcal: number;
    totalProteinG: number;
    calorieTarget: number;
    proteinTargetG: number;
  };
  budgetTotals: {
    foodExtrasTotal: number;
    gymFee: number;
    totalMonthly: number;
    hardMax: number;
    bufferLeft: number;
    utilizationPct: number;
  };
  // Actions
  toggleHabit: (habitId: string) => Promise<void>;
  addWater: (deltaMl: number) => Promise<void>;
  setEnergyRating: (rating: number) => Promise<void>;
  setDailyNote: (note: string) => Promise<void>;
  upsertHabit: (habit: Partial<Habit> & { title: string; xp_value: number }) => Promise<void>;
  removeHabit: (habitId: string) => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  updateExerciseConfig: (
    exerciseId: string,
    patch: Partial<Pick<WorkoutExercise, 'custom_increment_kg' | 'current_working_weight_kg' | 'rep_min' | 'rep_max' | 'target_sets'>>
  ) => Promise<void>;
  logWorkoutSet: (payload: {
    exerciseId: string;
    setNumber: number;
    weightKg: number;
    repsCompleted: number;
    rpe?: number | null;
    sessionDate?: string;
    keepalive?: boolean;
  }) => Promise<{ overloadReady?: boolean; suggestedWeightKg?: number; rpe?: number | null } | null>;
  unlogWorkoutSet: (payload: { exerciseId: string; setNumber: number; sessionDate?: string; keepalive?: boolean }) => Promise<void>;
  todayWorkoutSession: {
    session_date: string;
    notes: string | null;
    completed_at: string | null;
  } | null;
  swapWorkoutExercise: (exerciseId: string, newName: string) => Promise<void>;
  applyDeloadWeek: (pct?: number) => Promise<void>;
  finishWorkoutSession: (sessionName: string, overloadCount: number, sessionDate?: string) => Promise<void>;
  toggleMealBlock: (blockId: string) => Promise<void>;
  addMealBlock: (block: Omit<MealScheduleBlock, 'id' | 'user_id' | 'sort_order' | 'is_active'>) => Promise<void>;
  addExtraFoodLog: (payload: {
    input_mode: 'text' | 'image' | 'voice' | 'manual';
    raw_query?: string;
    storage_image_path?: string | null;
    items: ExtraFoodItem[];
    ai_confidence?: 'high' | 'medium' | 'low' | 'manual';
  }) => Promise<void>;
  deleteExtraFoodLog: (logId: string) => Promise<void>;
  clockBiometrics: (
    entry: Omit<AthleteBiometrics, 'id' | 'user_id' | 'recorded_at'>
  ) => Promise<void>;
  logWeeklyWeighIn: (
    weekNumber: number,
    weightKg: number,
    options?: { hitOverload?: boolean; budgetAdhered?: boolean; topPrNote?: string }
  ) => Promise<void>;
  uploadProgressSnapshot: (
    fileOrBlob: Blob | File,
    note?: string,
    weightKg?: number | null
  ) => Promise<ProgressSnapshot | null>;
  deleteProgressSnapshot: (id: string) => Promise<void>;
  lastAutoRegenNotice: AutoRegenNotice | null;
  dismissAutoRegenNotice: () => void;
  triggerPlanRegeneration: (
    triggerSource: 'biometrics' | 'goal' | 'budget' | 'food_ingredients' | 'equipment' | 'reference_split',
    overrides?: { availableEquipment?: string[]; referenceSplit?: string }
  ) => Promise<void>;
  updateBudgetSettings: (patch: Partial<BudgetSettings>) => Promise<void>;
  upsertBudgetItem: (item: Partial<BudgetItem> & { name: string; unit: string; qty_per_month: number; unit_price: number }) => Promise<void>;
  deleteBudgetItem: (itemId: string) => Promise<void>;
  toggleGearOwned: (gearId: string) => Promise<void>;
  toggleNotificationSchedule: (scheduleId: string, enabled: boolean) => Promise<void>;
  seedDefaultNotificationSchedules: () => Promise<void>;
  // AI Coach
  sendCoachPrompt: (
    message: string,
    onSentenceOrOptions?:
      | ((sentence: string) => void)
      | {
          onSentence?: (sentence: string) => void;
          images?: ChatAttachedImageInput[];
          retryUserMsgId?: string;
          onAccepted?: () => void;
        }
  ) => Promise<boolean>;
  sendCoachMessage: (
    message: string,
    onSentenceOrOptions?:
      | ((sentence: string) => void)
      | {
          onSentence?: (sentence: string) => void;
          images?: ChatAttachedImageInput[];
          retryUserMsgId?: string;
          onAccepted?: () => void;
        }
  ) => Promise<boolean>;
  retryCoachPrompt: (override?: { userMsgId?: string; prompt?: string }) => Promise<void>;
  dismissCoachError: (targetUserMsgId?: string) => void;
  coachErrorsByMsgId: Record<string, CoachErrorState>;
  confirmCoachAction: (messageId: string, action: ProposedCoachAction) => Promise<void>;
  dismissCoachAction: (messageId: string, proposalId: string) => void;
  undoCoachAudit: (auditId: string) => Promise<void>;
  coachBusy: boolean;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);
const SNAPSHOT_STORAGE_KEY = 'leanbulk_snapshot_v1';
const LAST_USER_STORAGE_KEY = 'lbos_last_user_id';

function getSnapshotStorageKey(userId?: string): string {
  return `${SNAPSHOT_STORAGE_KEY}_${userId || 'local-athlete-a'}`;
}

interface CoachReplyPayload {
  replyText: string;
  proposedActions?: ProposedCoachAction[];
  autoAppliedAudits?: AiAuditLogEntry[];
  executedLocalTools?: Array<{ tool_name: string; args: Record<string, unknown> }>;
}

function buildLeanCoachContext(
  curr: AppSnapshot,
  todayScore: AppDataContextValue['todayScore'],
  todayNutrition: AppDataContextValue['todayNutrition'],
  budgetTotals: AppDataContextValue['budgetTotals']
) {
  const stalledOrFlagged = curr.weeklyMilestones.filter(
    (m) => m.status.includes('Stalled') || m.status.includes('Too fast')
  );
  const flaggedIds = new Set(stalledOrFlagged.map((m) => m.id));
  const recentLogged = curr.weeklyMilestones
    .filter((m) => m.morning_weight_kg !== null && !flaggedIds.has(m.id))
    .slice(-2);
  const recentIds = new Set(recentLogged.map((m) => m.id));
  const nextPending = curr.weeklyMilestones
    .filter(
      (m) => m.morning_weight_kg === null && !flaggedIds.has(m.id) && !recentIds.has(m.id)
    )
    .slice(0, 2);

  const fatigueSummary = evaluateFatigueAndDeload(
    curr.recentWorkoutSets ?? [],
    curr.recentCheckins,
    curr.workoutExercises
  );
  const adaptiveTdeeSummary = computeAdaptiveTdeeAndRollingFuel(
    curr.biometrics,
    curr.recentCheckins,
    curr.recentExtraFoodLogs ?? curr.extraFoodLogs,
    curr.mealBlocks,
    {
      completedMealBlockIds: curr.completedMealBlockIds,
      todayDate: curr.todayDate,
      weeklyMilestones: curr.weeklyMilestones,
    }
  );

  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const activeWorkoutSplit = [...curr.workoutDays]
    .sort((a, b) => a.day_of_week - b.day_of_week)
    .map((day) => {
      const exList = curr.workoutExercises
        .filter((e) => e.workout_day_id === day.id && e.is_active)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((e) => `${e.name} (${e.target_sets}x${e.rep_min}-${e.rep_max}, ${e.current_working_weight_kg}kg)`);
      return `${DAY_SHORT[day.day_of_week] ?? `Day ${day.day_of_week}`} - ${day.session_name}: ${
        exList.length > 0 ? exList.join(', ') : day.session_type
      }`;
    });

  const recentAppChanges = curr.aiAuditLog
    .filter((a) => !a.reverted_at)
    .slice(0, 5)
    .map((a) => a.summary);

  const workoutProgressSummary = buildWorkoutProgressionSummary({
    exercises: curr.workoutExercises,
    recentSets: curr.recentWorkoutSets ?? [],
    defaultIncrementKg: curr.preferences.default_weight_increment_kg,
    weightUnit: curr.preferences.weight_unit,
  });

  return {
    biometrics: curr.biometrics[0],
    preferences: curr.preferences,
    coachMemory: curr.preferences.coach_memory ?? '',
    todayScore,
    todayNutrition,
    budgetTotals,
    fatigueSummary,
    adaptiveTdeeSummary,
    activeWorkoutSplit,
    workoutDays: curr.workoutDays,
    workoutExercises: curr.workoutExercises.filter((e) => e.is_active),
    workoutProgressSummary,
    recentAppChanges,
    weeklyMilestones: [...stalledOrFlagged, ...recentLogged, ...nextPending].slice(0, 4),
  };
}

function extractCompletedSentences(buffer: string): { sentences: string[]; remainder: string } {
  const sentences: string[] = [];
  let rest = buffer;
  while (rest.length > 0) {
    const match = rest.match(/^([\s\S]*?(?:[.!?](?!\d)|\n+))\s+([\s\S]*)$/);
    if (!match) break;
    const candidate = match[1].trim();
    if (candidate) sentences.push(candidate);
    rest = match[2];
  }
  return { sentences, remainder: rest };
}

async function playCoachVoiceReply(
  replyText: string,
  prefs: UserPreferences
): Promise<void> {
  if (!prefs.ai_voice_tts_enabled || !replyText.trim()) return;
  if (typeof window === 'undefined') return;

  const preset = normalizeVoicePreset(prefs.ai_voice_preset);
  const rate = prefs.ai_voice_rate ?? 1.08;

  if (prefs.ai_hd_voice_enabled) {
    try {
      const ttsRes = await fetch('/api/coach/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: replyText, preset, rate }),
      });
      const ttsJson = await ttsRes.json().catch(() => null);
      if (ttsRes.ok && ttsJson?.ok && ttsJson.audioBase64) {
        const played = await playBase64Audio(
          ttsJson.audioBase64,
          ttsJson.mimeType || 'audio/wav',
          rate
        );
        if (played) return;
      }
    } catch {
      // Graceful fallback to browser SpeechSynthesis
    }
  }

  await speakWithPreset(replyText, preset, rate);
}

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  // Use a constant SSR placeholder date so SSR and initial client hydration never diverge
  // across timezones or mocked clocks; init() immediately reconciles with local calendar date.
  const [snapshot, setSnapshot] = useState<AppSnapshot>(() =>
    createDefaultSnapshot('local-athlete-a', '2026-12-28')
  );
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState<AppDataContextValue['syncError']>(null);
  const [mutationNotice, setMutationNotice] = useState<MutationNoticeState | null>(null);
  const dismissMutationNotice = useCallback(() => setMutationNotice(null), []);
  const [lastDeletedUndo, setLastDeletedUndo] = useState<DeletedUndoState | null>(null);
  const pendingDeleteRestoreRef = useRef<(() => Promise<void>) | null>(null);
  const deleteUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bootstrapInFlightRef = useRef<Promise<void> | null>(null);

  const dismissDeleteUndo = useCallback(() => {
    if (deleteUndoTimerRef.current) {
      clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
    pendingDeleteRestoreRef.current = null;
    setLastDeletedUndo(null);
  }, []);

  const triggerDeleteUndo = useCallback(async () => {
    const restore = pendingDeleteRestoreRef.current;
    if (deleteUndoTimerRef.current) {
      clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
    pendingDeleteRestoreRef.current = null;
    setLastDeletedUndo(null);
    if (restore) {
      await restore();
    }
  }, []);

  const registerDeleteUndo = useCallback(
    (entry: DeletedUndoState, restore: () => Promise<void>) => {
      if (deleteUndoTimerRef.current) {
        clearTimeout(deleteUndoTimerRef.current);
      }
      pendingDeleteRestoreRef.current = restore;
      setLastDeletedUndo(entry);
      deleteUndoTimerRef.current = setTimeout(() => {
        pendingDeleteRestoreRef.current = null;
        setLastDeletedUndo((curr) => (curr?.id === entry.id ? null : curr));
      }, 10000);
    },
    []
  );

  const [tourOpen, setTourOpen] = useState(false);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const [coachOpen, setCoachOpen] = useState(false);
  const [foodModalOpen, setFoodModalOpen] = useState(false);
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachErrorsByMsgId, setCoachErrorsByMsgId] = useState<Record<string, CoachErrorState>>({});
  const coachErrorsRef = useRef<Record<string, CoachErrorState>>({});
  coachErrorsRef.current = coachErrorsByMsgId;
  const coachInFlightRef = useRef(false);
  const coachLastDispatchRef = useRef<{ key: string; at: number } | null>(null);
  const dismissedCoachErrIdsRef = useRef<Set<string>>(new Set());
  const [lastAutoRegenNotice, setLastAutoRegenNotice] = useState<AutoRegenNotice | null>(null);
  const [todayWorkoutSession, setTodayWorkoutSession] = useState<AppDataContextValue['todayWorkoutSession']>(null);

  const dismissAutoRegenNotice = useCallback(() => setLastAutoRegenNotice(null), []);

  const [celebrations, setCelebrations] = useState<CelebrationState>({
    sRankTriggerCount: 0,
    levelUpModalOpen: false,
    levelUpTier: computeAthleteTier(720).current,
    floatingXpByHabit: {},
  });

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const pushSyncedRef = useRef(false);

  // Silently re-sync existing PushManager subscription on mount once authenticated
  useEffect(() => {
    if (!snapshot.authenticated || pushSyncedRef.current) return;
    pushSyncedRef.current = true;
    void syncExistingPushPermission().catch(() => {});
  }, [snapshot.authenticated]);

  // Apply theme & reduced motion classes to <html> and keep synchronous localStorage + color-scheme synced
  useEffect(() => {
    if (loading && !mutatedKeysRef.current.has('preferences')) {
      return;
    }
    const mode = snapshot.preferences.theme_mode ?? 'light';
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('lbos_theme_mode', mode);
      } catch {
        // Ignore storage quota errors
      }
    }

    const applyEffectiveTheme = () => {
      const root = document.documentElement;
      const effective = resolveEffectiveThemeMode(mode);
      if (effective === 'dark') {
        root.classList.add('dark');
        root.style.colorScheme = 'dark';
      } else {
        root.classList.remove('dark');
        root.style.colorScheme = 'light';
      }
    };

    applyEffectiveTheme();

    const root = document.documentElement;
    if (snapshot.preferences.reduced_motion) {
      root.classList.add('reduced-motion');
    } else {
      root.classList.remove('reduced-motion');
    }

    if (mode !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyEffectiveTheme();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [loading, snapshot.preferences.theme_mode, snapshot.preferences.reduced_motion]);

  const runBootstrap = useCallback(async () => {
    if (bootstrapInFlightRef.current) {
      return bootstrapInFlightRef.current;
    }
    const exec = (async () => {
      setSyncError(null);
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        const localToday = typeof window !== 'undefined' ? getLocalIsoDate() : getTodayIsoDate();
        const res = await fetch(`/api/bootstrap?date=${localToday}`, { cache: 'no-store' });
      if (res.status === 401) {
        // Local unauthenticated preview mode keeps local snapshot cleanly
        return;
      }
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        setSyncError({
          category: 'permission',
          message: body?.error || 'Database permission denied (403).',
        });
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setSyncError({
          category: 'bootstrap',
          message: body?.error || `Bootstrap sync failed (HTTP ${res.status}).`,
        });
        return;
      }

      const payload = await res.json();
      if (payload?.ok && payload.data) {
        if (typeof window !== 'undefined' && payload.data.userId) {
          try {
            window.localStorage.setItem(LAST_USER_STORAGE_KEY, payload.data.userId);
          } catch {
            // Ignore storage errors
          }
        }
        if (payload.data.todayWorkoutSession) {
          setTodayWorkoutSession(payload.data.todayWorkoutSession);
        } else {
          setTodayWorkoutSession(null);
        }
        const baseDefault = createDefaultSnapshot(payload.data.userId);
        setSnapshot((prev) => {
          const sameUser = prev.userId === payload.data.userId;
          if (!sameUser) {
            mutatedKeysRef.current.clear();
          }
          const nextMerged: AppSnapshot = {
            ...baseDefault,
            ...payload.data,
            preferences: payload.data.preferences ?? baseDefault.preferences,
            budgetSettings: payload.data.budgetSettings ?? baseDefault.budgetSettings,
          };
          if (sameUser) {
            const serverUserContents = new Set(
              nextMerged.aiMessages.filter((m) => m.role === 'user').map((m) => m.content)
            );
            const unansweredPrevUsers = prev.aiMessages.filter((m, idx) => {
              if (m.role !== 'user') return false;
              const next = prev.aiMessages[idx + 1];
              const isUnanswered = !next || next.role === 'user';
              return isUnanswered && !serverUserContents.has(m.content);
            });
            if (unansweredPrevUsers.length > 0) {
              nextMerged.aiMessages = [...nextMerged.aiMessages, ...unansweredPrevUsers];
            }
            for (const key of mutatedKeysRef.current) {
              (nextMerged as unknown as Record<string, unknown>)[key as string] =
                (prev as unknown as Record<string, unknown>)[key as string];
            }
          }
          snapshotRef.current = nextMerged;
          void saveLocalSnapshot(getSnapshotStorageKey(nextMerged.userId), nextMerged);
          return nextMerged;
        });

        if (payload.data.authenticated && !payload.data.tourCompleted) {
          const alreadyCompletedLocally = mutatedKeysRef.current.has('tourCompleted') && snapshotRef.current.tourCompleted;
          if (!alreadyCompletedLocally) {
            setTourOpen(true);
          }
        }
      }
    } catch (err) {
      setSyncError({
        category: 'network',
        message: err instanceof Error ? err.message : 'Network error during telemetry sync.',
      });
    }
    })();
    bootstrapInFlightRef.current = exec.finally(() => {
      if (bootstrapInFlightRef.current === exec) {
        bootstrapInFlightRef.current = null;
      }
    });
    return bootstrapInFlightRef.current;
  }, []);

  // Hydrate from IndexedDB + optional Supabase /api/bootstrap
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const lastUserId =
          typeof window !== 'undefined'
            ? window.localStorage.getItem(LAST_USER_STORAGE_KEY) || 'local-athlete-a'
            : 'local-athlete-a';
        const today = getLocalIsoDate();
        const normalizeCachedForToday = (snap: AppSnapshot): AppSnapshot => {
          if (snap.todayDate === today) return snap;
          return {
            ...snap,
            todayDate: today,
            completedHabitIds: [],
            completedMealBlockIds: [],
            extraFoodLogs: [],
            todayCheckin: {
              ...snap.todayCheckin,
              checkin_date: today,
              hydration_ml: 0,
              total_xp: 0,
              completion_pct: 0,
              day_rank: 'Reset',
            },
          };
        };

        const syncCached = loadLocalSnapshotSync<AppSnapshot>(getSnapshotStorageKey(lastUserId));
        if (syncCached && (!syncCached.userId || syncCached.userId === lastUserId) && active) {
          const normalizedSync = normalizeCachedForToday(syncCached);
          const preHydrated: AppSnapshot = {
            ...snapshotRef.current,
            ...normalizedSync,
            preferences: normalizedSync.preferences ?? snapshotRef.current.preferences,
            budgetSettings: normalizedSync.budgetSettings ?? snapshotRef.current.budgetSettings,
          };
          snapshotRef.current = preHydrated;
          setSnapshot(preHydrated);
        }
        const scopedCached =
          syncCached ?? (await loadLocalSnapshot<AppSnapshot>(getSnapshotStorageKey(lastUserId)));
        const legacyCached =
          !scopedCached && lastUserId === 'local-athlete-a'
            ? await loadLocalSnapshot<AppSnapshot>(SNAPSHOT_STORAGE_KEY)
            : null;
        const rawCached = scopedCached ?? legacyCached;
        const cached =
          rawCached && (!rawCached.userId || rawCached.userId === lastUserId)
            ? normalizeCachedForToday(rawCached)
            : null;
        if (cached && active) {
          setSnapshot((prev) => {
            const hydrated: AppSnapshot = {
              ...prev,
              ...cached,
              preferences: cached.preferences ?? prev.preferences,
              budgetSettings: cached.budgetSettings ?? prev.budgetSettings,
            };
            // Preserve any edits the user already made before async IndexedDB hydration resolved
            for (const key of mutatedKeysRef.current) {
              (hydrated as unknown as Record<string, unknown>)[key as string] =
                (prev as unknown as Record<string, unknown>)[key as string];
            }
            snapshotRef.current = hydrated;
            if (mutatedKeysRef.current.size > 0) {
              void saveLocalSnapshot(getSnapshotStorageKey(hydrated.userId), hydrated);
            }
            return hydrated;
          });
        } else if (active && snapshotRef.current.todayDate !== today) {
          setSnapshot((prev) => {
            const updated = { ...prev, todayDate: today };
            snapshotRef.current = updated;
            return updated;
          });
        }

        const qCount = await getQueuedCount();
        if (active) setOfflineQueueCount(qCount);

        if (qCount > 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
          const { remaining } = await flushMutationQueue();
          if (active) setOfflineQueueCount(remaining);
        }

        await runBootstrap();
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();

    const handleOnline = async () => {
      setIsOnline(true);
      const { flushed, remaining } = await flushMutationQueue();
      setOfflineQueueCount(remaining);
      if (flushed > 0 && snapshotRef.current.authenticated) {
        await runBootstrap();
      }
    };
    const handleOffline = () => setIsOnline(false);
    const handleQueueUpdated = () => {
      void getQueuedCount().then((c) => {
        if (active) setOfflineQueueCount(c);
      });
    };

    if (typeof window !== 'undefined') {
      setIsOnline(navigator.onLine);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('lbos-queue-updated', handleQueueUpdated);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('lbos-queue-updated', handleQueueUpdated);
      }
    };
  }, [runBootstrap]);

  const idbFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingDebouncedRef = useRef<
    Record<string, { endpoint: string; method: 'POST' | 'PATCH' | 'DELETE'; body: Record<string, unknown> }>
  >({});
  const regenDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mutatedKeysRef = useRef<Set<keyof AppSnapshot>>(new Set());

  const persistSnapshot = useCallback((updater: (prev: AppSnapshot) => AppSnapshot) => {
    const prevSnap = snapshotRef.current;
    const next = updater(prevSnap);
    const trimmed: AppSnapshot =
      next.aiMessages.length > 30 || next.aiAuditLog.length > 20
        ? {
            ...next,
            aiMessages: next.aiMessages.slice(-30),
            aiAuditLog: next.aiAuditLog.slice(0, 20),
          }
        : next;

    (Object.keys(trimmed) as Array<keyof AppSnapshot>).forEach((key) => {
      if (trimmed[key] !== prevSnap[key]) {
        mutatedKeysRef.current.add(key);
      }
    });

    snapshotRef.current = trimmed;
    setSnapshot(trimmed);

    if (idbFlushTimerRef.current) {
      clearTimeout(idbFlushTimerRef.current);
      idbFlushTimerRef.current = null;
    }
    void saveLocalSnapshot(getSnapshotStorageKey(trimmed.userId), trimmed);
  }, []);

  const dispatchServerMutation = useCallback(
    async (
      endpoint: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body: Record<string, unknown>,
      keepalive = false
    ) => {
      if (!snapshotRef.current.authenticated) return;
      const mutationId =
        typeof body.clientMutationId === 'string' && body.clientMutationId
          ? body.clientMutationId
          : crypto.randomUUID();
      const payloadBody =
        'clientMutationId' in body ? body : { ...body, clientMutationId: mutationId };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const count = await enqueueMutation({
          id: mutationId,
          endpoint,
          method,
          body: payloadBody,
        });
        setOfflineQueueCount(count);
        return;
      }
      try {
        const res = await fetch(endpoint, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payloadBody),
          keepalive,
        });
        if (!res.ok) {
          if (res.status >= 500 || res.status === 429) {
            const count = await enqueueMutation({
              id: mutationId,
              endpoint,
              method,
              body: payloadBody,
            });
            setOfflineQueueCount(count);
          } else if (res.status === 400) {
            const errJson = await res.json().catch(() => null);
            setMutationNotice({
              id: crypto.randomUUID(),
              message: errJson?.error || 'Value outside allowed range — change was rejected.',
            });
          } else if (res.status !== 401) {
            const errJson = await res.json().catch(() => null);
            setSyncError({
              category: res.status === 403 ? 'permission' : 'bootstrap',
              message: errJson?.error || `Sync failed (HTTP ${res.status}).`,
            });
          }
        }
      } catch {
        const count = await enqueueMutation({
          id: mutationId,
          endpoint,
          method,
          body: payloadBody,
        });
        setOfflineQueueCount(count);
      }
    },
    []
  );

  const flushPendingDebouncedMutations = useCallback(
    async (keepalive = false) => {
      const entries = Object.entries(pendingDebouncedRef.current);
      if (entries.length === 0) return;
      for (const [key, item] of entries) {
        const timer = debounceTimersRef.current[key];
        if (timer) {
          clearTimeout(timer);
          delete debounceTimersRef.current[key];
        }
        delete pendingDebouncedRef.current[key];
        await dispatchServerMutation(item.endpoint, item.method, item.body, keepalive);
      }
    },
    [dispatchServerMutation]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHide = () => {
      if (idbFlushTimerRef.current) {
        clearTimeout(idbFlushTimerRef.current);
        idbFlushTimerRef.current = null;
      }
      void saveLocalSnapshot(getSnapshotStorageKey(snapshotRef.current.userId), snapshotRef.current);
      void flushPendingDebouncedMutations(true);
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (idbFlushTimerRef.current) {
          clearTimeout(idbFlushTimerRef.current);
          idbFlushTimerRef.current = null;
        }
        void saveLocalSnapshot(getSnapshotStorageKey(snapshotRef.current.userId), snapshotRef.current);
        void flushPendingDebouncedMutations(true);
      }
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [flushPendingDebouncedMutations]);

  const todayScore = useMemo(
    () => computeDailyCheckinScore(snapshot.habits, new Set(snapshot.completedHabitIds)),
    [snapshot.habits, snapshot.completedHabitIds]
  );

  const totalCumulativeXp = snapshot.cumulativePriorXp + todayScore.totalXp;
  const athleteTier = useMemo(() => computeAthleteTier(totalCumulativeXp), [totalCumulativeXp]);

  const latestBio = snapshot.biometrics[0];

  const todayNutrition = useMemo(() => {
    const completedSet = new Set(snapshot.completedMealBlockIds);
    const plannedKcal = snapshot.mealBlocks
      .filter((b) => completedSet.has(b.id))
      .reduce((s, b) => s + b.estimated_kcal, 0);
    const plannedProteinG = snapshot.mealBlocks
      .filter((b) => completedSet.has(b.id))
      .reduce((s, b) => s + Number(b.estimated_protein_g), 0);
    const extraKcal = snapshot.extraFoodLogs.reduce((s, l) => s + l.total_kcal, 0);
    const extraProteinG = snapshot.extraFoodLogs.reduce(
      (s, l) => s + Number(l.total_protein_g),
      0
    );
    return {
      plannedKcal,
      plannedProteinG,
      extraKcal,
      extraProteinG,
      totalKcal: plannedKcal + extraKcal,
      totalProteinG: Math.round((plannedProteinG + extraProteinG) * 10) / 10,
      calorieTarget: latestBio?.daily_calorie_target ?? 2850,
      proteinTargetG: latestBio?.daily_protein_target_g ?? 125,
    };
  }, [snapshot.mealBlocks, snapshot.completedMealBlockIds, snapshot.extraFoodLogs, latestBio]);

  const budgetTotals = useMemo(() => {
    const foodExtrasTotal = snapshot.budgetItems
      .filter((i) => i.is_active)
      .reduce((s, i) => s + i.qty_per_month * i.unit_price, 0);
    const gymFee = snapshot.budgetSettings.gym_monthly_fee;
    const totalMonthly = Math.round((foodExtrasTotal + gymFee) * 100) / 100;
    const hardMax = snapshot.budgetSettings.hard_max_budget;
    const bufferLeft = Math.round((hardMax - totalMonthly) * 100) / 100;
    const utilizationPct = hardMax > 0 ? Math.min(150, Math.round((totalMonthly / hardMax) * 100)) : 0;
    return {
      foodExtrasTotal: Math.round(foodExtrasTotal * 100) / 100,
      gymFee,
      totalMonthly,
      hardMax,
      bufferLeft,
      utilizationPct,
    };
  }, [snapshot.budgetItems, snapshot.budgetSettings]);

  const triggerHabitCelebration = useCallback(
    (habitId: string, xp: number, prevRank: string, nextRank: string, prevLv: number, nextLv: number, nextTier: AthleteTier) => {
      const floatId = `${habitId}-${Date.now()}`;
      setCelebrations((prev) => ({
        ...prev,
        sRankTriggerCount:
          prevRank !== 'S-Rank' && nextRank === 'S-Rank'
            ? prev.sRankTriggerCount + 1
            : prev.sRankTriggerCount,
        levelUpModalOpen: nextLv > prevLv ? true : prev.levelUpModalOpen,
        levelUpTier: nextLv > prevLv ? nextTier : prev.levelUpTier,
        floatingXpByHabit: {
          ...prev.floatingXpByHabit,
          [habitId]: [...(prev.floatingXpByHabit[habitId] ?? []), { id: floatId, xp }],
        },
      }));

      const { sound_enabled, haptics_enabled } = snapshotRef.current.preferences;
      if (nextLv > prevLv) {
        playLevelUpFanfare(sound_enabled, haptics_enabled);
      } else if (prevRank !== 'S-Rank' && nextRank === 'S-Rank') {
        playSRankStampSound(sound_enabled, haptics_enabled);
      } else {
        playHabitCheckSound(sound_enabled, haptics_enabled);
      }

      setTimeout(() => {
        setCelebrations((prev) => ({
          ...prev,
          floatingXpByHabit: {
            ...prev.floatingXpByHabit,
            [habitId]: (prev.floatingXpByHabit[habitId] ?? []).filter((f) => f.id !== floatId),
          },
        }));
      }, 720);
    },
    []
  );

  const toggleHabit = useCallback(
    async (habitId: string) => {
      const curr = snapshotRef.current;
      const habit = curr.habits.find((h) => h.id === habitId);
      if (!habit) return;

      const wasDone = curr.completedHabitIds.includes(habitId);
      const nextIds = wasDone
        ? curr.completedHabitIds.filter((id) => id !== habitId)
        : [...curr.completedHabitIds, habitId];

      const prevScore = computeDailyCheckinScore(curr.habits, new Set(curr.completedHabitIds));
      const nextScore = computeDailyCheckinScore(curr.habits, new Set(nextIds));
      const prevTier = computeAthleteTier(curr.cumulativePriorXp + prevScore.totalXp);
      const nextTier = computeAthleteTier(curr.cumulativePriorXp + nextScore.totalXp);

      persistSnapshot((prev) => ({
        ...prev,
        completedHabitIds: nextIds,
        todayCheckin: {
          ...prev.todayCheckin,
          total_xp: nextScore.totalXp,
          completion_pct: nextScore.completionPct,
          day_rank: nextScore.dayRank,
        },
      }));

      if (!wasDone) {
        triggerHabitCelebration(
          habitId,
          habit.xp_value,
          prevScore.dayRank,
          nextScore.dayRank,
          prevTier.current.level,
          nextTier.current.level,
          nextTier.current
        );
      }

      await dispatchServerMutation('/api/checkin/toggle', 'POST', {
        habitId,
        checkinDate: curr.todayDate,
        done: !wasDone,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, triggerHabitCelebration, dispatchServerMutation]
  );

  const autoSyncNutritionHabits = useCallback(
    (nextTotalKcal: number, nextTotalProteinG: number) => {
      const curr = snapshotRef.current;
      const bio = curr.biometrics[0];
      const calTarget = bio?.daily_calorie_target ?? 2850;
      const proTarget = bio?.daily_protein_target_g ?? 125;

      const surplusHabit = curr.habits.find((h) => h.habit_type === 'calorie_auto' && h.is_active);
      const proteinHabit = curr.habits.find((h) => h.habit_type === 'protein_auto' && h.is_active);

      const toAdd: string[] = [];
      if (surplusHabit && nextTotalKcal >= calTarget * 0.95 && !curr.completedHabitIds.includes(surplusHabit.id)) {
        toAdd.push(surplusHabit.id);
      }
      if (proteinHabit && nextTotalProteinG >= proTarget * 0.95 && !curr.completedHabitIds.includes(proteinHabit.id)) {
        toAdd.push(proteinHabit.id);
      }

      if (toAdd.length > 0) {
        const nextIds = [...curr.completedHabitIds, ...toAdd];
        const nextScore = computeDailyCheckinScore(curr.habits, new Set(nextIds));
        const prevScore = computeDailyCheckinScore(curr.habits, new Set(curr.completedHabitIds));
        const prevTier = computeAthleteTier(curr.cumulativePriorXp + prevScore.totalXp);
        const nextTier = computeAthleteTier(curr.cumulativePriorXp + nextScore.totalXp);

        persistSnapshot((prev) => ({
          ...prev,
          completedHabitIds: nextIds,
          todayCheckin: {
            ...prev.todayCheckin,
            total_xp: nextScore.totalXp,
            completion_pct: nextScore.completionPct,
            day_rank: nextScore.dayRank,
          },
        }));

        const firstHabit = curr.habits.find((h) => h.id === toAdd[0]);
        if (firstHabit) {
          triggerHabitCelebration(
            firstHabit.id,
            firstHabit.xp_value,
            prevScore.dayRank,
            nextScore.dayRank,
            prevTier.current.level,
            nextTier.current.level,
            nextTier.current
          );
        }
      }
    },
    [persistSnapshot, triggerHabitCelebration]
  );

  const addWater = useCallback(
    async (deltaMl: number) => {
      const curr = snapshotRef.current;
      const nextHydration = Math.max(0, Math.min(6000, curr.todayCheckin.hydration_ml + deltaMl));
      const hydrationHabit = curr.habits.find((h) => h.habit_type === 'hydration' && h.is_active);
      const targetMl = hydrationHabit?.target_numeric ?? 3000;

      persistSnapshot((prev) => ({
        ...prev,
        todayCheckin: { ...prev.todayCheckin, hydration_ml: nextHydration },
      }));

      if (hydrationHabit && nextHydration >= targetMl && !curr.completedHabitIds.includes(hydrationHabit.id)) {
        await toggleHabit(hydrationHabit.id);
      } else {
        await dispatchServerMutation('/api/checkin/toggle', 'POST', {
          checkinDate: curr.todayDate,
          hydrationMl: nextHydration,
          clientMutationId: crypto.randomUUID(),
        });
      }
    },
    [persistSnapshot, toggleHabit, dispatchServerMutation]
  );

  const setEnergyRating = useCallback(
    async (rating: number) => {
      persistSnapshot((prev) => ({
        ...prev,
        todayCheckin: { ...prev.todayCheckin, energy_rating: rating },
      }));
      await dispatchServerMutation('/api/checkin/toggle', 'POST', {
        checkinDate: snapshotRef.current.todayDate,
        energyRating: rating,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const scheduleDebouncedMutation = useCallback(
    (
      key: string,
      endpoint: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body: Record<string, unknown>,
      delayMs = 350
    ) => {
      const existing = debounceTimersRef.current[key];
      if (existing) clearTimeout(existing);
      pendingDebouncedRef.current[key] = { endpoint, method, body };
      debounceTimersRef.current[key] = setTimeout(() => {
        delete pendingDebouncedRef.current[key];
        delete debounceTimersRef.current[key];
        void dispatchServerMutation(endpoint, method, body);
      }, delayMs);
    },
    [dispatchServerMutation]
  );

  const setDailyNote = useCallback(
    async (note: string) => {
      persistSnapshot((prev) => ({
        ...prev,
        todayCheckin: { ...prev.todayCheckin, daily_note: note },
      }));
      scheduleDebouncedMutation('dailyNote', '/api/checkin/toggle', 'POST', {
        checkinDate: snapshotRef.current.todayDate,
        dailyNote: note,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, scheduleDebouncedMutation]
  );

  const upsertHabit = useCallback(
    async (habit: Partial<Habit> & { title: string; xp_value: number }) => {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const resolvedId = habit.id && uuidPattern.test(habit.id) ? habit.id : crypto.randomUUID();
      const curr = snapshotRef.current;
      const existing = curr.habits.find((h) => h.id === habit.id || h.id === resolvedId);
      const nextHabit: Habit = existing
        ? {
            ...existing,
            ...habit,
            id: existing.id,
          }
        : {
            id: resolvedId,
            user_id: curr.userId,
            slug: habit.slug || `${habit.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now()}`,
            title: habit.title,
            xp_value: habit.xp_value,
            habit_type: habit.habit_type ?? 'boolean',
            target_numeric: habit.target_numeric ?? null,
            sort_order: habit.sort_order ?? curr.habits.length + 1,
            is_active: habit.is_active ?? true,
          };

      persistSnapshot((prev) => {
        const existingIdx = prev.habits.findIndex((h) => h.id === nextHabit.id);
        if (existingIdx >= 0) {
          const next = [...prev.habits];
          next[existingIdx] = nextHabit;
          return { ...prev, habits: next };
        }
        return { ...prev, habits: [...prev.habits, nextHabit] };
      });
      await dispatchServerMutation('/api/settings', 'POST', {
        type: 'habit_upsert',
        habit: {
          id: uuidPattern.test(nextHabit.id) ? nextHabit.id : undefined,
          slug: nextHabit.slug,
          title: nextHabit.title,
          xp_value: nextHabit.xp_value,
          habit_type: nextHabit.habit_type,
          target_numeric: nextHabit.target_numeric,
          sort_order: nextHabit.sort_order,
          is_active: nextHabit.is_active,
        },
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const removeHabit = useCallback(
    async (habitId: string) => {
      const curr = snapshotRef.current;
      const removedIndex = curr.habits.findIndex((h) => h.id === habitId);
      const removedHabit = removedIndex >= 0 ? curr.habits[removedIndex] : null;
      const wasCompleted = curr.completedHabitIds.includes(habitId);

      persistSnapshot((prev) => {
        const nextHabitIds = prev.completedHabitIds.filter((id) => id !== habitId);
        const nextHabits = prev.habits.filter((h) => h.id !== habitId);
        const nextScore = computeDailyCheckinScore(nextHabits, new Set(nextHabitIds));
        return {
          ...prev,
          habits: nextHabits,
          completedHabitIds: nextHabitIds,
          todayCheckin: {
            ...prev.todayCheckin,
            total_xp: nextScore.totalXp,
            completion_pct: nextScore.completionPct,
            day_rank: nextScore.dayRank,
          },
        };
      });

      if (removedHabit) {
        registerDeleteUndo(
          { id: crypto.randomUUID(), label: `Removed "${removedHabit.title}"`, kind: 'habit' },
          async () => {
            persistSnapshot((prev) => {
              if (prev.habits.some((h) => h.id === removedHabit.id)) return prev;
              const nextHabits = [...prev.habits];
              const insertAt = Math.min(Math.max(0, removedIndex), nextHabits.length);
              nextHabits.splice(insertAt, 0, removedHabit);
              const nextCompleted =
                wasCompleted && !prev.completedHabitIds.includes(removedHabit.id)
                  ? [...prev.completedHabitIds, removedHabit.id]
                  : prev.completedHabitIds;
              const nextScore = computeDailyCheckinScore(nextHabits, new Set(nextCompleted));
              return {
                ...prev,
                habits: nextHabits,
                completedHabitIds: nextCompleted,
                todayCheckin: {
                  ...prev.todayCheckin,
                  total_xp: nextScore.totalXp,
                  completion_pct: nextScore.completionPct,
                  day_rank: nextScore.dayRank,
                },
              };
            });
            const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            await dispatchServerMutation('/api/settings', 'POST', {
              type: 'habit_upsert',
              habit: {
                ...(uuidPattern.test(removedHabit.id) ? { id: removedHabit.id } : {}),
                slug: removedHabit.slug,
                title: removedHabit.title,
                xp_value: removedHabit.xp_value,
                habit_type: removedHabit.habit_type,
                target_numeric: removedHabit.target_numeric,
                sort_order: removedHabit.sort_order,
                is_active: removedHabit.is_active,
              },
            });
            if (wasCompleted && uuidPattern.test(removedHabit.id)) {
              await dispatchServerMutation('/api/checkin/toggle', 'POST', {
                habitId: removedHabit.id,
                checkinDate: snapshotRef.current.todayDate,
                done: true,
                clientMutationId: crypto.randomUUID(),
              });
            }
          }
        );
      }

      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (uuidPattern.test(habitId)) {
        await dispatchServerMutation('/api/settings', 'POST', { type: 'habit_delete', habitId });
      }
    },
    [persistSnapshot, dispatchServerMutation, registerDeleteUndo]
  );

  const triggerPlanRegeneration = useCallback(
    async (
      triggerSource: 'biometrics' | 'goal' | 'budget' | 'food_ingredients' | 'equipment' | 'reference_split',
      overrides?: { availableEquipment?: string[]; referenceSplit?: string }
    ) => {
      const curr = snapshotRef.current;
      const latestBio = curr.biometrics[0];
      if (!latestBio) return;

      const isAutopilot = curr.preferences.ai_autonomy_mode === 'autopilot';
      const plan = regenerateAthletePlan({
        userId: curr.userId,
        biometrics: latestBio,
        previousCalories: latestBio.daily_calorie_target || null,
        previousProteinG: latestBio.daily_protein_target_g || null,
        budgetSettings: curr.budgetSettings,
        budgetItems: curr.budgetItems,
        availableEquipment: overrides?.availableEquipment ?? curr.preferences.available_equipment,
        referenceSplit: overrides?.referenceSplit ?? curr.preferences.reference_workout_split,
        weightUnit: curr.preferences.weight_unit,
        defaultIncrementKg: curr.preferences.default_weight_increment_kg,
        existingWorkoutDays: curr.workoutDays,
        existingWorkoutExercises: curr.workoutExercises,
        triggerSource,
      });

      const shortfallInfo = plan.budgetReport.hasShortfall
        ? {
            shortfallAmount: plan.budgetReport.shortfallAmount,
            minFeasibleMonthlyBudget: plan.budgetReport.minFeasibleMonthlyBudget,
            explanation: plan.budgetReport.explanation,
          }
        : undefined;

      if (!isAutopilot) {
        const proposal: ProposedCoachAction = {
          proposal_id: crypto.randomUUID(),
          tool_name: 'auto_regenerate_plan',
          title: `Plan Review (${triggerSource.replace('_', ' ')})`,
          rationale: plan.bullets.join(' '),
          before_label: `${latestBio.daily_calorie_target} kcal / ${latestBio.daily_protein_target_g}g P`,
          after_label: `${plan.nextCalories} kcal / ${plan.nextProteinG}g P`,
          args: {
            daily_calorie_target: plan.nextCalories,
            daily_protein_target_g: plan.nextProteinG,
            weekly_rate_kg: plan.nextWeeklyRateKg,
            budgetSubstitutions: plan.budgetReport.substitutions,
            updatedBudgetItems: plan.budgetReport.updatedItems,
            workoutDays: plan.workoutDays,
            workoutExercises: plan.workoutExercises,
          },
        };

        persistSnapshot((prev) => ({
          ...prev,
          aiMessages: [
            ...prev.aiMessages,
            {
              id: `msg-${crypto.randomUUID().slice(0, 8)}`,
              role: 'assistant',
              content: `${plan.summary} (Confirm-First mode: approve below to apply).`,
              proposed_actions: [proposal],
              created_at: new Date().toISOString(),
            },
          ],
        }));

        setLastAutoRegenNotice({
          id: proposal.proposal_id,
          summary: `${plan.summary} (Review in Coach to approve)`,
          bullets: plan.bullets,
          applied: false,
          clampWarnings: plan.clampWarnings,
          budgetShortfall: shortfallInfo,
        });
        return;
      }

      // Autopilot ON: apply directly to live state + ledger + audit log
      const beforeSnapshot = {
        biometrics: latestBio,
        budgetItems: curr.budgetItems,
        workoutDays: curr.workoutDays,
        workoutExercises: curr.workoutExercises,
      };
      const localAuditId = `audit-${crypto.randomUUID().slice(0, 6)}`;

      const nextUpdatedBio: AthleteBiometrics = {
        ...latestBio,
        daily_calorie_target: plan.nextCalories,
        daily_protein_target_g: plan.nextProteinG,
        weekly_rate_kg: plan.nextWeeklyRateKg,
      };

      const applyTrainingUpdate =
        triggerSource === 'equipment' ||
        triggerSource === 'reference_split' ||
        triggerSource === 'biometrics' ||
        triggerSource === 'goal';

      // When user explicitly edits an item's quantity or price in Ledger (`food_ingredients`),
      // report shortfall/feasibility without overwriting their just-typed ingredient quantity.
      const applyBudgetSubstitutions =
        triggerSource === 'budget' && plan.budgetReport.substitutions.length > 0;

      const afterSnapshot = {
        biometrics: nextUpdatedBio,
        budgetItems: applyBudgetSubstitutions
          ? plan.budgetReport.updatedItems
          : curr.budgetItems,
        workoutDays: applyTrainingUpdate ? plan.workoutDays : curr.workoutDays,
        workoutExercises: applyTrainingUpdate ? plan.workoutExercises : curr.workoutExercises,
      };

      const auditEntry: AiAuditLogEntry = {
        id: localAuditId,
        user_id: curr.userId,
        tool_name: 'auto_regenerate_plan',
        execution_mode: 'autopilot',
        summary: plan.summary,
        payload_args: { triggerSource },
        before_snapshot: beforeSnapshot,
        after_snapshot: afterSnapshot,
        reverted_at: null,
        created_at: new Date().toISOString(),
      };

      persistSnapshot((prev) => ({
        ...prev,
        biometrics: [nextUpdatedBio, ...prev.biometrics.slice(1)],
        habits: prev.habits.map((h) =>
          h.habit_type === 'calorie_auto'
            ? { ...h, title: `Surplus ~${plan.nextCalories.toLocaleString()} kcal`, target_numeric: plan.nextCalories }
            : h.habit_type === 'protein_auto'
              ? { ...h, title: `Protein ~${plan.nextProteinG}g+`, target_numeric: plan.nextProteinG }
              : h
        ),
        budgetItems: afterSnapshot.budgetItems,
        workoutDays: afterSnapshot.workoutDays,
        workoutExercises: afterSnapshot.workoutExercises,
        aiAuditLog: [auditEntry, ...prev.aiAuditLog],
      }));

      setLastAutoRegenNotice({
        id: localAuditId,
        summary: plan.summary,
        bullets: plan.bullets,
        auditId: localAuditId,
        applied: true,
        clampWarnings: plan.clampWarnings,
        budgetShortfall: shortfallInfo,
      });

      if (curr.authenticated) {
        try {
          const res = await fetch('/api/plan/regenerate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              triggerSource,
              availableEquipmentOverride: overrides?.availableEquipment,
              referenceSplitOverride: overrides?.referenceSplit,
            }),
          });
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok && json.audit?.id) {
            const realAudit = json.audit as AiAuditLogEntry;
            persistSnapshot((prev) => ({
              ...prev,
              aiAuditLog: prev.aiAuditLog.map((a) => (a.id === localAuditId ? realAudit : a)),
            }));
            setLastAutoRegenNotice((prev) =>
              prev && prev.id === localAuditId ? { ...prev, id: realAudit.id, auditId: realAudit.id } : prev
            );
          }
        } catch {
          // Offline / retry safe
        }
      }
    },
    [persistSnapshot]
  );

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      if (patch.theme_mode && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('lbos_theme_mode', patch.theme_mode);
        } catch {
          // Ignore storage error
        }
      }
      persistSnapshot((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, ...patch },
      }));
      await dispatchServerMutation('/api/settings', 'POST', { type: 'preferences', patch });
      if (patch.available_equipment !== undefined) {
        void triggerPlanRegeneration('equipment', {
          availableEquipment: patch.available_equipment,
        });
      } else if (patch.reference_workout_split !== undefined) {
        void triggerPlanRegeneration('reference_split', {
          referenceSplit: patch.reference_workout_split,
        });
      }
    },
    [persistSnapshot, dispatchServerMutation, triggerPlanRegeneration]
  );

  const updateExerciseConfig = useCallback(
    async (
      exerciseId: string,
      patch: Partial<Pick<WorkoutExercise, 'custom_increment_kg' | 'current_working_weight_kg' | 'rep_min' | 'rep_max' | 'target_sets'>>
    ) => {
      persistSnapshot((prev) => ({
        ...prev,
        workoutExercises: prev.workoutExercises.map((ex) =>
          ex.id === exerciseId ? { ...ex, ...patch } : ex
        ),
      }));
      await dispatchServerMutation('/api/workouts/log-set', 'POST', {
        action: 'update_exercise',
        exerciseId,
        patch,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const logWorkoutSet = useCallback(
    async (payload: {
      exerciseId: string;
      setNumber: number;
      weightKg: number;
      repsCompleted: number;
      rpe?: number | null;
      sessionDate?: string;
      keepalive?: boolean;
    }) => {
      const curr = snapshotRef.current;
      const targetDate = payload.sessionDate ?? getLocalIsoDate();
      const ex = curr.workoutExercises.find((e) => e.id === payload.exerciseId);
      const safeWeightKg = roundTo(Math.max(0, Math.min(500, payload.weightKg)), 2);
      const safeReps = roundTo(Math.max(0, Math.min(500, payload.repsCompleted)), 2);
      const isPr = ex ? safeWeightKg > ex.current_working_weight_kg : false;
      const localSet: RecentWorkoutSet = {
        id: `ws-${crypto.randomUUID().slice(0, 8)}`,
        exercise_id: payload.exerciseId,
        exercise_name: ex?.name,
        session_date: targetDate,
        set_number: payload.setNumber,
        weight_kg: safeWeightKg,
        reps_completed: safeReps,
        rpe: payload.rpe ?? null,
        is_pr: isPr,
      };
      persistSnapshot((prev) => {
        const filtered = (prev.recentWorkoutSets ?? []).filter(
          (s) =>
            !(
              s.exercise_id === payload.exerciseId &&
              s.session_date === targetDate &&
              s.set_number === payload.setNumber
            )
        );
        return {
          ...prev,
          recentWorkoutSets: [localSet, ...filtered].slice(0, 300),
        };
      });

      if (!curr.authenticated) return { rpe: payload.rpe ?? null };
      const mutationId = crypto.randomUUID();
      const body = {
        action: 'log_set',
        exerciseId: payload.exerciseId,
        sessionDate: targetDate,
        setNumber: payload.setNumber,
        weightKg: safeWeightKg,
        repsCompleted: safeReps,
        ...(typeof payload.rpe === 'number' ? { rpe: payload.rpe } : {}),
        clientMutationId: mutationId,
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const count = await enqueueMutation({
          id: mutationId,
          endpoint: '/api/workouts/log-set',
          method: 'POST',
          body,
        });
        setOfflineQueueCount(count);
        return { rpe: payload.rpe ?? null };
      }
      try {
        const res = await fetch('/api/workouts/log-set', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: Boolean(payload.keepalive),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) return json.data ?? { rpe: payload.rpe ?? null };
        if (res.status >= 500 || res.status === 429) {
          const count = await enqueueMutation({
            id: mutationId,
            endpoint: '/api/workouts/log-set',
            method: 'POST',
            body,
          });
          setOfflineQueueCount(count);
        }
      } catch {
        const count = await enqueueMutation({
          id: mutationId,
          endpoint: '/api/workouts/log-set',
          method: 'POST',
          body,
        });
        setOfflineQueueCount(count);
      }
      return { rpe: payload.rpe ?? null };
    },
    [persistSnapshot]
  );

  const unlogWorkoutSet = useCallback(
    async (payload: { exerciseId: string; setNumber: number; sessionDate?: string; keepalive?: boolean }) => {
      const targetDate = payload.sessionDate ?? getLocalIsoDate();
      persistSnapshot((prev) => ({
        ...prev,
        recentWorkoutSets: (prev.recentWorkoutSets ?? []).filter(
          (s) =>
            !(
              s.exercise_id === payload.exerciseId &&
              s.session_date === targetDate &&
              s.set_number === payload.setNumber
            )
        ),
      }));
      await dispatchServerMutation(
        '/api/workouts/log-set',
        'POST',
        {
          action: 'unlog_set',
          exerciseId: payload.exerciseId,
          sessionDate: targetDate,
          setNumber: payload.setNumber,
          clientMutationId: crypto.randomUUID(),
        },
        Boolean(payload.keepalive)
      );
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const swapWorkoutExercise = useCallback(
    async (exerciseId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const curr = snapshotRef.current;
      const existing = curr.workoutExercises.find((ex) => ex.id === exerciseId);
      if (!existing) return;

      const swapMatch = getExerciseSwaps(existing.name).find(
        (s) => s.name.toLowerCase() === trimmed.toLowerCase()
      );
      const restSeconds = swapMatch?.restSeconds ?? suggestRestSeconds(trimmed);
      const formCue = swapMatch?.rationale ?? existing.form_cue;

      persistSnapshot((prev) => ({
        ...prev,
        workoutExercises: prev.workoutExercises.map((ex) =>
          ex.id === exerciseId
            ? { ...ex, name: trimmed, rest_seconds: restSeconds, form_cue: formCue }
            : ex
        ),
      }));

      await dispatchServerMutation('/api/workouts/log-set', 'POST', {
        action: 'swap_exercise',
        exerciseId,
        newName: trimmed,
        restSeconds,
        formCue,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const applyDeloadWeek = useCallback(
    async (pct = 10) => {
      const safePct = Math.max(5, Math.min(30, pct));
      const defaultInc = snapshotRef.current.preferences.default_weight_increment_kg || 2.5;

      persistSnapshot((prev) => ({
        ...prev,
        workoutExercises: prev.workoutExercises.map((ex) => {
          if (ex.current_working_weight_kg <= 0) return ex;
          const inc = resolveOverloadIncrementKg(ex.custom_increment_kg, defaultInc);
          const raw = ex.current_working_weight_kg * (1 - safePct / 100);
          let nextWeight = roundTo(Math.round(raw / inc) * inc, 2);
          if (nextWeight <= 0 && ex.current_working_weight_kg >= inc) {
            nextWeight = inc;
          }
          nextWeight = Math.min(ex.current_working_weight_kg, Math.max(0, nextWeight));
          return { ...ex, current_working_weight_kg: nextWeight };
        }),
      }));

      await dispatchServerMutation('/api/workouts/log-set', 'POST', {
        action: 'apply_deload',
        pct: safePct,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const finishWorkoutSession = useCallback(
    async (sessionName: string, overloadCount: number, sessionDate?: string) => {
      const curr = snapshotRef.current;
      const targetDate = sessionDate ?? getLocalIsoDate();
      const finishedAt = new Date().toISOString();
      setTodayWorkoutSession({
        session_date: targetDate,
        notes: sessionName,
        completed_at: finishedAt,
      });
      const workoutHabit = curr.habits.find((h) => h.habit_type === 'workout_auto' && h.is_active);
      if (workoutHabit && !curr.completedHabitIds.includes(workoutHabit.id)) {
        await toggleHabit(workoutHabit.id);
      }
      await dispatchServerMutation('/api/workouts/log-set', 'POST', {
        action: 'finish_session',
        sessionName,
        overloadCount,
        sessionDate: targetDate,
        clientMutationId: crypto.randomUUID(),
      });
    },
    [toggleHabit, dispatchServerMutation]
  );

  const toggleMealBlock = useCallback(
    async (blockId: string) => {
      const curr = snapshotRef.current;
      const exists = curr.completedMealBlockIds.includes(blockId);
      const nextBlocks = exists
        ? curr.completedMealBlockIds.filter((id) => id !== blockId)
        : [...curr.completedMealBlockIds, blockId];

      persistSnapshot((prev) => ({
        ...prev,
        completedMealBlockIds: nextBlocks,
      }));

      // Recompute nutrition totals & auto-sync Surplus/Protein habits
      const completedSet = new Set(nextBlocks);
      const plannedKcal = curr.mealBlocks
        .filter((b) => completedSet.has(b.id))
        .reduce((s, b) => s + b.estimated_kcal, 0);
      const plannedPro = curr.mealBlocks
        .filter((b) => completedSet.has(b.id))
        .reduce((s, b) => s + Number(b.estimated_protein_g), 0);
      const extraKcal = curr.extraFoodLogs.reduce((s, l) => s + l.total_kcal, 0);
      const extraPro = curr.extraFoodLogs.reduce((s, l) => s + Number(l.total_protein_g), 0);
      autoSyncNutritionHabits(plannedKcal + extraKcal, plannedPro + extraPro);

      await dispatchServerMutation('/api/food/log', 'PATCH', {
        action: 'toggle_meal_block',
        blockId,
        completed: !exists,
        logDate: curr.todayDate,
      });
    },
    [persistSnapshot, autoSyncNutritionHabits, dispatchServerMutation]
  );

  const addMealBlock = useCallback(
    async (block: Omit<MealScheduleBlock, 'id' | 'user_id' | 'sort_order' | 'is_active'>) => {
      const curr = snapshotRef.current;
      const newBlock: MealScheduleBlock = {
        ...block,
        id: crypto.randomUUID(),
        user_id: curr.userId,
        sort_order: curr.mealBlocks.length + 1,
        is_active: true,
      };
      persistSnapshot((prev) => ({
        ...prev,
        mealBlocks: [...prev.mealBlocks, newBlock].sort((a, b) =>
          a.block_time.localeCompare(b.block_time)
        ),
      }));
      await dispatchServerMutation('/api/food/log', 'POST', {
        action: 'add_meal_block',
        id: newBlock.id,
        block_time: newBlock.block_time,
        title: newBlock.title,
        description: newBlock.description,
        estimated_kcal: newBlock.estimated_kcal,
        estimated_protein_g: newBlock.estimated_protein_g,
        sort_order: newBlock.sort_order,
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const addExtraFoodLog = useCallback(
    async (payload: {
      input_mode: 'text' | 'image' | 'voice' | 'manual';
      raw_query?: string;
      storage_image_path?: string | null;
      items: ExtraFoodItem[];
      ai_confidence?: 'high' | 'medium' | 'low' | 'manual';
    }) => {
      const curr = snapshotRef.current;
      const total_kcal = payload.items.reduce((s, i) => s + Math.round(i.kcal), 0);
      const total_protein_g = Math.round(payload.items.reduce((s, i) => s + i.protein_g, 0) * 10) / 10;
      const total_carbs_g = Math.round(payload.items.reduce((s, i) => s + i.carbs_g, 0) * 10) / 10;
      const total_fat_g = Math.round(payload.items.reduce((s, i) => s + i.fat_g, 0) * 10) / 10;

      const logId = crypto.randomUUID();
      const loggedAt = new Date().toISOString();

      const newLog = {
        id: logId,
        user_id: curr.userId,
        log_date: curr.todayDate,
        logged_at: loggedAt,
        input_mode: payload.input_mode,
        raw_query: payload.raw_query ?? null,
        storage_image_path: payload.storage_image_path ?? null,
        items_json: payload.items,
        total_kcal,
        total_protein_g,
        total_carbs_g,
        total_fat_g,
        ai_confidence: payload.ai_confidence ?? 'manual',
      };

      const nextLogs = [newLog, ...curr.extraFoodLogs];
      persistSnapshot((prev) => ({
        ...prev,
        extraFoodLogs: nextLogs,
      }));

      // Auto-roll up into Surplus & Protein habits
      const completedSet = new Set(curr.completedMealBlockIds);
      const plannedKcal = curr.mealBlocks
        .filter((b) => completedSet.has(b.id))
        .reduce((s, b) => s + b.estimated_kcal, 0);
      const plannedPro = curr.mealBlocks
        .filter((b) => completedSet.has(b.id))
        .reduce((s, b) => s + Number(b.estimated_protein_g), 0);
      const extraKcal = nextLogs.reduce((s, l) => s + l.total_kcal, 0);
      const extraPro = nextLogs.reduce((s, l) => s + Number(l.total_protein_g), 0);
      autoSyncNutritionHabits(plannedKcal + extraKcal, plannedPro + extraPro);

      await dispatchServerMutation('/api/food/log', 'POST', {
        id: logId,
        logged_at: loggedAt,
        logDate: curr.todayDate,
        input_mode: payload.input_mode,
        raw_query: payload.raw_query,
        storage_image_path: payload.storage_image_path,
        items: payload.items,
        ai_confidence: payload.ai_confidence,
      });
    },
    [persistSnapshot, autoSyncNutritionHabits, dispatchServerMutation]
  );

  const deleteExtraFoodLog = useCallback(
    async (logId: string) => {
      const curr = snapshotRef.current;
      const removedIndex = curr.extraFoodLogs.findIndex((l) => l.id === logId);
      const removedLog = removedIndex >= 0 ? curr.extraFoodLogs[removedIndex] : null;

      persistSnapshot((prev) => ({
        ...prev,
        extraFoodLogs: prev.extraFoodLogs.filter((l) => l.id !== logId),
      }));

      if (removedLog) {
        const labelText = removedLog.items_json?.[0]?.name || 'Extra food log';
        registerDeleteUndo(
          { id: crypto.randomUUID(), label: `Removed "${labelText}"`, kind: 'food_log' },
          async () => {
            let restoredLogs = snapshotRef.current.extraFoodLogs;
            persistSnapshot((prev) => {
              if (prev.extraFoodLogs.some((l) => l.id === removedLog.id)) return prev;
              const nextLogs = [...prev.extraFoodLogs];
              const insertAt = Math.min(Math.max(0, removedIndex), nextLogs.length);
              nextLogs.splice(insertAt, 0, removedLog);
              restoredLogs = nextLogs;
              return { ...prev, extraFoodLogs: nextLogs };
            });

            const after = snapshotRef.current;
            const completedSet = new Set(after.completedMealBlockIds);
            const plannedKcal = after.mealBlocks
              .filter((b) => completedSet.has(b.id))
              .reduce((s, b) => s + b.estimated_kcal, 0);
            const plannedPro = after.mealBlocks
              .filter((b) => completedSet.has(b.id))
              .reduce((s, b) => s + Number(b.estimated_protein_g), 0);
            const extraKcal = restoredLogs.reduce((s, l) => s + l.total_kcal, 0);
            const extraPro = restoredLogs.reduce((s, l) => s + Number(l.total_protein_g), 0);
            autoSyncNutritionHabits(plannedKcal + extraKcal, plannedPro + extraPro);

            const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            await dispatchServerMutation('/api/food/log', 'POST', {
              ...(uuidPattern.test(removedLog.id) ? { id: removedLog.id } : {}),
              logged_at: removedLog.logged_at,
              logDate: removedLog.log_date,
              input_mode: removedLog.input_mode,
              raw_query: removedLog.raw_query ?? undefined,
              storage_image_path: removedLog.storage_image_path,
              items: removedLog.items_json,
              ai_confidence: removedLog.ai_confidence ?? undefined,
            });
          }
        );
      }

      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (uuidPattern.test(logId)) {
        await dispatchServerMutation('/api/food/log', 'DELETE', { logId });
      }
    },
    [persistSnapshot, dispatchServerMutation, registerDeleteUndo, autoSyncNutritionHabits]
  );

  const clockBiometrics = useCallback(
    async (entry: Omit<AthleteBiometrics, 'id' | 'user_id' | 'recorded_at'>) => {
      const curr = snapshotRef.current;
      const newBio: AthleteBiometrics = {
        ...entry,
        id: `bio-${crypto.randomUUID().slice(0, 8)}`,
        user_id: curr.userId,
        recorded_at: new Date().toISOString(),
      };
      persistSnapshot((prev) => {
        let nextMilestones = prev.weeklyMilestones;
        if (entry.weight_kg > 0) {
          const rate = entry.weekly_rate_kg ?? 0.25;
          const goal =
            entry.target_weight_kg && entry.target_weight_kg > 0 ? entry.target_weight_kg : null;
          nextMilestones = prev.weeklyMilestones.map((m) => {
            let proj = Number((entry.weight_kg + m.week_number * rate).toFixed(2));
            if (goal !== null) {
              proj = rate >= 0 ? Math.min(goal, proj) : Math.max(goal, proj);
            }
            return {
              ...m,
              target_weight_kg: proj,
              ...(m.week_number === 0 && m.morning_weight_kg === null
                ? {
                    morning_weight_kg: entry.weight_kg,
                    weigh_in_date: prev.todayDate,
                    weekly_change_kg: 0,
                    status: 'Baseline' as const,
                  }
                : {}),
            };
          });
        }
        return {
          ...prev,
          biometrics: [newBio, ...prev.biometrics],
          weeklyMilestones: nextMilestones,
        };
      });
      await dispatchServerMutation('/api/biometrics', 'POST', entry as unknown as Record<string, unknown>);
      void triggerPlanRegeneration('biometrics');
    },
    [persistSnapshot, dispatchServerMutation, triggerPlanRegeneration]
  );

  const logWeeklyWeighIn = useCallback(
    async (
      weekNumber: number,
      weightKg: number,
      options?: { hitOverload?: boolean; budgetAdhered?: boolean; topPrNote?: string }
    ) => {
      persistSnapshot((prev) => {
        const sorted = [...prev.weeklyMilestones].sort((a, b) => a.week_number - b.week_number);
        const prevWeek = sorted.find((w) => w.week_number === weekNumber - 1);
        const threeWksAgo = sorted.find((w) => w.week_number === weekNumber - 3);
        const bio = prev.biometrics[0];
        const finalGoal = bio?.target_weight_kg ?? 65.0;
        const rate = bio?.weekly_rate_kg ?? 0.25;

        const { weeklyChangeKg, status } = evaluateMilestoneStatus({
          weekNumber,
          morningWeightKg: weightKg,
          previousWeightKg: prevWeek?.morning_weight_kg ?? null,
          weightThreeWeeksAgoKg: threeWksAgo?.morning_weight_kg ?? null,
          finalGoalWeightKg: finalGoal,
          targetWeeklyRateKg: rate,
        });

        const updated = sorted.map((w) =>
          w.week_number === weekNumber
            ? {
                ...w,
                morning_weight_kg: weightKg,
                weigh_in_date: prev.todayDate,
                weekly_change_kg: weeklyChangeKg,
                status,
                hit_overload: options?.hitOverload ?? w.hit_overload,
                budget_adhered: options?.budgetAdhered ?? w.budget_adhered,
                top_pr_note: options?.topPrNote ?? w.top_pr_note,
              }
            : w
        );

        return { ...prev, weeklyMilestones: updated };
      });
      await dispatchServerMutation('/api/biometrics', 'POST', {
        type: 'weekly_milestone',
        weekNumber,
        weightKg,
        ...options,
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const uploadProgressSnapshot = useCallback(
    async (fileOrBlob: Blob | File, note = '', weightKg?: number | null): Promise<ProgressSnapshot | null> => {
      const curr = snapshotRef.current;
      const cleanNote = note.trim().slice(0, 300);
      const validWeight =
        typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0
          ? roundTo(weightKg, 2)
          : null;

      if (!curr.authenticated) {
        const previewUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(fileOrBlob)
            : null;
        const localSnap: ProgressSnapshot = {
          id: `ps-${crypto.randomUUID().slice(0, 8)}`,
          user_id: curr.userId,
          snapshot_date: curr.todayDate,
          storage_path: `${curr.userId}/progress/local-${Date.now()}.webp`,
          signed_url: previewUrl,
          note: cleanNote,
          weight_kg: validWeight,
          created_at: new Date().toISOString(),
        };
        persistSnapshot((prev) => ({
          ...prev,
          progressSnapshots: [localSnap, ...(prev.progressSnapshots ?? [])],
        }));
        return localSnap;
      }

      const form = new FormData();
      const fileObj =
        fileOrBlob instanceof File
          ? fileOrBlob
          : new File([fileOrBlob], `snapshot-${Date.now()}.webp`, {
              type: fileOrBlob.type || 'image/webp',
            });
      form.append('image', fileObj);
      form.append('note', cleanNote);
      form.append('snapshotDate', curr.todayDate);
      if (validWeight !== null) {
        form.append('weightKg', String(validWeight));
      }

      const res = await fetch('/api/biometrics', {
        method: 'POST',
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.data) {
        throw new Error(json?.error || `Progress snapshot upload failed (HTTP ${res.status})`);
      }

      const saved = json.data as ProgressSnapshot;
      persistSnapshot((prev) => ({
        ...prev,
        progressSnapshots: [saved, ...(prev.progressSnapshots ?? [])],
      }));
      return saved;
    },
    [persistSnapshot]
  );

  const deleteProgressSnapshot = useCallback(
    async (id: string) => {
      persistSnapshot((prev) => ({
        ...prev,
        progressSnapshots: (prev.progressSnapshots ?? []).filter((s) => s.id !== id),
      }));
      await dispatchServerMutation('/api/biometrics', 'DELETE', {
        type: 'progress_snapshot',
        id,
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const updateBudgetSettings = useCallback(
    async (patch: Partial<BudgetSettings>) => {
      persistSnapshot((prev) => ({
        ...prev,
        budgetSettings: { ...prev.budgetSettings, ...patch },
      }));
      scheduleDebouncedMutation('budgetSettings', '/api/ledger', 'POST', {
        type: 'budget_settings',
        patch,
      });
      if (regenDebounceTimerRef.current) clearTimeout(regenDebounceTimerRef.current);
      regenDebounceTimerRef.current = setTimeout(() => {
        void triggerPlanRegeneration('budget');
      }, 550);
    },
    [persistSnapshot, scheduleDebouncedMutation, triggerPlanRegeneration]
  );

  const upsertBudgetItem = useCallback(
    async (item: Partial<BudgetItem> & { name: string; unit: string; qty_per_month: number; unit_price: number }) => {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const clientOrExistingId = item.id && uuidPattern.test(item.id) ? item.id : crypto.randomUUID();
      const normalizedItem = {
        ...item,
        id: clientOrExistingId,
      };

      persistSnapshot((prev) => {
        const idx = item.id
          ? prev.budgetItems.findIndex((i) => i.id === item.id || i.id === clientOrExistingId)
          : -1;
        if (idx >= 0) {
          const next = [...prev.budgetItems];
          next[idx] = { ...next[idx], ...item, id: next[idx].id };
          return { ...prev, budgetItems: next };
        }
        return {
          ...prev,
          budgetItems: [
            ...prev.budgetItems,
            {
              id: clientOrExistingId,
              user_id: prev.userId,
              name: item.name,
              unit: item.unit,
              qty_per_month: item.qty_per_month,
              unit_price: item.unit_price,
              notes: item.notes ?? null,
              is_active: true,
              sort_order: prev.budgetItems.length + 1,
            },
          ],
        };
      });

      const resolvedId =
        snapshotRef.current.budgetItems.find(
          (i) => i.id === item.id || i.id === clientOrExistingId
        )?.id ?? clientOrExistingId;
      const payloadId = uuidPattern.test(resolvedId) ? resolvedId : undefined;

      scheduleDebouncedMutation(
        `budgetItem-${resolvedId}`,
        '/api/ledger',
        'POST',
        {
          type: 'budget_item_upsert',
          item: {
            ...(payloadId ? { id: payloadId } : {}),
            name: normalizedItem.name,
            unit: normalizedItem.unit,
            qty_per_month: normalizedItem.qty_per_month,
            unit_price: normalizedItem.unit_price,
            notes: normalizedItem.notes ?? null,
            sort_order: normalizedItem.sort_order ?? snapshotRef.current.budgetItems.length + 1,
          },
        }
      );

      if (regenDebounceTimerRef.current) clearTimeout(regenDebounceTimerRef.current);
      regenDebounceTimerRef.current = setTimeout(() => {
        void triggerPlanRegeneration('food_ingredients');
      }, 550);
    },
    [persistSnapshot, scheduleDebouncedMutation, triggerPlanRegeneration]
  );

  const deleteBudgetItem = useCallback(
    async (itemId: string) => {
      const curr = snapshotRef.current;
      const removedIndex = curr.budgetItems.findIndex((i) => i.id === itemId);
      const removedItem = removedIndex >= 0 ? curr.budgetItems[removedIndex] : null;

      persistSnapshot((prev) => ({
        ...prev,
        budgetItems: prev.budgetItems.filter((i) => i.id !== itemId),
      }));

      if (removedItem) {
        registerDeleteUndo(
          { id: crypto.randomUUID(), label: `Removed "${removedItem.name}"`, kind: 'budget_item' },
          async () => {
            persistSnapshot((prev) => {
              if (prev.budgetItems.some((i) => i.id === removedItem.id)) return prev;
              const nextItems = [...prev.budgetItems];
              const insertAt = Math.min(Math.max(0, removedIndex), nextItems.length);
              nextItems.splice(insertAt, 0, removedItem);
              return { ...prev, budgetItems: nextItems };
            });
            const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            await dispatchServerMutation('/api/ledger', 'POST', {
              type: 'budget_item_upsert',
              item: {
                ...(uuidPattern.test(removedItem.id) ? { id: removedItem.id } : {}),
                name: removedItem.name,
                unit: removedItem.unit,
                qty_per_month: removedItem.qty_per_month,
                unit_price: removedItem.unit_price,
                notes: removedItem.notes ?? null,
                sort_order: removedItem.sort_order ?? removedIndex + 1,
                is_active: removedItem.is_active,
              },
            });
            void triggerPlanRegeneration('food_ingredients');
          }
        );
      }

      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (uuidPattern.test(itemId)) {
        await dispatchServerMutation('/api/ledger', 'POST', { type: 'budget_item_delete', itemId });
      }
      void triggerPlanRegeneration('food_ingredients');
    },
    [persistSnapshot, dispatchServerMutation, triggerPlanRegeneration, registerDeleteUndo]
  );

  const toggleGearOwned = useCallback(
    async (gearId: string) => {
      persistSnapshot((prev) => ({
        ...prev,
        gearItems: prev.gearItems.map((g) =>
          g.id === gearId ? { ...g, already_have: !g.already_have } : g
        ),
      }));
      await dispatchServerMutation('/api/ledger', 'POST', { type: 'gear_toggle', gearId });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const toggleNotificationSchedule = useCallback(
    async (scheduleId: string, enabled: boolean) => {
      persistSnapshot((prev) => ({
        ...prev,
        notificationSchedules: prev.notificationSchedules.map((s) =>
          s.id === scheduleId ? { ...s, enabled } : s
        ),
      }));
      await dispatchServerMutation('/api/settings', 'POST', {
        type: 'notification_toggle',
        scheduleId,
        enabled,
      });
    },
    [persistSnapshot, dispatchServerMutation]
  );

  const seedDefaultNotificationSchedules = useCallback(async () => {
    const curr = snapshotRef.current;
    const existingTimes = new Set(
      curr.notificationSchedules.map((s) => s.trigger_time.slice(0, 5))
    );
    const missing = DEFAULT_NOTIFICATION_CADENCE.filter(
      (item) => !existingTimes.has(item.trigger_time)
    );
    if (missing.length > 0) {
      persistSnapshot((prev) => ({
        ...prev,
        notificationSchedules: [
          ...prev.notificationSchedules,
          ...missing.map((item) => ({
            id: `ns-${crypto.randomUUID().slice(0, 8)}`,
            user_id: prev.userId,
            ...item,
            enabled: true,
          })),
        ].sort((a, b) => a.trigger_time.localeCompare(b.trigger_time)),
      }));
    }
    if (curr.authenticated) {
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'notification_seed_defaults' }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok && Array.isArray(json.schedules)) {
          persistSnapshot((prev) => ({
            ...prev,
            notificationSchedules: json.schedules,
          }));
        }
      } catch {
        // Handled cleanly on offline/transient error
      }
    }
  }, [persistSnapshot]);

  // Local deterministic execution helper for Confirm-First / Autopilot / Undo
  const applyLocalCoachTool = useCallback(
    (toolName: string, args: Record<string, unknown>, mode: 'confirm_first' | 'autopilot'): AiAuditLogEntry => {
      const curr = snapshotRef.current;
      const beforeSnapshot = {
        biometrics: curr.biometrics[0],
        budgetItems: curr.budgetItems,
        budgetSettings: curr.budgetSettings,
        gearItems: curr.gearItems,
        workoutDays: curr.workoutDays,
        workoutExercises: curr.workoutExercises,
        preferences: curr.preferences,
      };
      let summary = `Executed ${toolName}`;

      if (toolName === 'adjust_nutrition_targets') {
        const kcal = Number(args.daily_calorie_target ?? curr.biometrics[0]?.daily_calorie_target ?? 2850);
        const protein = Number(args.daily_protein_target_g ?? curr.biometrics[0]?.daily_protein_target_g ?? 125);
        summary = `Nutrition targets updated to ${kcal} kcal / ${protein}g protein`;
        persistSnapshot((prev) => {
          const latest = prev.biometrics[0];
          const updatedBio = latest
            ? [{ ...latest, daily_calorie_target: kcal, daily_protein_target_g: protein }, ...prev.biometrics.slice(1)]
            : prev.biometrics;
          const updatedHabits = prev.habits.map((h) =>
            h.habit_type === 'calorie_auto'
              ? { ...h, title: `Surplus ~${kcal.toLocaleString()} kcal`, target_numeric: kcal }
              : h.habit_type === 'protein_auto'
                ? { ...h, title: `Protein ~${protein}g+`, target_numeric: protein }
                : h
          );
          return { ...prev, biometrics: updatedBio, habits: updatedHabits };
        });
      } else if (toolName === 'update_budget_plan') {
        summary = String(args.reason ?? 'Budget swapped to preserve protein per rupee');
        const changes = (args.changes as Array<Record<string, unknown>>) ?? [];
        persistSnapshot((prev) => {
          let nextItems = [...prev.budgetItems];
          for (const ch of changes) {
            if (ch.action === 'update' && ch.name) {
              nextItems = nextItems.map((it) =>
                it.name.toLowerCase().includes(String(ch.name).toLowerCase())
                  ? {
                      ...it,
                      qty_per_month: Number(ch.qty_per_month ?? it.qty_per_month),
                      unit_price: Number(ch.unit_price ?? it.unit_price),
                    }
                  : it
              );
            } else if (ch.action === 'remove' && ch.name) {
              nextItems = nextItems.filter(
                (it) => !it.name.toLowerCase().includes(String(ch.name).toLowerCase())
              );
            } else if (ch.action === 'add' && ch.name) {
              nextItems.push({
                id: crypto.randomUUID(),
                user_id: prev.userId,
                name: String(ch.name),
                unit: String(ch.unit ?? 'kg'),
                qty_per_month: Number(ch.qty_per_month ?? 1),
                unit_price: Number(ch.unit_price ?? 100),
                notes: ch.notes ? String(ch.notes) : null,
                is_active: true,
                sort_order: nextItems.length + 1,
              });
            }
          }
          return { ...prev, budgetItems: nextItems };
        });
      } else if (toolName === 'manage_gear_or_supplement') {
        const name = String(args.name ?? 'Creatine Monohydrate');
        summary = `Promoted ${name} to Must protocol`;
        persistSnapshot((prev) => ({
          ...prev,
          gearItems: prev.gearItems.map((g) =>
            g.name.toLowerCase().includes(name.toLowerCase()) ? { ...g, priority: 'Must' } : g
          ),
        }));
      } else if (toolName === 'log_extra_food') {
        const items = (args.items as ExtraFoodItem[]) ?? [];
        summary = `Logged ${items.map((i) => i.name).join(', ')}`;
        void addExtraFoodLog({
          input_mode: 'voice',
          raw_query: summary,
          items,
          ai_confidence: 'medium',
        });
      } else if (toolName === 'update_biometrics_stat') {
        const weight = args.weight_kg ? Number(args.weight_kg) : curr.biometrics[0]?.weight_kg ?? 61.8;
        summary = `Logged new weight ${weight} kg`;
        const latest = curr.biometrics[0];
        if (latest) {
          void clockBiometrics({
            ...latest,
            weight_kg: weight,
            waist_cm: args.waist_cm ? Number(args.waist_cm) : latest.waist_cm,
            chest_cm: args.chest_cm ? Number(args.chest_cm) : latest.chest_cm,
            arms_cm: args.arms_cm ? Number(args.arms_cm) : latest.arms_cm,
          });
        }
      } else if (toolName === 'update_coach_memory') {
        const note = String(args.memory_note ?? '').trim();
        const memMode = args.mode === 'replace' ? 'replace' : 'append';
        summary = `Updated coach memory (${memMode})`;
        persistSnapshot((prev) => {
          const existing = prev.preferences.coach_memory?.trim() ?? '';
          const nextMemory =
            memMode === 'replace'
              ? note
              : [existing, note].filter(Boolean).join('\n').slice(0, 4000);
          return {
            ...prev,
            preferences: { ...prev.preferences, coach_memory: nextMemory },
          };
        });
      } else if (toolName === 'apply_deload_week') {
        const pct = Math.max(5, Math.min(30, Number(args.reduction_pct ?? 10)));
        const defaultInc = curr.preferences.default_weight_increment_kg || 2.5;
        summary = String(args.reason ?? `Applied -${pct}% deload week across working lifts`);
        persistSnapshot((prev) => ({
          ...prev,
          workoutExercises: prev.workoutExercises.map((ex) => {
            if (ex.current_working_weight_kg <= 0) return ex;
            const inc = resolveOverloadIncrementKg(ex.custom_increment_kg, defaultInc);
            const raw = ex.current_working_weight_kg * (1 - pct / 100);
            let nextWeight = roundTo(Math.round(raw / inc) * inc, 2);
            if (nextWeight <= 0 && ex.current_working_weight_kg >= inc) nextWeight = inc;
            nextWeight = Math.min(ex.current_working_weight_kg, Math.max(0, nextWeight));
            return { ...ex, current_working_weight_kg: nextWeight };
          }),
        }));
      } else if (toolName === 'apply_equipment_plan') {
        const rawDays = (args.days as Array<{
          day_of_week: number;
          session_name: string;
          session_type: 'lifting' | 'athletic' | 'active_rest' | 'full_rest';
          notes?: string | null;
          exercises?: Array<{
            name: string;
            target_sets: number;
            rep_min: number;
            rep_max: number;
            custom_increment_kg?: number | null;
            current_working_weight_kg?: number;
          }>;
        }>) ?? [];
        summary = String(args.coachSummary ?? args.reason ?? `Applied ${rawDays.length}-day equipment-matched split`);
        persistSnapshot((prev) => {
          if (rawDays.length === 0) return prev;
          const nextDays: WorkoutDay[] = rawDays.map((d) => ({
            id: `wd-${d.day_of_week}-${crypto.randomUUID().slice(0, 6)}`,
            user_id: prev.userId,
            day_of_week: d.day_of_week,
            session_name: d.session_name,
            session_type: d.session_type,
            notes: d.notes ?? null,
          }));
          const dayIdByDow = new Map(nextDays.map((d) => [d.day_of_week, d.id]));
          const nextExercises: WorkoutExercise[] = [];
          for (const d of rawDays) {
            const wdId = dayIdByDow.get(d.day_of_week);
            if (!wdId) continue;
            const rawDayEx: WorkoutExercise[] = [];
            (d.exercises ?? []).forEach((ex, idx) => {
              rawDayEx.push({
                id: `ex-${crypto.randomUUID().slice(0, 8)}`,
                user_id: prev.userId,
                workout_day_id: wdId,
                name: ex.name,
                quality: inferExerciseQuality(ex.name),
                target_sets: ex.target_sets ?? 3,
                rep_min: ex.rep_min ?? 8,
                rep_max: ex.rep_max ?? 12,
                rep_unit: 'reps',
                custom_increment_kg: ex.custom_increment_kg ?? null,
                current_working_weight_kg: ex.current_working_weight_kg ?? 0,
                rest_seconds: suggestRestSeconds(ex.name),
                form_cue: null,
                sort_order: idx + 1,
                is_active: true,
              });
            });
            const orderedDayEx = orderExercisesByQuality(rawDayEx);
            nextExercises.push(...orderedDayEx);
            const targetDay = nextDays.find((nd) => nd.id === wdId);
            if (targetDay) {
              const prep = buildSessionPrepAndCooldown(targetDay, orderedDayEx, prev.preferences.weight_unit);
              targetDay.warmup_blocks = prep.warmup;
              targetDay.cooldown_blocks = prep.cooldown;
            }
          }
          return {
            ...prev,
            workoutDays: nextDays,
            workoutExercises: nextExercises,
          };
        });
      } else if (toolName === 'auto_regenerate_plan') {
        const kcal = Number(args.daily_calorie_target ?? curr.biometrics[0]?.daily_calorie_target ?? 2850);
        const pro = Number(args.daily_protein_target_g ?? curr.biometrics[0]?.daily_protein_target_g ?? 125);
        summary = `Applied regenerated plan (${kcal} kcal / ${pro}g protein)`;
        persistSnapshot((prev) => {
          const latest = prev.biometrics[0];
          const updatedBio = latest
            ? [{ ...latest, daily_calorie_target: kcal, daily_protein_target_g: pro }, ...prev.biometrics.slice(1)]
            : prev.biometrics;
          return {
            ...prev,
            biometrics: updatedBio,
            budgetItems: (args.updatedBudgetItems as BudgetItem[] | undefined) ?? prev.budgetItems,
            workoutDays: (args.workoutDays as typeof prev.workoutDays | undefined) ?? prev.workoutDays,
            workoutExercises: (args.workoutExercises as WorkoutExercise[] | undefined) ?? prev.workoutExercises,
          };
        });
      } else if (toolName === 'update_workout_plan') {
        summary = String(args.reason ?? 'Updated workout split via Coach');
        const currSnapshot = snapshotRef.current;
        const evaluated = applyAndValidateWorkoutPlanUpdate({
          userId: currSnapshot.userId,
          currentDays: currSnapshot.workoutDays,
          currentExercises: currSnapshot.workoutExercises,
          args: args as unknown as NormalizedUpdateWorkoutPlanArgs,
          defaultIncrementKg: currSnapshot.preferences.default_weight_increment_kg,
          weightUnit: currSnapshot.preferences.weight_unit,
          sessionLengthMinutes:
            typeof args.session_length_minutes === 'number'
              ? args.session_length_minutes
              : currSnapshot.preferences.training_profile?.session_length_minutes ?? null,
          injuries:
            typeof args.injuries === 'string'
              ? args.injuries
              : currSnapshot.preferences.training_profile?.injuries ?? null,
          expectedTrainingDays:
            typeof args.training_days_per_week === 'number'
              ? args.training_days_per_week
              : null,
        });

        if (!evaluated.validation.valid) {
          throw new Error(evaluated.validation.violations.join('; '));
        }

        const hydratedDays = evaluated.nextDays.map((day) => {
          const dayEx = evaluated.nextExercises.filter(
            (e) => e.workout_day_id === day.id && e.is_active
          );
          const prep = buildSessionPrepAndCooldown(day, dayEx, currSnapshot.preferences.weight_unit);
          return { ...day, warmup_blocks: prep.warmup, cooldown_blocks: prep.cooldown };
        });

        persistSnapshot((prev) => ({
          ...prev,
          workoutDays: hydratedDays,
          workoutExercises: evaluated.nextExercises,
        }));
      }

      const afterSnapshot = {
        biometrics: snapshotRef.current.biometrics[0],
        budgetItems: snapshotRef.current.budgetItems,
        budgetSettings: snapshotRef.current.budgetSettings,
        gearItems: snapshotRef.current.gearItems,
        workoutDays: snapshotRef.current.workoutDays,
        workoutExercises: snapshotRef.current.workoutExercises,
        preferences: snapshotRef.current.preferences,
      };

      const auditEntry: AiAuditLogEntry = {
        id: `audit-${crypto.randomUUID().slice(0, 6)}`,
        user_id: curr.userId,
        tool_name: toolName,
        execution_mode: mode,
        summary,
        payload_args: args,
        before_snapshot: beforeSnapshot,
        after_snapshot: afterSnapshot,
        reverted_at: null,
        created_at: new Date().toISOString(),
      };

      persistSnapshot((prev) => ({
        ...prev,
        aiAuditLog: [auditEntry, ...prev.aiAuditLog],
      }));

      return auditEntry;
    },
    [persistSnapshot, addExtraFoodLog, clockBiometrics]
  );

  const sendCoachPrompt = useCallback(
    async (
      message: string,
      onSentenceOrOptions?:
        | ((sentence: string) => void)
        | {
            onSentence?: (sentence: string) => void;
            images?: ChatAttachedImageInput[];
            retryUserMsgId?: string;
            onAccepted?: () => void;
          }
    ): Promise<boolean> => {
      const trimmed = message.trim();
      if (!trimmed) return false;
      const opts = typeof onSentenceOrOptions === 'object' ? onSentenceOrOptions : undefined;
      const onSentence =
        typeof onSentenceOrOptions === 'function' ? onSentenceOrOptions : opts?.onSentence;
      const images = opts?.images;
      const retryUserMsgId = opts?.retryUserMsgId;

      if (coachInFlightRef.current) return false;

      const dedupeKey = `${trimmed}::${images?.map((i) => i.name).join(',') ?? ''}`;
      const nowMs = Date.now();
      if (
        !retryUserMsgId &&
        coachLastDispatchRef.current &&
        coachLastDispatchRef.current.key === dedupeKey &&
        nowMs - coachLastDispatchRef.current.at < 700
      ) {
        return false;
      }

      if (trimmed.length > 4000) {
        const targetId = retryUserMsgId ?? 'validation';
        setCoachErrorsByMsgId((prev) => ({
          ...prev,
          [targetId]: {
            targetUserMsgId: targetId,
            prompt: trimmed,
            images,
            message: `Prompt is too long (${trimmed.length}/4,000 chars). Shorten it and try again.`,
            code: 'validation',
          },
        }));
        return false;
      }

      const curr = snapshotRef.current;
      const existingRetryMsg = retryUserMsgId
        ? curr.aiMessages.find((m) => m.id === retryUserMsgId && m.role === 'user')
        : undefined;

      const userMsg: AiChatMessage = existingRetryMsg ?? {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: 'user',
        content: trimmed,
        attached_images: images?.map((img) => ({
          name: img.name,
          dataUrl: img.dataUrl,
          sizeKb: img.sizeKb,
        })),
        created_at: new Date().toISOString(),
      };
      const assistantMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;

      opts?.onAccepted?.();
      setCoachErrorsByMsgId((prev) => {
        if (!prev[userMsg.id] && !prev.validation) return prev;
        const next = { ...prev };
        delete next[userMsg.id];
        delete next.validation;
        return next;
      });
      dismissedCoachErrIdsRef.current.delete(userMsg.id);
      coachLastDispatchRef.current = { key: dedupeKey, at: nowMs };

      const priorMessages = existingRetryMsg
        ? curr.aiMessages.slice(0, curr.aiMessages.findIndex((m) => m.id === existingRetryMsg.id))
        : curr.aiMessages;

      const history = priorMessages
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
        .slice(-6)
        .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }));

      const leanContext = buildLeanCoachContext(curr, todayScore, todayNutrition, budgetTotals);

      if (!existingRetryMsg) {
        persistSnapshot((prev) => ({
          ...prev,
          aiMessages: [...prev.aiMessages, userMsg],
        }));
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCoachErrorsByMsgId((prev) => ({
          ...prev,
          [userMsg.id]: {
            targetUserMsgId: userMsg.id,
            prompt: trimmed,
            images,
            message: 'You are offline. Reconnect to the internet and tap Retry.',
            code: 'offline',
          },
        }));
        return false;
      }

      const upsertAssistantMessage = (patch: Partial<AiChatMessage> & { content: string }) => {
        persistSnapshot((prev) => {
          const exists = prev.aiMessages.some((m) => m.id === assistantMsgId);
          if (exists) {
            return {
              ...prev,
              aiMessages: prev.aiMessages.map((m) =>
                m.id === assistantMsgId ? { ...m, ...patch } : m
              ),
            };
          }
          const newAssistantMsg: AiChatMessage = {
            id: assistantMsgId,
            role: 'assistant',
            created_at: new Date().toISOString(),
            ...patch,
          };
          if (existingRetryMsg) {
            const targetIdx = prev.aiMessages.findIndex((m) => m.id === existingRetryMsg.id);
            if (targetIdx >= 0) {
              const nextMsgs = [...prev.aiMessages];
              if (nextMsgs[targetIdx + 1]?.role === 'assistant') {
                nextMsgs[targetIdx + 1] = newAssistantMsg;
              } else {
                nextMsgs.splice(targetIdx + 1, 0, newAssistantMsg);
              }
              return { ...prev, aiMessages: nextMsgs };
            }
          }
          return {
            ...prev,
            aiMessages: [...prev.aiMessages, newAssistantMsg],
          };
        });
      };

      coachInFlightRef.current = true;
      setCoachBusy(true);

      const abortController = new AbortController();
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const resetTimeout = () => {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          timedOut = true;
          abortController.abort();
        }, 45000);
      };
      resetTimeout();

      try {
        const res = await fetch('/api/coach/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortController.signal,
          body: JSON.stringify({
            message: trimmed,
            images: images?.map((img) => ({
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
              label: img.name,
            })),
            history,
            contextSnapshot: leanContext,
            stream: true,
          }),
        });

        resetTimeout();
        const contentType = res.headers.get('content-type') ?? '';
        let finalReply: CoachReplyPayload | null = null;
        let streamedText = '';
        let sentenceBuffer = '';
        let emittedSentenceCount = 0;

        const emitSentence = (sentence: string) => {
          if (!onSentence) return;
          const clean = sentence.trim();
          if (!clean) return;
          emittedSentenceCount += 1;
          onSentence(clean);
        };

        if (contentType.includes('application/json') || !res.body) {
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok) {
            throw new Error(data?.error || `Coach error (HTTP ${res.status})`);
          }
          if (data.data) {
            finalReply = data.data as CoachReplyPayload;
          }
        } else {
          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            const errText = errJson?.error || (await res.text().catch(() => ''));
            throw new Error(errText || `Coach stream failed (HTTP ${res.status})`);
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          const processLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line) return;
            let ev: {
              type?: string;
              text?: string;
              error?: string;
              replyText?: string;
              proposedActions?: ProposedCoachAction[];
              autoAppliedAudits?: AiAuditLogEntry[];
              executedLocalTools?: Array<{ tool_name: string; args: Record<string, unknown> }>;
            };
            try {
              ev = JSON.parse(line);
            } catch {
              return;
            }
            if (ev.type === 'delta' && typeof ev.text === 'string') {
              streamedText += ev.text;
              upsertAssistantMessage({ content: streamedText });
              if (onSentence) {
                sentenceBuffer += ev.text;
                const { sentences, remainder } = extractCompletedSentences(sentenceBuffer);
                sentenceBuffer = remainder;
                for (const s of sentences) {
                  emitSentence(s);
                }
              }
            } else if (ev.type === 'done') {
              if (onSentence && sentenceBuffer.trim()) {
                emitSentence(sentenceBuffer);
                sentenceBuffer = '';
              }
              finalReply = {
                replyText: ev.replyText ?? streamedText,
                proposedActions: ev.proposedActions,
                autoAppliedAudits: ev.autoAppliedAudits,
                executedLocalTools: ev.executedLocalTools,
              };
            } else if (ev.type === 'error') {
              throw new Error(ev.error || 'Coach stream error.');
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            resetTimeout();
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              processLine(line);
            }
          }
          if (buffer.trim()) {
            processLine(buffer);
          }
          if (onSentence && sentenceBuffer.trim()) {
            emitSentence(sentenceBuffer);
            sentenceBuffer = '';
          }
        }

        const replyText = (finalReply?.replyText || streamedText).trim();
        const hasActions = Boolean(
          finalReply?.proposedActions?.length ||
            finalReply?.executedLocalTools?.length ||
            finalReply?.autoAppliedAudits?.length
        );

        if (!replyText && !hasActions) {
          throw new Error('AI Coach returned an empty response. Tap Retry to try again.');
        }

        const finalText =
          replyText ||
          (finalReply?.proposedActions?.length
            ? 'Prepared a Confirm-First plan adjustment card below.'
            : 'Applied plan update directly to your live app tabs (1-click Undo ready).');

        const appliedIds: string[] = [];
        if (
          finalReply?.executedLocalTools?.length &&
          snapshotRef.current.preferences.ai_autonomy_mode === 'autopilot'
        ) {
          for (const t of finalReply.executedLocalTools) {
            if (t.tool_name === 'update_workout_plan' || t.tool_name === 'apply_equipment_plan') {
              continue;
            }
            const entry = applyLocalCoachTool(t.tool_name, t.args, 'autopilot');
            appliedIds.push(entry.id);
          }
        }

        upsertAssistantMessage({
          content: finalText,
          proposed_actions: finalReply?.proposedActions ?? null,
          applied_audit_ids: [
            ...(finalReply?.autoAppliedAudits?.map((a) => a.id) ?? []),
            ...appliedIds,
          ],
        });

        if (finalReply?.autoAppliedAudits?.length) {
          persistSnapshot((prev) => {
            let next: AppSnapshot = {
              ...prev,
              aiAuditLog: [...(finalReply?.autoAppliedAudits ?? []), ...prev.aiAuditLog],
            };
            for (const audit of finalReply?.autoAppliedAudits ?? []) {
              const after = (audit.after_snapshot ?? {}) as Record<string, unknown>;
              if (after.biometrics && typeof after.biometrics === 'object') {
                const bio = after.biometrics as AthleteBiometrics;
                next = {
                  ...next,
                  biometrics: [bio, ...next.biometrics.slice(1)],
                  habits: next.habits.map((h) =>
                    h.habit_type === 'calorie_auto'
                      ? { ...h, title: `Surplus ~${bio.daily_calorie_target.toLocaleString()} kcal`, target_numeric: bio.daily_calorie_target }
                      : h.habit_type === 'protein_auto'
                        ? { ...h, title: `Protein ~${bio.daily_protein_target_g}g+`, target_numeric: bio.daily_protein_target_g }
                        : h
                  ),
                };
              }
              if (Array.isArray(after.budgetItems)) {
                next = { ...next, budgetItems: after.budgetItems as BudgetItem[] };
              }
              if (Array.isArray(after.gearItems)) {
                next = { ...next, gearItems: after.gearItems as typeof next.gearItems };
              }
              if (typeof after.coach_memory === 'string') {
                next = { ...next, preferences: { ...next.preferences, coach_memory: after.coach_memory } };
              }
              if (after.extraFoodLog && typeof after.extraFoodLog === 'object') {
                next = {
                  ...next,
                  extraFoodLogs: [after.extraFoodLog as typeof next.extraFoodLogs[number], ...next.extraFoodLogs],
                };
              }
              const afterEx = Array.isArray(after.workout_exercises)
                ? (after.workout_exercises as WorkoutExercise[])
                : Array.isArray(after.workoutExercises)
                  ? (after.workoutExercises as WorkoutExercise[])
                  : null;
              const afterDays = Array.isArray(after.workout_days)
                ? (after.workout_days as WorkoutDay[])
                : Array.isArray(after.workoutDays)
                  ? (after.workoutDays as WorkoutDay[])
                  : null;
              if (afterEx) {
                const hydratedEx = orderExercisesByQuality(
                  afterEx.map((ex) => ({ ...ex, quality: ex.quality ?? inferExerciseQuality(ex.name) }))
                );
                const baseDays = afterDays ?? next.workoutDays;
                const hydratedDays = baseDays.map((d) => {
                  const dEx = hydratedEx.filter((ex) => ex.workout_day_id === d.id && ex.is_active);
                  const prep = buildSessionPrepAndCooldown(d, dEx, next.preferences.weight_unit);
                  return { ...d, warmup_blocks: prep.warmup, cooldown_blocks: prep.cooldown };
                });
                next = { ...next, workoutDays: hydratedDays, workoutExercises: hydratedEx };
              }
            }
            return next;
          });
        }

        if (onSentence) {
          if (emittedSentenceCount === 0) {
            emitSentence(finalText);
          }
        } else {
          void playCoachVoiceReply(finalText, snapshotRef.current.preferences);
        }
        return true;
      } catch (err) {
        persistSnapshot((prev) => ({
          ...prev,
          aiMessages: prev.aiMessages.filter((m) => m.id !== assistantMsgId),
        }));

        const rawMsg = err instanceof Error ? err.message : '';
        let code: CoachErrorState['code'] = 'server';
        let errMessage = rawMsg || 'Coach connection interrupted. Tap Retry to try again.';

        if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
          code = 'timeout';
          errMessage = 'AI Coach timed out waiting for a response. Tap Retry to resend.';
        } else if (
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          /failed to fetch|networkerror|network/i.test(rawMsg)
        ) {
          code = 'offline';
          errMessage = 'Network connection lost. Check your connection and tap Retry.';
        } else if (/429|rate limit|hourly/i.test(rawMsg)) {
          code = 'rate_limit';
        } else if (/empty response/i.test(rawMsg)) {
          code = 'empty';
        }

        setCoachErrorsByMsgId((prev) => ({
          ...prev,
          [userMsg.id]: {
            targetUserMsgId: userMsg.id,
            prompt: trimmed,
            images,
            message: errMessage,
            code,
          },
        }));
        return false;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        coachInFlightRef.current = false;
        setCoachBusy(false);
      }
    },
    [persistSnapshot, todayScore, todayNutrition, budgetTotals, applyLocalCoachTool]
  );

  const retryCoachPrompt = useCallback(
    async (override?: { userMsgId?: string; prompt?: string }) => {
      const errorEntries = Object.values(coachErrorsRef.current);
      const targetErr = override?.userMsgId
        ? coachErrorsRef.current[override.userMsgId]
        : errorEntries[errorEntries.length - 1];
      const targetId = override?.userMsgId ?? targetErr?.targetUserMsgId;
      const targetMsg = targetId
        ? snapshotRef.current.aiMessages.find((m) => m.id === targetId && m.role === 'user')
        : undefined;
      const promptText = override?.prompt ?? targetErr?.prompt ?? targetMsg?.content ?? '';
      if (!promptText.trim()) return;
      await sendCoachPrompt(promptText, {
        images: targetErr?.images,
        retryUserMsgId: targetMsg?.id,
      });
    },
    [sendCoachPrompt]
  );

  const dismissCoachError = useCallback((targetUserMsgId?: string) => {
    setCoachErrorsByMsgId((prev) => {
      if (targetUserMsgId) {
        dismissedCoachErrIdsRef.current.add(targetUserMsgId);
        if (!prev[targetUserMsgId]) return prev;
        const next = { ...prev };
        delete next[targetUserMsgId];
        return next;
      }
      for (const id of Object.keys(prev)) {
        dismissedCoachErrIdsRef.current.add(id);
      }
      return {};
    });
  }, []);

  useEffect(() => {
    if (loading || coachBusy || coachInFlightRef.current) return;
    const msgs = snapshot.aiMessages;
    const missingErrors: Record<string, CoachErrorState> = {};
    for (let i = 0; i < msgs.length; i += 1) {
      const msg = msgs[i];
      if (msg.role !== 'user') continue;
      const next = msgs[i + 1];
      const hasReply = next?.role === 'assistant';
      if (
        !hasReply &&
        !dismissedCoachErrIdsRef.current.has(msg.id) &&
        !coachErrorsRef.current[msg.id]
      ) {
        missingErrors[msg.id] = {
          targetUserMsgId: msg.id,
          prompt: msg.content,
          message: 'Previous request was interrupted before a reply arrived. Tap Retry to resend.',
          code: 'interrupted',
        };
      }
    }
    if (Object.keys(missingErrors).length > 0) {
      setCoachErrorsByMsgId((prev) => ({ ...prev, ...missingErrors }));
    }
  }, [loading, coachBusy, snapshot.aiMessages]);

  const confirmCoachAction = useCallback(
    async (messageId: string, action: ProposedCoachAction) => {
      let auditEntry: AiAuditLogEntry;
      try {
        auditEntry = applyLocalCoachTool(action.tool_name, action.args, 'confirm_first');
      } catch (validationErr) {
        setCoachErrorsByMsgId((prev) => ({
          ...prev,
          [messageId]: {
            targetUserMsgId: messageId,
            prompt: '',
            message:
              validationErr instanceof Error
                ? `Plan rejected before saving: ${validationErr.message}`
                : 'Plan failed validation rules and was not saved.',
            code: 'validation',
          },
        }));
        return;
      }

      persistSnapshot((prev) => ({
        ...prev,
        aiMessages: prev.aiMessages.map((m) =>
          m.id === messageId
            ? {
                ...m,
                proposed_actions: (m.proposed_actions ?? []).filter(
                  (a) => a.proposal_id !== action.proposal_id
                ),
                applied_audit_ids: [...(m.applied_audit_ids ?? []), auditEntry.id],
              }
            : m
        ),
      }));
      if (snapshotRef.current.authenticated) {
        const res = await fetch(`/api/coach/actions/${action.proposal_id}/confirm`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action),
        }).catch(() => null);
        const json = res ? await res.json().catch(() => null) : null;
        if (!res?.ok || !json?.ok) {
          // Never keep an invalid plan if server rejects confirmation
          const beforeSnap = auditEntry.before_snapshot as {
            workoutDays?: WorkoutDay[];
            workoutExercises?: WorkoutExercise[];
          };
          persistSnapshot((prev) => ({
            ...prev,
            workoutDays: beforeSnap.workoutDays ?? prev.workoutDays,
            workoutExercises: beforeSnap.workoutExercises ?? prev.workoutExercises,
            aiAuditLog: prev.aiAuditLog.filter((a) => a.id !== auditEntry.id),
            aiMessages: prev.aiMessages.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    applied_audit_ids: (m.applied_audit_ids ?? []).filter((id) => id !== auditEntry.id),
                  }
                : m
            ),
          }));
          setCoachErrorsByMsgId((prev) => ({
            ...prev,
            [messageId]: {
              targetUserMsgId: messageId,
              prompt: '',
              message: json?.error || 'Server rejected invalid plan change. Previous plan preserved.',
              code: 'validation',
            },
          }));
          return;
        }
        if (json.data) {
          const realAudit = json.data as AiAuditLogEntry;
          const after = (realAudit.after_snapshot ?? {}) as Record<string, unknown>;
          persistSnapshot((prev) => {
            let next: AppSnapshot = {
              ...prev,
              aiMessages: prev.aiMessages.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      applied_audit_ids: (m.applied_audit_ids ?? []).map((id) =>
                        id === auditEntry.id ? realAudit.id : id
                      ),
                    }
                  : m
              ),
              aiAuditLog: prev.aiAuditLog.map((a) => (a.id === auditEntry.id ? realAudit : a)),
            };
            if (Array.isArray(after.budgetItems)) {
              next = { ...next, budgetItems: after.budgetItems as BudgetItem[] };
            }
            const afterEx = Array.isArray(after.workout_exercises)
              ? (after.workout_exercises as WorkoutExercise[])
              : Array.isArray(after.workoutExercises)
                ? (after.workoutExercises as WorkoutExercise[])
                : null;
            const afterDays = Array.isArray(after.workout_days)
              ? (after.workout_days as WorkoutDay[])
              : Array.isArray(after.workoutDays)
                ? (after.workoutDays as WorkoutDay[])
                : null;
            if (afterEx) {
              const hydratedEx = orderExercisesByQuality(
                afterEx.map((ex) => ({ ...ex, quality: ex.quality ?? inferExerciseQuality(ex.name) }))
              );
              const baseDays = afterDays ?? next.workoutDays;
              const hydratedDays = baseDays.map((d) => {
                const dEx = hydratedEx.filter((ex) => ex.workout_day_id === d.id && ex.is_active);
                const prep = buildSessionPrepAndCooldown(d, dEx, next.preferences.weight_unit);
                return { ...d, warmup_blocks: prep.warmup, cooldown_blocks: prep.cooldown };
              });
              next = { ...next, workoutDays: hydratedDays, workoutExercises: hydratedEx };
            }
            return next;
          });
        }
      }
    },
    [applyLocalCoachTool, persistSnapshot]
  );

  const dismissCoachAction = useCallback(
    (messageId: string, proposalId: string) => {
      persistSnapshot((prev) => ({
        ...prev,
        aiMessages: prev.aiMessages.map((m) =>
          m.id === messageId
            ? {
                ...m,
                proposed_actions: (m.proposed_actions ?? []).filter(
                  (a) => a.proposal_id !== proposalId
                ),
              }
            : m
        ),
      }));
    },
    [persistSnapshot]
  );

  const undoCoachAudit = useCallback(
    async (auditId: string) => {
      const entry = snapshotRef.current.aiAuditLog.find((a) => a.id === auditId);
      if (!entry || entry.reverted_at) return;

      const snap = entry.before_snapshot as {
        biometrics?: AthleteBiometrics;
        budgetItems?: BudgetItem[];
        budgetSettings?: BudgetSettings;
        gearItems?: typeof snapshotRef.current.gearItems;
        workoutDays?: typeof snapshotRef.current.workoutDays;
        workoutExercises?: WorkoutExercise[];
        preferences?: UserPreferences;
      };

      persistSnapshot((prev) => ({
        ...prev,
        biometrics: snap.biometrics
          ? [snap.biometrics, ...prev.biometrics.slice(1)]
          : prev.biometrics,
        budgetItems: snap.budgetItems ?? prev.budgetItems,
        budgetSettings: snap.budgetSettings ?? prev.budgetSettings,
        gearItems: snap.gearItems ?? prev.gearItems,
        workoutDays: snap.workoutDays ?? prev.workoutDays,
        workoutExercises: snap.workoutExercises ?? prev.workoutExercises,
        preferences: snap.preferences
          ? { ...prev.preferences, coach_memory: snap.preferences.coach_memory }
          : prev.preferences,
        aiAuditLog: prev.aiAuditLog.map((a) =>
          a.id === auditId ? { ...a, reverted_at: new Date().toISOString() } : a
        ),
      }));

      if (snapshotRef.current.authenticated) {
        await fetch(`/api/coach/actions/${auditId}/undo`, { method: 'POST' }).catch(() => {});
        if (
          entry.tool_name === 'update_workout_plan' ||
          entry.tool_name === 'apply_equipment_plan' ||
          entry.tool_name === 'apply_deload_week' ||
          entry.tool_name === 'auto_regenerate_plan'
        ) {
          await runBootstrap();
        }
      }
      setLastAutoRegenNotice((prev) => (prev?.auditId === auditId ? null : prev));
    },
    [persistSnapshot, runBootstrap]
  );

  const completeTour = useCallback(async () => {
    setTourOpen(false);
    const uid = snapshotRef.current.userId;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`leanbulk_tour_seen_${uid}`, 'true');
    }
    persistSnapshot((prev) => ({ ...prev, tourCompleted: true }));
    await dispatchServerMutation('/api/settings', 'POST', {
      type: 'tour_completed',
      completed: true,
    });
  }, [persistSnapshot, dispatchServerMutation]);

  const replayTour = useCallback(() => {
    setTourOpen(true);
  }, []);

  const closeLevelUpModal = useCallback(
    () => setCelebrations((prev) => ({ ...prev, levelUpModalOpen: false })),
    []
  );
  const openLevelUpPreview = useCallback(
    () =>
      setCelebrations((prev) => ({
        ...prev,
        levelUpTier: athleteTier.current,
        levelUpModalOpen: true,
      })),
    [athleteTier.current]
  );

  const value = useMemo<AppDataContextValue>(
    () => ({
      snapshot,
      loading,
      syncError,
      mutationNotice,
      dismissMutationNotice,
      lastDeletedUndo,
      triggerDeleteUndo,
      dismissDeleteUndo,
      retryBootstrap: async () => {
        await flushPendingDebouncedMutations(false);
        mutatedKeysRef.current.clear();
        await runBootstrap();
      },
      refreshBootstrap: async () => {
        await flushPendingDebouncedMutations(false);
        mutatedKeysRef.current.clear();
        await runBootstrap();
      },
      tourOpen,
      completeTour,
      replayTour,
      offlineQueueCount,
      isOnline,
      coachOpen,
      setCoachOpen,
      foodModalOpen,
      setFoodModalOpen,
      celebrations,
      closeLevelUpModal,
      openLevelUpPreview,
      todayScore,
      totalCumulativeXp,
      athleteTier,
      todayNutrition,
      budgetTotals,
      toggleHabit,
      addWater,
      setEnergyRating,
      setDailyNote,
      upsertHabit,
      removeHabit,
      updatePreferences,
      updateExerciseConfig,
      logWorkoutSet,
      unlogWorkoutSet,
      todayWorkoutSession,
      swapWorkoutExercise,
      applyDeloadWeek,
      finishWorkoutSession,
      toggleMealBlock,
      addMealBlock,
      addExtraFoodLog,
      deleteExtraFoodLog,
      clockBiometrics,
      logWeeklyWeighIn,
      uploadProgressSnapshot,
      deleteProgressSnapshot,
      lastAutoRegenNotice,
      dismissAutoRegenNotice,
      triggerPlanRegeneration,
      updateBudgetSettings,
      upsertBudgetItem,
      deleteBudgetItem,
      toggleGearOwned,
      toggleNotificationSchedule,
      seedDefaultNotificationSchedules,
      sendCoachPrompt,
      sendCoachMessage: sendCoachPrompt,
      retryCoachPrompt,
      dismissCoachError,
      coachErrorsByMsgId,
      confirmCoachAction,
      dismissCoachAction,
      undoCoachAudit,
      coachBusy,
    }),
    [
      snapshot,
      loading,
      syncError,
      mutationNotice,
      dismissMutationNotice,
      lastDeletedUndo,
      triggerDeleteUndo,
      dismissDeleteUndo,
      runBootstrap,
      flushPendingDebouncedMutations,
      tourOpen,
      completeTour,
      replayTour,
      offlineQueueCount,
      isOnline,
      coachOpen,
      foodModalOpen,
      celebrations,
      closeLevelUpModal,
      openLevelUpPreview,
      todayScore,
      totalCumulativeXp,
      athleteTier,
      todayNutrition,
      budgetTotals,
      toggleHabit,
      addWater,
      setEnergyRating,
      setDailyNote,
      upsertHabit,
      removeHabit,
      updatePreferences,
      updateExerciseConfig,
      logWorkoutSet,
      unlogWorkoutSet,
      todayWorkoutSession,
      swapWorkoutExercise,
      applyDeloadWeek,
      finishWorkoutSession,
      toggleMealBlock,
      addMealBlock,
      addExtraFoodLog,
      deleteExtraFoodLog,
      clockBiometrics,
      logWeeklyWeighIn,
      uploadProgressSnapshot,
      deleteProgressSnapshot,
      lastAutoRegenNotice,
      dismissAutoRegenNotice,
      triggerPlanRegeneration,
      updateBudgetSettings,
      upsertBudgetItem,
      deleteBudgetItem,
      toggleGearOwned,
      toggleNotificationSchedule,
      seedDefaultNotificationSchedules,
      sendCoachPrompt,
      retryCoachPrompt,
      dismissCoachError,
      coachErrorsByMsgId,
      confirmCoachAction,
      dismissCoachAction,
      undoCoachAudit,
      coachBusy,
    ]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData() {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used inside AppDataProvider.');
  return ctx;
}
