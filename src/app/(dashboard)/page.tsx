'use client';

import { useEffect, useState } from 'react';
import { CalendarCheck, Check, Dumbbell, Edit3, Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AppShell } from '@/components/swiss/AppShell';
import { CompletionRing } from '@/components/swiss/CompletionRing';
import { AnimatedMoney } from '@/components/motion/AnimatedMoney';
import { ExpandableSection } from '@/components/motion/ExpandableSection';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { XpFloatPopup } from '@/components/motion/XpFloatPopup';
import { SWISS_SPRING_LAYOUT } from '@/lib/motion-tokens';
import { WeeklyReviewCard } from '@/components/review/WeeklyReviewCard';
import { ScorecardExportButton } from '@/components/scorecard/ScorecardExportButton';
import { useAppData } from '@/lib/store/AppDataProvider';
import { formatVolume, formatWeight } from '@/lib/units';

export default function TodayPage() {
  const {
    snapshot,
    todayScore,
    totalCumulativeXp,
    athleteTier,
    todayNutrition,
    budgetTotals,
    celebrations,
    openLevelUpPreview,
    toggleHabit,
    addWater,
    setEnergyRating,
    setDailyNote,
    upsertHabit,
    removeHabit,
  } = useAppData();

  const prefersReduced = useReducedMotion();
  const [activeTab, setActiveTab] = useState<'protocol' | 'scorecard'>('protocol');
  const [editingHabits, setEditingHabits] = useState(false);
  const [addingHabit, setAddingHabit] = useState(false);
  const [newHabitTitle, setNewHabitTitle] = useState('');
  const [newHabitXp, setNewHabitXp] = useState(10);
  const [habitFormError, setHabitFormError] = useState<string | null>(null);
  const [showSundayPreview, setShowSundayPreview] = useState(false);

  const prefs = snapshot.preferences;
  const latestBio = snapshot.biometrics[0];
  const latestMilestone = [...snapshot.weeklyMilestones]
    .reverse()
    .find((w) => w.morning_weight_kg !== null);

  const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const displayDateObj = new Date(`${snapshot.todayDate}T12:00:00Z`);
  const dow = displayDateObj.getUTCDay();
  const isSunday = dow === 0;
  const formattedDate = `${WEEKDAYS[dow]}, ${String(displayDateObj.getUTCDate()).padStart(2, '0')} ${MONTHS[displayDateObj.getUTCMonth()]} ${displayDateObj.getUTCFullYear()}`;
  const todayWorkout = snapshot.workoutDays.find((d) => d.day_of_week === dow);

  const completedSet = new Set(snapshot.completedHabitIds);
  const activeHabits = snapshot.habits.filter((h) => h.is_active);
  const scorecardTotalDays = Math.max(
    1,
    snapshot.recentCheckins.length + (completedSet.size > 0 ? 1 : 0)
  );
  const scorecardAvgPct =
    activeHabits.length === 0
      ? 0
      : Math.min(
          100,
          Math.round(
            (activeHabits.reduce(
              (s, h) =>
                s + ((snapshot.habit30DayCounts[h.id] ?? 0) + (completedSet.has(h.id) ? 1 : 0)),
              0
            ) /
              (activeHabits.length * scorecardTotalDays)) *
              100
          )
        );

  async function handleAddHabit(e: React.FormEvent) {
    e.preventDefault();
    const cleanTitle = newHabitTitle.trim();
    if (!cleanTitle) {
      setHabitFormError('Enter a habit name before adding.');
      return;
    }
    const clampedXp = Math.max(1, Math.min(100, Math.round(Number(newHabitXp) || 10)));
    setHabitFormError(null);
    await upsertHabit({
      title: cleanTitle.slice(0, 120),
      xp_value: clampedXp,
    });
    setNewHabitTitle('');
    setNewHabitXp(10);
    setAddingHabit(false);
  }

  return (
    <AppShell title={formattedDate} subtitle={todayWorkout?.session_name ?? 'TRAINING LAB'}>
      {/* Session Pill + Streak + Sunday Review Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="editorial-border inline-flex items-center gap-2 px-3 py-1 rounded-sm bg-light-surface dark:bg-dark-surface">
          <Dumbbell className="w-4 h-4 text-light-primary dark:text-dark-primary" />
          <span className="font-mono text-label-sm uppercase">
            {todayWorkout?.session_name ?? 'UPPER B • INCLINE/LATS/ARMS'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <MotionButton
            type="button"
            onClick={() => setShowSundayPreview((v) => !v)}
            className={`editorial-border px-2.5 py-0.5 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
              showSundayPreview || isSunday
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'bg-light-surface dark:bg-dark-surface text-light-muted dark:text-dark-muted'
            }`}
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            {isSunday ? 'Sunday Review' : showSundayPreview ? 'Hide Review' : 'Weekly Review'}
          </MotionButton>
          <MotionButton
            type="button"
            onClick={openLevelUpPreview}
            className="font-mono text-label-sm uppercase underline text-light-muted dark:text-dark-muted hover:text-light-primary dark:hover:text-dark-primary"
          >
            LV {athleteTier.current.level} • {snapshot.streakDays}D STREAK
          </MotionButton>
        </div>
      </div>

      {/* Sunday Review Banner / Toggleable Preview */}
      {(isSunday || showSundayPreview) && activeTab === 'protocol' && (
        <WeeklyReviewCard compact />
      )}

      {/* 4-Card Telemetry Strip (2x2 with Coach drawer, 4-col ultra-wide) */}
      <section aria-label="Daily Athlete Telemetry" className="grid grid-cols-2 2xl:grid-cols-4 gap-3 md:gap-4">
        {/* 1. Total XP & Athlete Rank */}
        <article
          onClick={openLevelUpPreview}
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col justify-between gap-2.5 cursor-pointer"
        >
          <header className="flex items-center justify-between gap-1">
            <h2 className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              TOTAL XP
            </h2>
            <span className="font-mono text-label-sm uppercase px-1.5 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle">
              LV {athleteTier.current.level}
            </span>
          </header>
          <div>
            <p className="font-display text-display-lg-mobile tabular-nums">
              {totalCumulativeXp} XP
            </p>
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted mt-0.5 truncate">
              {athleteTier.current.title}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <div className="w-full h-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
              <div
                className="h-full bg-light-primary dark:bg-dark-primary transition-all duration-300"
                style={{ width: `${athleteTier.progressPct}%` }}
              />
            </div>
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums truncate">
              {athleteTier.current.nextXp
                ? `${athleteTier.xpToNext} XP to Lv ${athleteTier.current.level + 1}`
                : 'MAX TIER UNLOCKED'}
            </span>
          </div>
        </article>

        {/* 2. Today's Check-In Score + Ring */}
        <article className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col justify-between gap-2.5">
          <header className="flex items-center justify-between gap-1">
            <h2 className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              CHECK-IN
            </h2>
            <span
              data-testid="day-rank-badge"
              className={`font-mono text-label-sm uppercase px-1.5 py-0.5 rounded-sm ${
                todayScore.dayRank === 'S-Rank'
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : todayScore.dayRank === 'A-Rank'
                    ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                    : 'bg-light-subtle dark:bg-dark-subtle'
              }`}
            >
              {todayScore.dayRank}
            </span>
          </header>
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1">
              <p
                data-testid="today-xp-display"
                className="font-mono text-headline-md-mobile xl:text-headline-lg-mobile font-bold tabular-nums leading-tight truncate"
              >
                {todayScore.totalXp}/{todayScore.totalPossibleXp}
              </p>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                TODAY XP
              </span>
            </div>
            <div className="shrink-0">
              <CompletionRing pct={todayScore.completionPct} />
            </div>
          </div>
          <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted truncate">
            {todayScore.dayRank === 'S-Rank'
              ? 'S-Rank certified!'
              : `${todayScore.completedCount}/${todayScore.activeCount} habits closed`}
          </p>
        </article>

        {/* 3. Weight & 16-Week Goal */}
        <article className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col justify-between gap-2.5">
          <header className="flex items-center justify-between gap-1">
            <h2 className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              WEIGHT
            </h2>
            <span className="font-mono text-label-sm uppercase px-1.5 py-0.5 rounded-sm bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success">
              {latestMilestone?.status === 'Baseline' ? 'ON TRACK' : latestMilestone?.status ?? 'ON TRACK'}
            </span>
          </header>
          <div>
            <p className="font-display text-display-lg-mobile tabular-nums">
              {formatWeight(latestBio?.weight_kg ?? 0, prefs.weight_unit)}
            </p>
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums mt-0.5 truncate">
              Target:{' '}
              {(latestBio?.target_weight_kg ?? 0) > 0
                ? formatWeight(latestBio!.target_weight_kg!, prefs.weight_unit)
                : 'Set in Body'}
            </p>
          </div>
          <span className="font-mono text-label-sm text-light-success dark:text-dark-success tabular-nums">
            +{formatWeight(latestBio?.weekly_rate_kg ?? 0.25, prefs.weight_unit)}/wk pace
          </span>
        </article>

        {/* 4. Monthly Budget Guard */}
        <article className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col justify-between gap-2.5">
          <header className="flex items-center justify-between gap-1">
            <h2 className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              BUDGET
            </h2>
            <span
              className={`font-mono text-label-sm uppercase px-1.5 py-0.5 rounded-sm ${
                budgetTotals.bufferLeft < 0
                  ? 'bg-light-danger text-light-on-danger dark:bg-dark-danger dark:text-dark-on-danger'
                  : 'bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn'
              }`}
            >
              {budgetTotals.utilizationPct}%
            </span>
          </header>
          <div>
            <p className="font-mono text-headline-lg-mobile font-bold tabular-nums">
              <AnimatedMoney value={budgetTotals.totalMonthly} currency={prefs.currency_symbol} />
            </p>
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums mt-0.5 truncate">
              Cap: <AnimatedMoney value={budgetTotals.hardMax} currency={prefs.currency_symbol} /> / mo
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <div className="w-full h-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
              <div
                className={`h-full ${
                  budgetTotals.bufferLeft < 0
                    ? 'bg-light-danger dark:bg-dark-danger'
                    : 'bg-light-warn dark:bg-dark-warn'
                }`}
                style={{ width: `${Math.min(100, budgetTotals.utilizationPct)}%` }}
              />
            </div>
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums truncate">
              <AnimatedMoney
                value={Math.max(0, budgetTotals.bufferLeft)}
                currency={prefs.currency_symbol}
              />{' '}
              buffer left
            </span>
          </div>
        </article>
      </section>

      {/* Segmented View Switcher: Daily Protocol vs 30-Day Scorecard */}
      <SlidingTabList
        id="today-view-tabs"
        aria-label="Today View Switcher"
        className="editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-1 grid grid-cols-2 sm:inline-grid sm:self-start gap-1"
      >
        <SlidingTabButton
          active={activeTab === 'protocol'}
          layoutId="today-view-tab"
          onClick={() => setActiveTab('protocol')}
          className={`px-4 py-2 rounded-sm font-mono text-label-sm uppercase transition-colors ${
            activeTab === 'protocol'
              ? 'text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface'
          }`}
        >
          Daily Protocol ({todayScore.completedCount}/{todayScore.activeCount})
        </SlidingTabButton>
        <SlidingTabButton
          active={activeTab === 'scorecard'}
          layoutId="today-view-tab"
          onClick={() => setActiveTab('scorecard')}
          className={`px-4 py-2 rounded-sm font-mono text-label-sm uppercase transition-colors ${
            activeTab === 'scorecard'
              ? 'text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface'
          }`}
        >
          30-Day Scorecard ({scorecardAvgPct}%)
        </SlidingTabButton>
      </SlidingTabList>

      {activeTab === 'protocol' ? (
        /* Interactive Daily Habit Checklist */
        <section
          aria-label="Daily Habit Checklist"
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                PROTOCOL • {activeHabits.length} BLOCKS
              </span>
              <h2 className="font-headline text-headline-md-mobile uppercase">DAILY HABITS</h2>
            </div>
            <div className="flex items-center gap-2">
              <MotionButton
                type="button"
                onClick={() => {
                  setAddingHabit((v) => !v);
                  setHabitFormError(null);
                }}
                className="editorial-border min-h-[44px] md:min-h-0 px-3 md:px-2.5 py-2 md:py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1 hover:bg-light-canvas dark:hover:bg-dark-canvas"
              >
                <MorphIcon
                  active={addingHabit}
                  inactiveIcon={<Plus className="w-3.5 h-3.5" />}
                  activeIcon={<X className="w-3.5 h-3.5" />}
                  className="w-3.5 h-3.5"
                />
                <span>Habit</span>
              </MotionButton>
              <MotionButton
                type="button"
                onClick={() => setEditingHabits((v) => !v)}
                className={`editorial-border min-h-[44px] md:min-h-0 px-3 md:px-2.5 py-2 md:py-1.5 rounded-sm font-mono text-label-sm uppercase inline-flex items-center gap-1 ${
                  editingHabits
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'bg-light-subtle dark:bg-dark-subtle'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" /> {editingHabits ? 'Done' : 'Edit XP'}
              </MotionButton>
            </div>
          </div>

          <ExpandableSection open={addingHabit}>
            <form
              onSubmit={handleAddHabit}
              noValidate
              className="border-y border-light-border-ink/20 dark:border-dark-border-ink/30 py-3 flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={120}
                  placeholder="New habit name..."
                  value={newHabitTitle}
                  onChange={(e) => {
                    setNewHabitTitle(e.target.value);
                    if (habitFormError) setHabitFormError(null);
                  }}
                  className="editorial-border flex-1 min-w-[160px] min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-body text-body-md"
                />
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newHabitXp}
                  onChange={(e) =>
                    setNewHabitXp(Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))))
                  }
                  aria-label="Habit XP value"
                  className="editorial-border w-20 min-h-[44px] md:min-h-0 px-2 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md tabular-nums"
                />
                <MotionButton
                  type="submit"
                  magnetic
                  className="tactile-keycap min-h-[44px] md:min-h-0 px-3.5 py-2 md:py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase"
                >
                  Add
                </MotionButton>
                <MotionButton
                  type="button"
                  onClick={() => setAddingHabit(false)}
                  tooltip="Cancel"
                  aria-label="Cancel add habit"
                  className="editorial-border min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-2 md:p-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle inline-flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </MotionButton>
              </div>
              {habitFormError && (
                <p role="alert" className="font-mono text-label-sm text-light-danger dark:text-dark-danger">
                  {habitFormError}
                </p>
              )}
            </form>
          </ExpandableSection>

          <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
            <AnimatePresence initial={false}>
            {activeHabits.map((habit) => {
              const checked = completedSet.has(habit.id);
              const floats = celebrations.floatingXpByHabit[habit.id] ?? [];

              const caloriePct =
                habit.habit_type === 'calorie_auto'
                  ? Math.min(100, Math.round((todayNutrition.totalKcal / todayNutrition.calorieTarget) * 100))
                  : null;

              return (
                <motion.div
                  key={habit.id}
                  layout
                  initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: -16 }}
                  transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_LAYOUT}
                  data-testid={`habit-row-${habit.slug}`}
                  className={`relative py-3.5 px-2 -mx-2 rounded-sm transition-colors ${
                    checked
                      ? 'bg-light-subtle/45 dark:bg-dark-subtle/45'
                      : 'hover:bg-light-subtle/25 dark:hover:bg-dark-subtle/25'
                  }`}
                >
                  <XpFloatPopup items={floats} />

                  <div className="flex items-center justify-between gap-3">
                    {editingHabits ? (
                      <div className="flex items-center gap-2 flex-1">
                        <input
                          type="text"
                          value={habit.title}
                          maxLength={120}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val.trim()) return;
                            void upsertHabit({
                              id: habit.id,
                              title: val.slice(0, 120),
                              xp_value: habit.xp_value,
                            });
                          }}
                          className="editorial-border flex-1 min-h-[44px] md:min-h-0 px-2 py-1 rounded-sm bg-light-canvas dark:bg-dark-canvas font-label text-label-lg"
                        />
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={habit.xp_value}
                          onChange={(e) =>
                            void upsertHabit({
                              id: habit.id,
                              title: habit.title,
                              xp_value: Math.min(100, Math.max(1, Math.round(Number(e.target.value) || 5))),
                            })
                          }
                          className="editorial-border w-16 min-h-[44px] md:min-h-0 px-2 py-1 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md tabular-nums"
                        />
                        <MotionButton
                          type="button"
                          onClick={() => void removeHabit(habit.id)}
                          tooltip={`Delete ${habit.title}`}
                          aria-label={`Delete ${habit.title}`}
                          className="text-light-danger dark:text-dark-danger min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-2 md:p-1 flex items-center justify-center rounded-sm"
                        >
                          <Trash2 className="w-4 h-4" />
                        </MotionButton>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void toggleHabit(habit.id)}
                          className="flex items-center gap-3 min-w-0 flex-1 min-h-[44px] md:min-h-0 text-left"
                        >
                          <motion.span
                            animate={
                              prefersReduced
                                ? undefined
                                : checked
                                  ? { scale: [0.85, 1.12, 1] }
                                  : { scale: 1 }
                            }
                            transition={{ type: 'tween', duration: 0.22, ease: 'easeOut' }}
                            className={`editorial-border w-6 h-6 rounded-sm shrink-0 flex items-center justify-center ${
                              checked
                                ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                                : 'bg-light-surface dark:bg-dark-surface'
                            }`}
                          >
                            {checked && <Check className="w-4 h-4 stroke-[3]" />}
                          </motion.span>
                          <div className="flex flex-col min-w-0">
                            <span
                              className={`font-label text-label-lg leading-tight truncate ${
                                checked ? 'text-light-on-surface dark:text-dark-on-surface' : ''
                              }`}
                            >
                              {habit.title}
                            </span>
                            {habit.habit_type === 'calorie_auto' && (
                              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                                Auto-sync: {todayNutrition.totalKcal.toLocaleString('en-US')} /{' '}
                                {todayNutrition.calorieTarget.toLocaleString('en-US')} kcal
                              </span>
                            )}
                            {habit.habit_type === 'protein_auto' && (
                              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                                {todayNutrition.totalProteinG} / {todayNutrition.proteinTargetG}g logged
                              </span>
                            )}
                            {habit.habit_type === 'hydration' && (
                              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                                {formatVolume(snapshot.todayCheckin.hydration_ml, prefs.volume_unit)} /{' '}
                                {formatVolume(habit.target_numeric ?? 3000, prefs.volume_unit)}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {habit.habit_type === 'hydration' && (
                            <div className="flex items-center gap-1">
                              <MotionButton
                                type="button"
                                onClick={() => void addWater(250)}
                                className="border border-light-border-ink/30 dark:border-dark-border-ink/40 min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums hover:bg-light-canvas dark:hover:bg-dark-canvas"
                              >
                                +250ml
                              </MotionButton>
                              <MotionButton
                                type="button"
                                onClick={() => void addWater(500)}
                                className="border border-light-border-ink/30 dark:border-dark-border-ink/40 min-h-[44px] md:min-h-0 px-2.5 md:px-2 py-1.5 md:py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm tabular-nums hover:bg-light-canvas dark:hover:bg-dark-canvas"
                              >
                                +500ml
                              </MotionButton>
                            </div>
                          )}
                          <span
                            className={`font-mono text-mono-md tabular-nums ${
                              checked
                                ? 'text-light-success dark:text-dark-success font-bold'
                                : 'text-light-muted dark:text-dark-muted'
                            }`}
                          >
                            +{habit.xp_value} XP
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {caloriePct !== null && (
                    <div className="mt-2 ml-9 w-[calc(100%-2.25rem)] h-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
                      <div
                        className="h-full bg-light-primary dark:bg-dark-primary transition-all duration-300"
                        style={{ width: `${caloriePct}%` }}
                      />
                    </div>
                  )}
                </motion.div>
              );
            })}
            </AnimatePresence>
          </div>

          {/* Energy Rating & Field Note */}
          <div className="pt-4 border-t border-light-border-ink/20 dark:border-dark-border-ink/30 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                ENERGY RATING
              </span>
              <div className="flex items-center gap-1.5" role="group" aria-label="Energy Rating 1 to 5">
                {[1, 2, 3, 4, 5].map((lvl) => (
                  <MotionButton
                    key={lvl}
                    type="button"
                    onClick={() => void setEnergyRating(lvl)}
                    className={`editorial-border min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 w-11 h-11 md:w-8 md:h-8 rounded-sm font-mono text-mono-md tabular-nums flex items-center justify-center ${
                      snapshot.todayCheckin.energy_rating === lvl
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-subtle dark:bg-dark-subtle'
                    }`}
                  >
                    {lvl}
                  </MotionButton>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="daily-field-note"
                className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted"
              >
                DAILY FIELD NOTE (AES-256-GCM AT REST)
              </label>
              <input
                id="daily-field-note"
                type="text"
                value={snapshot.todayCheckin.daily_note ?? ''}
                onChange={(e) => void setDailyNote(e.target.value)}
                placeholder="Log lift feel, digestion, sleep quality..."
                className="editorial-border w-full px-3 py-2.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
              />
            </div>
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-4">
          <WeeklyReviewCard />

          {/* Consistency Scorecard & 30-Day Heatmap */}
          <section
            aria-label="Consistency Scorecard"
            className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4"
          >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                30-DAY LAB AUDIT
              </span>
              <h2 className="font-headline text-headline-md-mobile uppercase">
                CONSISTENCY SCORECARD
              </h2>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success tabular-nums">
                {scorecardAvgPct}% AVG
              </span>
              <ScorecardExportButton
                displayName={snapshot.displayName || 'Athlete'}
                todayDate={snapshot.todayDate}
                scorecardAvgPct={scorecardAvgPct}
                todayDayRank={todayScore.dayRank}
                habits={snapshot.habits}
                completedHabitIds={snapshot.completedHabitIds}
                habit30DayCounts={snapshot.habit30DayCounts}
                recentCheckins={snapshot.recentCheckins}
              />
            </div>
          </div>

          <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
            {activeHabits.slice(0, 6).map((h) => {
              const baseCount = snapshot.habit30DayCounts[h.id] ?? 0;
              const hitCount = Math.min(30, baseCount + (completedSet.has(h.id) ? 1 : 0));
              const pct = Math.round((hitCount / 30) * 100);
              return (
                <div key={h.id} className="py-3 flex items-center gap-3">
                  <span className="font-mono text-label-sm w-32 shrink-0 truncate">{h.title}</span>
                  <div className="flex-1 h-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
                    <div
                      className={`h-full ${
                        pct >= 80
                          ? 'bg-light-success dark:bg-dark-success'
                          : 'bg-light-primary dark:bg-dark-primary'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono text-label-sm tabular-nums w-12 text-right text-light-muted dark:text-dark-muted">
                    {hitCount}/30
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-2.5 pt-4 border-t border-light-border-ink/20 dark:border-dark-border-ink/30">
            <div className="flex items-center justify-between">
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                30-DAY RANK MATRIX
              </span>
              <div className="flex items-center gap-2 font-mono text-label-sm text-light-muted dark:text-dark-muted">
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block w-2.5 h-2.5 rounded-sm bg-light-primary dark:bg-dark-primary" />
                  S
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block w-2.5 h-2.5 rounded-sm bg-light-success dark:bg-dark-success" />
                  A
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block w-2.5 h-2.5 rounded-sm bg-light-warn dark:bg-dark-warn" />
                  B
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block w-2.5 h-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle border border-light-border-ink/25 dark:border-dark-border-ink/40" />
                  R
                </span>
              </div>
            </div>

            <div className="grid grid-cols-10 gap-1.5" aria-label="30 day rank heatmap">
              {Array.from({ length: Math.max(0, 29 - snapshot.recentCheckins.length) }).map((_, i) => (
                <span
                  key={`empty-${i}`}
                  title="Unlogged day"
                  className="h-5 rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/30 bg-light-subtle/40 dark:bg-dark-subtle/40"
                />
              ))}
              {snapshot.recentCheckins.map((day) => (
                <span
                  key={day.checkin_date}
                  title={`${day.checkin_date}: ${day.day_rank}`}
                  className={`h-5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/35 ${
                    day.day_rank === 'S-Rank'
                      ? 'bg-light-primary dark:bg-dark-primary'
                      : day.day_rank === 'A-Rank'
                        ? 'bg-light-success dark:bg-dark-success'
                        : day.day_rank === 'B-Rank'
                          ? 'bg-light-warn dark:bg-dark-warn'
                          : 'bg-light-subtle dark:bg-dark-subtle'
                  }`}
                />
              ))}
              <span
                title={`Today: ${todayScore.dayRank}`}
                className={`h-5 rounded-sm border border-light-border-ink/35 dark:border-dark-border-ink/45 ${
                  todayScore.dayRank === 'S-Rank'
                    ? 'bg-light-primary dark:bg-dark-primary'
                    : todayScore.dayRank === 'A-Rank'
                      ? 'bg-light-success dark:bg-dark-success'
                      : todayScore.dayRank === 'B-Rank'
                        ? 'bg-light-warn dark:bg-dark-warn'
                        : 'bg-light-subtle dark:bg-dark-subtle'
                }`}
              />
            </div>
          </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
