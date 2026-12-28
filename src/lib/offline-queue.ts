import { openDB, type IDBPDatabase } from 'idb';
import type { WorkoutDateSessionLog, WorkoutWeeklyLogStore } from './workout-logs';

export interface QueuedMutation {
  id: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body: Record<string, unknown>;
  createdAt: number;
}

export interface WorkoutDraftSet {
  weightKg: number;
  reps: number;
  rpe: string;
  done: boolean;
}

export interface WorkoutDraftState {
  date: string;
  userId?: string;
  selectedDow?: number;
  setsByEx: Record<string, { sig: string; sets: WorkoutDraftSet[] }>;
  checkedPrepIds: Record<string, boolean>;
  acceptedPrEx: Record<string, number>;
  finishedSession: {
    sessionName: string;
    overloadCount: number;
    finishedAt: string;
  } | null;
  updatedAt: number;
}

const DB_NAME = 'leanbulk-os-offline';
const STORE_MUTATIONS = 'mutation_queue';
const STORE_SNAPSHOT = 'state_snapshot';
const WORKOUT_DRAFT_KEY = 'leanbulk_workout_draft_v1';

function getWorkoutDraftStorageKey(userId?: string): string {
  return `${WORKOUT_DRAFT_KEY}_${userId || 'local-athlete-a'}`;
}

let dbPromise: Promise<IDBPDatabase> | null = null;
let flushInFlight: Promise<{ flushed: number; remaining: number }> | null = null;

function notifyQueueUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('lbos-queue-updated'));
  }
}

function getDb(): Promise<IDBPDatabase> | null {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_MUTATIONS)) {
          db.createObjectStore(STORE_MUTATIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SNAPSHOT)) {
          db.createObjectStore(STORE_SNAPSHOT);
        }
      },
    });
  }
  return dbPromise;
}

export async function enqueueMutation(mutation: Omit<QueuedMutation, 'createdAt'>): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const bodyWithId =
    mutation.body && typeof mutation.body === 'object' && !('clientMutationId' in mutation.body)
      ? { ...mutation.body, clientMutationId: mutation.id }
      : mutation.body;
  await db.put(STORE_MUTATIONS, { ...mutation, body: bodyWithId, createdAt: Date.now() });
  const count = await db.count(STORE_MUTATIONS);
  notifyQueueUpdated();
  return count;
}

export async function getQueuedCount(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  return await db.count(STORE_MUTATIONS);
}

async function runFlushPass(): Promise<{ flushed: number; remaining: number }> {
  const db = await getDb();
  if (!db) return { flushed: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { flushed: 0, remaining: await db.count(STORE_MUTATIONS) };
  }

  let totalFlushed = 0;
  // Loop in case new mutations are enqueued while earlier ones are flushing
  for (let pass = 0; pass < 3; pass += 1) {
    const all = (await db.getAll(STORE_MUTATIONS)) as QueuedMutation[];
    if (all.length === 0) break;
    all.sort((a, b) => a.createdAt - b.createdAt);

    let passFlushed = 0;
    let blocked = false;
    for (const item of all) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        blocked = true;
        break;
      }
      try {
        const bodyPayload =
          item.body && typeof item.body === 'object' && !('clientMutationId' in item.body)
            ? { ...item.body, clientMutationId: item.id }
            : item.body;
        const res = await fetch(item.endpoint, {
          method: item.method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        if (res.ok || res.status === 400 || res.status === 404 || res.status === 409) {
          await db.delete(STORE_MUTATIONS, item.id);
          passFlushed += 1;
          totalFlushed += 1;
          notifyQueueUpdated();
        } else {
          blocked = true;
          break;
        }
      } catch {
        blocked = true;
        break;
      }
    }
    if (blocked || passFlushed === 0) break;
  }

  const remaining = await db.count(STORE_MUTATIONS);
  if (totalFlushed > 0) {
    notifyQueueUpdated();
  }
  return { flushed: totalFlushed, remaining };
}

export async function flushMutationQueue(): Promise<{ flushed: number; remaining: number }> {
  if (flushInFlight) {
    return flushInFlight;
  }
  flushInFlight = runFlushPass().finally(() => {
    flushInFlight = null;
  });
  return flushInFlight;
}

export async function saveLocalSnapshot<T>(key: string, data: T): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${key}_ls`, JSON.stringify(data));
    } catch {
      // Ignore localStorage quota overflow
    }
  }
  const db = await getDb();
  if (!db) return;
  await db.put(STORE_SNAPSHOT, data, key);
}

export function loadLocalSnapshotSync<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${key}_ls`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function loadLocalSnapshot<T>(key: string): Promise<T | null> {
  const db = await getDb();
  const idbVal = db ? (((await db.get(STORE_SNAPSHOT, key)) as T | undefined) ?? null) : null;
  if (idbVal) return idbVal;
  return loadLocalSnapshotSync<T>(key);
}

const WEEKLY_LOG_STORE_PREFIX = 'leanbulk_workout_logs_v2';
let weeklyLogIdbWriteChain: Promise<void> = Promise.resolve();

function getWeeklyLogStorageKey(userId?: string): string {
  return `${WEEKLY_LOG_STORE_PREFIX}_${userId || 'local-athlete-a'}`;
}

export function loadWorkoutWeeklyLogStoreSync(userId?: string): WorkoutWeeklyLogStore {
  const effectiveUserId = userId || 'local-athlete-a';
  const empty: WorkoutWeeklyLogStore = { userId: effectiveUserId, sessionsByDate: {} };
  if (typeof window === 'undefined') return empty;
  const scopedKey = getWeeklyLogStorageKey(effectiveUserId);
  try {
    const raw = window.localStorage.getItem(scopedKey);
    if (raw) {
      const parsed = JSON.parse(raw) as WorkoutWeeklyLogStore;
      if (parsed && parsed.sessionsByDate && (!parsed.userId || parsed.userId === effectiveUserId)) {
        return { ...empty, ...parsed, userId: effectiveUserId };
      }
    }
    // Migrate legacy single-day draft into sessionsByDate if present
    const legacyKey = getWorkoutDraftStorageKey(effectiveUserId);
    const legacyRaw = window.localStorage.getItem(legacyKey);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as WorkoutDraftState;
      if (legacy && legacy.date && (!legacy.userId || legacy.userId === effectiveUserId)) {
        const migratedSets: WorkoutDateSessionLog['exerciseSets'] = {};
        for (const [exId, entry] of Object.entries(legacy.setsByEx ?? {})) {
          migratedSets[exId] = {
            name: (entry.sig ?? '').split('|')[0] || '',
            targetSets: (entry.sets ?? []).length,
            sets: (entry.sets ?? []).map((s, idx) => ({
              setNumber: idx + 1,
              weightKg: Number(s.weightKg ?? 0),
              reps: Number(s.reps ?? 0),
              rpe: String(s.rpe || '8'),
              done: Boolean(s.done),
              updatedAt: legacy.updatedAt || Date.now(),
            })),
          };
        }
        return {
          userId: effectiveUserId,
          selectedDow: legacy.selectedDow,
          sessionsByDate: {
            [legacy.date]: {
              date: legacy.date,
              exerciseSets: migratedSets,
              checkedPrepIds: legacy.checkedPrepIds ?? {},
              acceptedPrEx: legacy.acceptedPrEx ?? {},
              finishedSession: legacy.finishedSession ?? null,
              updatedAt: legacy.updatedAt || Date.now(),
            },
          },
        };
      }
    }
  } catch {
    // Ignore storage parse error
  }
  return empty;
}

export async function loadWorkoutWeeklyLogStore(userId?: string): Promise<WorkoutWeeklyLogStore> {
  const effectiveUserId = userId || 'local-athlete-a';
  const syncStore = loadWorkoutWeeklyLogStoreSync(effectiveUserId);
  const scopedKey = getWeeklyLogStorageKey(effectiveUserId);
  const db = await getDb();
  const idbStore = db
    ? (((await db.get(STORE_SNAPSHOT, scopedKey)) as WorkoutWeeklyLogStore | undefined) ?? null)
    : null;

  if (!idbStore || !idbStore.sessionsByDate) {
    return syncStore;
  }

  // Merge per-date keeping newest updatedAt for each calendar date so nothing is ever lost
  const mergedDates: Record<string, WorkoutDateSessionLog> = { ...idbStore.sessionsByDate };
  for (const [dateKey, session] of Object.entries(syncStore.sessionsByDate)) {
    const existing = mergedDates[dateKey];
    if (!existing || (session.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      mergedDates[dateKey] = session;
    }
  }
  return {
    userId: effectiveUserId,
    selectedDow: syncStore.selectedDow ?? idbStore.selectedDow,
    selectedDowDate: syncStore.selectedDowDate ?? idbStore.selectedDowDate,
    sessionsByDate: mergedDates,
  };
}

export async function saveWorkoutDateSession(
  userId: string,
  dateSession: WorkoutDateSessionLog,
  selectedDow?: number,
  selectedDowDate?: string
): Promise<WorkoutWeeklyLogStore> {
  const effectiveUserId = userId || 'local-athlete-a';
  const curr = loadWorkoutWeeklyLogStoreSync(effectiveUserId);
  const nextStore: WorkoutWeeklyLogStore = {
    userId: effectiveUserId,
    selectedDow: selectedDow ?? curr.selectedDow,
    selectedDowDate: selectedDowDate ?? curr.selectedDowDate,
    sessionsByDate: {
      ...curr.sessionsByDate,
      [dateSession.date]: dateSession,
    },
  };
  const scopedKey = getWeeklyLogStorageKey(effectiveUserId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(scopedKey, JSON.stringify(nextStore));
    } catch {
      // Ignore quota errors
    }
  }
  weeklyLogIdbWriteChain = weeklyLogIdbWriteChain
    .catch(() => undefined)
    .then(async () => {
      const db = await getDb();
      if (!db) return;
      const existing = (await db.get(STORE_SNAPSHOT, scopedKey)) as WorkoutWeeklyLogStore | undefined;
      const mergedDates: Record<string, WorkoutDateSessionLog> = {
        ...(existing?.sessionsByDate ?? {}),
      };
      for (const [dKey, sVal] of Object.entries(nextStore.sessionsByDate)) {
        const prevVal = mergedDates[dKey];
        if (!prevVal || (sVal.updatedAt ?? 0) >= (prevVal.updatedAt ?? 0)) {
          mergedDates[dKey] = sVal;
        }
      }
      await db.put(
        STORE_SNAPSHOT,
        {
          userId: effectiveUserId,
          selectedDow: nextStore.selectedDow,
          selectedDowDate: nextStore.selectedDowDate,
          sessionsByDate: mergedDates,
        },
        scopedKey
      );
    });
  await weeklyLogIdbWriteChain;
  return nextStore;
}

export async function saveWorkoutDraftState(state: WorkoutDraftState, userId?: string): Promise<void> {
  const effectiveUserId = userId ?? state.userId ?? 'local-athlete-a';
  const payload: WorkoutDraftState = { ...state, userId: effectiveUserId };
  const scopedKey = getWorkoutDraftStorageKey(effectiveUserId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(scopedKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }
  const db = await getDb();
  if (db) {
    await db.put(STORE_SNAPSHOT, payload, scopedKey);
  }
}

export function loadWorkoutDraftStateSync(
  todayDate: string,
  userId?: string
): WorkoutDraftState | null {
  if (typeof window === 'undefined') return null;
  const effectiveUserId = userId || 'local-athlete-a';
  const scopedKey = getWorkoutDraftStorageKey(effectiveUserId);
  try {
    const raw =
      window.localStorage.getItem(scopedKey) ??
      (effectiveUserId === 'local-athlete-a' ? window.localStorage.getItem(WORKOUT_DRAFT_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkoutDraftState;
    if (parsed && parsed.date === todayDate && (!parsed.userId || parsed.userId === effectiveUserId)) {
      return parsed;
    }
  } catch {
    // Ignore invalid localStorage payload
  }
  return null;
}

export async function loadWorkoutDraftState(
  todayDate: string,
  userId?: string
): Promise<WorkoutDraftState | null> {
  const effectiveUserId = userId || 'local-athlete-a';
  const scopedKey = getWorkoutDraftStorageKey(effectiveUserId);
  const lsDraft = loadWorkoutDraftStateSync(todayDate, effectiveUserId);

  const scopedIdb = await loadLocalSnapshot<WorkoutDraftState>(scopedKey);
  const legacyIdb =
    !scopedIdb && effectiveUserId === 'local-athlete-a'
      ? await loadLocalSnapshot<WorkoutDraftState>(WORKOUT_DRAFT_KEY)
      : null;
  const idbDraft = scopedIdb ?? legacyIdb;
  const validIdb =
    idbDraft && idbDraft.date === todayDate && (!idbDraft.userId || idbDraft.userId === effectiveUserId)
      ? idbDraft
      : null;

  if (lsDraft && validIdb) {
    return lsDraft.updatedAt >= validIdb.updatedAt ? lsDraft : validIdb;
  }
  return lsDraft ?? validIdb;
}
