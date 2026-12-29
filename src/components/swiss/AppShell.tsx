'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  Activity,
  Bell,
  CalendarDays,
  Dumbbell,
  Mic,
  Moon,
  RotateCcw,
  Settings,
  Sun,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { useAppData } from '@/lib/store/AppDataProvider';
import { isPushSupported, subscribeWebPush } from '@/lib/push-client';
import { unlockAudioContext } from '@/lib/sound-haptics';
import { resolveEffectiveThemeMode } from '@/lib/theme-tokens';
import { ErrorScreen } from '@/components/swiss/ErrorScreen';
import { MotionButton, MotionLinkButton } from '@/components/motion/MotionButton';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { PageTransition } from '@/components/motion/PageTransition';
import { UndoToast } from '@/components/motion/UndoToast';
import { OfflineSyncPill } from '@/components/swiss/OfflineSyncPill';

function CoachQueryOpener({ onOpen }: { onOpen: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastHandledRef = useRef<string | null>(null);

  useEffect(() => {
    const coachParam = searchParams.get('coach');
    const key = `${pathname}?${searchParams.toString()}`;
    if (coachParam === '1' && lastHandledRef.current !== key) {
      lastHandledRef.current = key;
      onOpen();
      if (typeof window !== 'undefined') {
        const nextParams = new URLSearchParams(searchParams.toString());
        nextParams.delete('coach');
        const nextSearch = nextParams.toString();
        const nextUrl = `${pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    }
  }, [onOpen, pathname, searchParams]);

  return null;
}

const CoachDrawer = dynamic(
  () => import('@/components/coach/CoachDrawer').then((m) => m.CoachDrawer),
  { ssr: false }
);
const ExtraFoodLogger = dynamic(
  () => import('@/components/food/ExtraFoodLogger').then((m) => m.ExtraFoodLogger),
  { ssr: false }
);
const SRankCelebration = dynamic(
  () => import('@/components/motion/SRankCelebration').then((m) => m.SRankCelebration),
  { ssr: false }
);
const LevelUpPosterModal = dynamic(
  () => import('@/components/motion/LevelUpPosterModal').then((m) => m.LevelUpPosterModal),
  { ssr: false }
);
const AppTourModal = dynamic(
  () => import('@/components/tour/AppTourModal').then((m) => m.AppTourModal),
  { ssr: false }
);

const NAV_ITEMS = [
  { href: '/', label: 'Today', icon: CalendarDays },
  { href: '/workout', label: 'Workout', icon: Dumbbell },
  { href: '/fuel', label: 'Fuel', icon: Utensils },
  { href: '/body', label: 'Body', icon: Activity },
  { href: '/ledger', label: 'Ledger', icon: Wallet },
];

interface AppShellProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export function AppShell({ title, subtitle, children }: AppShellProps) {
  const pathname = usePathname();
  const {
    snapshot,
    syncError,
    retryBootstrap,
    tourOpen,
    isOnline,
    offlineQueueCount,
    setCoachOpen,
    foodModalOpen,
    setFoodModalOpen,
    celebrations,
    closeLevelUpModal,
    openLevelUpPreview,
    totalCumulativeXp,
    athleteTier,
    updatePreferences,
    lastAutoRegenNotice,
    dismissAutoRegenNotice,
    undoCoachAudit,
  } = useAppData();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const unlockOnce = () => {
      unlockAudioContext();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  const [pushStripState, setPushStripState] = useState<
    'hidden' | 'needs_permission' | 'unsynced' | 'blocked'
  >('hidden');
  const [pushStripDismissed, setPushStripDismissed] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [pushStripNote, setPushStripNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function checkPushStatus() {
      if (typeof window === 'undefined') return;
      if (sessionStorage.getItem('lbos_push_strip_dismissed') === '1') {
        setPushStripDismissed(true);
        return;
      }
      if (!isPushSupported()) return;
      if (Notification.permission === 'denied') {
        if (!cancelled) setPushStripState('blocked');
        return;
      }
      if (Notification.permission !== 'granted') {
        if (!cancelled) setPushStripState('needs_permission');
        return;
      }
      try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (!cancelled) {
          setPushStripState(sub ? 'hidden' : 'unsynced');
        }
      } catch {
        if (!cancelled) setPushStripState('unsynced');
      }
    }

    void checkPushStatus();
    const handleSynced = () => {
      setPushStripState('hidden');
      setPushStripNote(null);
    };
    window.addEventListener('lbos-push-synced', handleSynced);

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'lbos-push-action') {
        void retryBootstrap();
      }
    };
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      cancelled = true;
      window.removeEventListener('lbos-push-synced', handleSynced);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [retryBootstrap]);

  async function handleEnablePushFromStrip() {
    setEnablingPush(true);
    setPushStripNote(null);
    const result = await subscribeWebPush();
    setEnablingPush(false);
    if (result.ok) {
      setPushStripState('hidden');
      window.dispatchEvent(new Event('lbos-push-synced'));
    } else if (result.status === 'permission_denied') {
      setPushStripState('blocked');
      setPushStripNote(result.message);
    } else {
      setPushStripNote(result.message);
    }
  }

  function handleDismissPushStrip() {
    setPushStripDismissed(true);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('lbos_push_strip_dismissed', '1');
    }
  }

  if (syncError && syncError.category !== 'network') {
    return (
      <ErrorScreen
        category={syncError.category}
        message={syncError.message}
        onRetry={() => void retryBootstrap()}
      />
    );
  }

  const isDark = resolveEffectiveThemeMode(snapshot.preferences.theme_mode) === 'dark';
  const activeRemindersCount = snapshot.notificationSchedules.filter((n) => n.enabled).length;

  return (
    <div className="min-h-screen flex bg-light-canvas dark:bg-dark-canvas text-light-on-canvas dark:text-dark-on-canvas">
      <Suspense fallback={null}>
        <CoachQueryOpener onOpen={() => setCoachOpen(true)} />
      </Suspense>
      {/* Left Vertical Swiss Editorial Rail (Desktop >= 768px) */}
      <aside className="hidden md:flex w-60 shrink-0 sticky top-0 h-screen bg-light-surface dark:bg-dark-surface border-r border-light-border-ink dark:border-dark-border-ink p-4 flex-col justify-between">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <span className="editorial-border self-start px-2 py-0.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase">
              LEANBULK OS
            </span>
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              PERFORMANCE LAB
            </span>
          </div>

          <nav aria-label="Desktop Navigation" className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-sm px-3 py-2 flex items-center gap-2.5 font-headline text-label-lg uppercase transition-colors ${
                    active
                      ? 'editorial-border border-l-4 border-l-light-primary dark:border-l-dark-primary bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface'
                      : 'text-light-muted dark:text-dark-muted hover:bg-light-subtle dark:hover:bg-dark-subtle'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      active ? 'text-light-primary dark:text-dark-primary' : ''
                    }`}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <Link
              href="/settings"
              aria-current={pathname === '/settings' ? 'page' : undefined}
              className={`rounded-sm px-3 py-2 flex items-center gap-2.5 font-headline text-label-lg uppercase transition-colors ${
                pathname === '/settings'
                  ? 'editorial-border border-l-4 border-l-light-primary dark:border-l-dark-primary bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface'
                  : 'text-light-muted dark:text-dark-muted hover:bg-light-subtle dark:hover:bg-dark-subtle'
              }`}
            >
              <Settings
                className={`w-4 h-4 ${
                  pathname === '/settings' ? 'text-light-primary dark:text-dark-primary' : ''
                }`}
              />
              <span>Settings</span>
            </Link>
          </nav>
        </div>

        <MotionButton
          type="button"
          onClick={openLevelUpPreview}
          className="editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-3 flex flex-col gap-1 text-left hover:bg-light-canvas dark:hover:bg-dark-canvas"
        >
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
            ATHLETE RANK
          </span>
          <span className="font-headline text-headline-md uppercase">
            LV {athleteTier.current.level} • {athleteTier.current.title.split(' ')[0]}
          </span>
          <span className="font-mono text-label-sm tabular-nums text-light-muted dark:text-dark-muted">
            {totalCumulativeXp} XP • {snapshot.streakDays}D STREAK
          </span>
        </MotionButton>
      </aside>

      {/* Center Workspace */}
      <div className="flex-1 min-w-0 flex flex-col pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-8">
        <header className="sticky top-0 z-20 bg-light-canvas dark:bg-dark-canvas border-b border-light-border-ink dark:border-dark-border-ink px-3 sm:px-4 md:px-6 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2">
              <span className="md:hidden editorial-border px-1.5 py-0.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase shrink-0">
                LEANBULK OS
              </span>
              {subtitle && (
                <span className="hidden sm:inline font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted truncate">
                  {subtitle}
                </span>
              )}
            </div>
            <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg uppercase tracking-tight mt-0.5 truncate">
              {title}
            </h1>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 shrink-0">
            <OfflineSyncPill
              providerQueueCount={offlineQueueCount}
              providerIsOnline={isOnline}
              onFlushed={() => void retryBootstrap()}
            />

            <div className="flex items-center gap-1.5 sm:gap-2">
              <MotionButton
                type="button"
                magnetic
                outerClassName="lg:hidden"
                onClick={() => setCoachOpen(true)}
                aria-label="Open AI Performance Coach"
                tooltip="AI Coach"
                className="tactile-keycap min-h-[44px] md:min-h-0 h-11 md:h-9 px-2.5 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>COACH</span>
              </MotionButton>

              <MotionButton
                type="button"
                onClick={() =>
                  void updatePreferences({ theme_mode: isDark ? 'light' : 'dark' })
                }
                aria-label="Toggle Light/Dark theme"
                tooltip={isDark ? 'Light Theme' : 'Dark Theme'}
                className="tactile-keycap min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 w-11 h-11 md:w-9 md:h-9 rounded bg-light-surface dark:bg-dark-surface flex items-center justify-center"
              >
                <MorphIcon
                  active={isDark}
                  inactiveIcon={<Moon className="w-4 h-4" />}
                  activeIcon={<Sun className="w-4 h-4" />}
                />
              </MotionButton>

              <MotionLinkButton
                href="/settings#notifications"
                aria-label={`${activeRemindersCount} active reminders`}
                tooltip="Notifications"
                className="tactile-keycap relative min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 w-11 h-11 md:w-9 md:h-9 rounded bg-light-surface dark:bg-dark-surface flex items-center justify-center"
              >
                <Bell className="w-4 h-4" />
                <span className="editorial-border absolute -top-1 -right-1 md:-top-1.5 md:-right-1.5 px-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm tabular-nums leading-none py-0.5">
                  {activeRemindersCount}
                </span>
              </MotionLinkButton>

              <MotionLinkButton
                href="/settings"
                aria-label="Open Settings"
                tooltip="Settings"
                className="md:hidden tactile-keycap min-w-[44px] min-h-[44px] w-11 h-11 rounded bg-light-surface dark:bg-dark-surface flex items-center justify-center"
              >
                <Settings className="w-4 h-4" />
              </MotionLinkButton>
            </div>
          </div>
        </header>

        {!pushStripDismissed && pushStripState !== 'hidden' && (
          <div
            role="status"
            aria-label="Push notification sync status"
            className="bg-light-subtle dark:bg-dark-subtle border-b border-light-border-ink/20 dark:border-dark-border-ink/30 px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary shrink-0" />
              <span className="font-mono text-label-sm text-light-on-surface dark:text-dark-on-surface truncate">
                {pushStripNote
                  ? pushStripNote
                  : pushStripState === 'blocked'
                    ? 'Browser push blocked — enable notifications in site settings'
                    : pushStripState === 'unsynced'
                      ? 'Push alerts not synced to this device yet'
                      : 'Enable mobile push reminders (7 AM – 10:15 PM)'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pushStripState !== 'blocked' && (
                <button
                  type="button"
                  disabled={enablingPush}
                  onClick={() => void handleEnablePushFromStrip()}
                  className="editorial-border px-2.5 py-0.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase disabled:opacity-60"
                >
                  {enablingPush ? 'Syncing...' : 'Enable Push'}
                </button>
              )}
              <Link
                href="/settings#notifications"
                className="font-mono text-label-sm uppercase underline text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
              >
                Settings
              </Link>
              <button
                type="button"
                onClick={handleDismissPushStrip}
                aria-label="Dismiss push status strip"
                className="p-0.5 text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {lastAutoRegenNotice && (
          <div
            role="status"
            aria-label="Plan Auto-Regeneration Summary"
            className={`border-b border-light-border-ink/25 dark:border-dark-border-ink/40 px-4 md:px-6 py-2.5 flex flex-wrap items-start justify-between gap-2 ${
              lastAutoRegenNotice.budgetShortfall
                ? 'bg-light-warn/15 dark:bg-dark-warn/15'
                : 'bg-light-subtle dark:bg-dark-subtle'
            }`}
          >
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-label-sm uppercase font-bold text-light-primary dark:text-dark-primary">
                  {lastAutoRegenNotice.applied ? 'AUTOPILOT APPLIED' : 'PLAN REVIEW READY'}
                </span>
                <span className="font-body text-body-md font-semibold truncate">
                  {lastAutoRegenNotice.summary}
                </span>
              </div>
              <ul className="font-mono text-label-sm text-light-muted dark:text-dark-muted space-y-0.5">
                {lastAutoRegenNotice.bullets.map((b, i) => (
                  <li key={i}>• {b}</li>
                ))}
                {lastAutoRegenNotice.budgetShortfall && (
                  <li className="text-light-danger dark:text-dark-danger font-bold">
                    • Shortfall: need +{lastAutoRegenNotice.budgetShortfall.shortfallAmount} (min feasible budget: {lastAutoRegenNotice.budgetShortfall.minFeasibleMonthlyBudget}).
                  </li>
                )}
              </ul>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {lastAutoRegenNotice.applied && lastAutoRegenNotice.auditId && (
                <MotionButton
                  type="button"
                  onClick={() => void undoCoachAudit(lastAutoRegenNotice.auditId!)}
                  className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Undo
                </MotionButton>
              )}
              <MotionButton
                type="button"
                onClick={dismissAutoRegenNotice}
                aria-label="Dismiss auto-regeneration summary"
                className="p-1 text-light-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
              >
                <X className="w-3.5 h-3.5" />
              </MotionButton>
            </div>
          </div>
        )}

        <main className="flex-1 px-3 sm:px-4 md:px-6 pt-4 md:pt-6 flex flex-col gap-5 md:gap-6 max-w-5xl w-full mx-auto min-w-0">
          <PageTransition>{children}</PageTransition>
        </main>
      </div>

      {/* Right AI Performance Coach Drawer */}
      <CoachDrawer />

      {/* Delete Undo & Validation Notice Stack */}
      <UndoToast />

      {/* Mobile Fixed 5-Tab Bottom Bar (<768px) */}
      <nav
        aria-label="Primary Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-light-surface dark:bg-dark-surface border-t border-light-border-ink dark:border-dark-border-ink grid grid-cols-5 pb-[env(safe-area-inset-bottom,0px)]"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[52px] flex flex-col items-center justify-center py-2 gap-0.5 ${
                active
                  ? 'border-t-2 border-light-primary dark:border-dark-primary text-light-primary dark:text-dark-primary'
                  : 'text-light-muted dark:text-dark-muted'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="font-mono text-label-sm uppercase">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Global Quick Extra Food Photo/Text Modal */}
      {foodModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="max-w-md w-full flex flex-col gap-2">
            <div className="flex justify-end">
              <MotionButton
                type="button"
                onClick={() => setFoodModalOpen(false)}
                aria-label="Close Extra Food Modal"
                className="tactile-keycap w-9 h-9 rounded-sm bg-light-surface dark:bg-dark-surface flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </MotionButton>
            </div>
            <ExtraFoodLogger compact />
          </div>
        </div>
      )}

      {/* Celebrations & Guided App Tour (mounted conditionally to minimize runtime overhead) */}
      {tourOpen && <AppTourModal />}
      {celebrations.sRankTriggerCount > 0 && (
        <SRankCelebration active={celebrations.sRankTriggerCount > 0} />
      )}
      {celebrations.levelUpModalOpen && (
        <LevelUpPosterModal
          open={celebrations.levelUpModalOpen}
          tier={celebrations.levelUpTier}
          totalXp={totalCumulativeXp}
          onClose={closeLevelUpModal}
        />
      )}
    </div>
  );
}
