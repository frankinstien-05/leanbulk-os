'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { MotionButton } from '@/components/motion/MotionButton';
import { flushMutationQueue, getQueuedCount } from '@/lib/offline-queue';

interface OfflineSyncPillProps {
  providerQueueCount?: number;
  providerIsOnline?: boolean;
  onFlushed?: () => void | Promise<void>;
}

export function OfflineSyncPill({
  providerQueueCount,
  providerIsOnline,
  onFlushed,
}: OfflineSyncPillProps) {
  const [queuedCount, setQueuedCount] = useState<number>(providerQueueCount ?? 0);
  const [isOnline, setIsOnline] = useState<boolean>(providerIsOnline ?? true);
  const [syncing, setSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);

  const refreshQueueCount = useCallback(async () => {
    try {
      const count = await getQueuedCount();
      setQueuedCount(count);
    } catch {
      // IndexedDB unavailable in restricted mode
    }
  }, []);

  useEffect(() => {
    if (typeof providerQueueCount === 'number') {
      setQueuedCount(providerQueueCount);
      void refreshQueueCount();
    }
  }, [providerQueueCount, refreshQueueCount]);

  useEffect(() => {
    if (typeof providerIsOnline === 'boolean') {
      setIsOnline(providerIsOnline);
    }
  }, [providerIsOnline]);

  const handleSyncNow = useCallback(async () => {
    if (syncing || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    setSyncing(true);
    try {
      const { remaining } = await flushMutationQueue();
      setQueuedCount(remaining);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('lbos-queue-updated'));
      }
      await Promise.resolve(onFlushed?.());
      setJustSynced(true);
      setTimeout(() => setJustSynced(false), 1800);
    } finally {
      setSyncing(false);
    }
  }, [onFlushed, syncing]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);
    void refreshQueueCount();

    const onOnline = () => {
      setIsOnline(true);
      void refreshQueueCount();
    };
    const onOffline = () => {
      setIsOnline(false);
      void refreshQueueCount();
    };
    const onStorageOrQueue = () => {
      void refreshQueueCount();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('storage', onStorageOrQueue);
    window.addEventListener('focus', onStorageOrQueue);
    window.addEventListener('lbos-queue-updated', onStorageOrQueue);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('storage', onStorageOrQueue);
      window.removeEventListener('focus', onStorageOrQueue);
      window.removeEventListener('lbos-queue-updated', onStorageOrQueue);
    };
  }, [refreshQueueCount]);

  const effectiveCount = queuedCount;

  if (isOnline && effectiveCount > 0) {
    return (
      <MotionButton
        type="button"
        onClick={() => void handleSyncNow()}
        disabled={syncing}
        data-testid="offline-sync-pill"
        title={`${effectiveCount} offline change(s) pending — tap to flush now`}
        className="tactile-keycap min-h-[44px] md:min-h-0 h-11 md:h-9 px-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface font-mono text-label-sm uppercase inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
      >
        <span className="inline-block w-2 h-2 rounded-full bg-light-warn dark:bg-dark-warn shrink-0" />
        <RefreshCw className={`w-3 h-3 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
        <span>{syncing ? 'Syncing' : `Sync Now (${effectiveCount})`}</span>
      </MotionButton>
    );
  }

  return (
    <MotionButton
      type="button"
      onClick={() => void handleSyncNow()}
      disabled={syncing || !isOnline}
      data-testid="offline-sync-pill"
      className="tactile-keycap min-h-[44px] md:min-h-0 h-11 md:h-9 inline-flex items-center gap-1.5 px-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase text-light-on-surface dark:text-dark-on-surface whitespace-nowrap disabled:opacity-60"
      title={
        !isOnline
          ? 'Offline gym-floor queue active'
          : 'Tap to sync queued writes and pull latest data'
      }
    >
      <span
        className={`inline-block w-2 h-2 rounded-full shrink-0 ${
          !isOnline || effectiveCount > 0
            ? 'bg-light-warn dark:bg-dark-warn'
            : 'bg-light-success dark:bg-dark-success'
        }`}
      />
      {isOnline && (
        <RefreshCw className={`w-3 h-3 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
      )}
      <span>
        {!isOnline
          ? `OFFLINE${effectiveCount > 0 ? ` (${effectiveCount})` : ''}`
          : syncing
            ? 'SYNCING...'
            : justSynced
              ? 'SYNCED ✓'
              : 'SYNCED'}
      </span>
    </MotionButton>
  );
}
