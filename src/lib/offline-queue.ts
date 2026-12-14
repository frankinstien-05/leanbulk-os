import { openDB, type IDBPDatabase } from 'idb';

export interface QueuedMutation {
  id: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body: Record<string, unknown>;
  createdAt: number;
}

const DB_NAME = 'leanbulk-os-offline';
const STORE_MUTATIONS = 'mutation_queue';
const STORE_SNAPSHOT = 'state_snapshot';

let dbPromise: Promise<IDBPDatabase> | null = null;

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
  await db.put(STORE_MUTATIONS, { ...mutation, createdAt: Date.now() });
  return await db.count(STORE_MUTATIONS);
}

export async function getQueuedCount(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  return await db.count(STORE_MUTATIONS);
}

export async function flushMutationQueue(): Promise<{ flushed: number; remaining: number }> {
  const db = await getDb();
  if (!db) return { flushed: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { flushed: 0, remaining: await db.count(STORE_MUTATIONS) };
  }

  const all = (await db.getAll(STORE_MUTATIONS)) as QueuedMutation[];
  all.sort((a, b) => a.createdAt - b.createdAt);

  let flushed = 0;
  for (const item of all) {
    try {
      const res = await fetch(item.endpoint, {
        method: item.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.body),
      });
      if (res.ok || res.status === 400 || res.status === 404) {
        await db.delete(STORE_MUTATIONS, item.id);
        flushed += 1;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  const remaining = await db.count(STORE_MUTATIONS);
  return { flushed, remaining };
}

export async function saveLocalSnapshot<T>(key: string, data: T): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.put(STORE_SNAPSHOT, data, key);
}

export async function loadLocalSnapshot<T>(key: string): Promise<T | null> {
  const db = await getDb();
  if (!db) return null;
  return ((await db.get(STORE_SNAPSHOT, key)) as T | undefined) ?? null;
}
