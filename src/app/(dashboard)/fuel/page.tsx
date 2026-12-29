'use client';

import { useMemo, useState } from 'react';
import { Check, Plus, Trash2, TrendingUp, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AppShell } from '@/components/swiss/AppShell';
import { ExpandableSection } from '@/components/motion/ExpandableSection';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { ExtraFoodLogger } from '@/components/food/ExtraFoodLogger';
import { computeAdaptiveTdeeAndRollingFuel } from '@/lib/intelligence';
import { SWISS_SPRING_LAYOUT } from '@/lib/motion-tokens';
import { useAppData } from '@/lib/store/AppDataProvider';

export default function FuelPage() {
  const {
    snapshot,
    todayNutrition,
    toggleMealBlock,
    addMealBlock,
    deleteExtraFoodLog,
  } = useAppData();

  const prefersReduced = useReducedMotion();
  const [activeTab, setActiveTab] = useState<'extra' | 'timeline'>('extra');
  const [addingBlock, setAddingBlock] = useState(false);
  const [blockTime, setBlockTime] = useState('15:30');
  const [blockTitle, setBlockTitle] = useState('');
  const [blockDesc, setBlockDesc] = useState('');
  const [blockKcal, setBlockKcal] = useState(250);
  const [blockProtein, setBlockProtein] = useState(12);

  const completedBlocks = new Set(snapshot.completedMealBlockIds);
  const isSaturday = new Date(`${snapshot.todayDate}T12:00:00Z`).getUTCDay() === 6;

  const rollingFuel = useMemo(
    () =>
      computeAdaptiveTdeeAndRollingFuel(
        snapshot.biometrics,
        snapshot.recentCheckins,
        snapshot.recentExtraFoodLogs ?? snapshot.extraFoodLogs,
        snapshot.mealBlocks,
        {
          completedMealBlockIds: snapshot.completedMealBlockIds,
          todayDate: snapshot.todayDate,
          weeklyMilestones: snapshot.weeklyMilestones,
        }
      ),
    [
      snapshot.biometrics,
      snapshot.recentCheckins,
      snapshot.recentExtraFoodLogs,
      snapshot.extraFoodLogs,
      snapshot.mealBlocks,
      snapshot.completedMealBlockIds,
      snapshot.todayDate,
      snapshot.weeklyMilestones,
    ]
  );

  const remainingKcal = Math.max(0, Math.round(todayNutrition.calorieTarget - todayNutrition.totalKcal));
  const remainingProteinG = Math.max(0, Math.round(todayNutrition.proteinTargetG - todayNutrition.totalProteinG));

  const calPlannedPct = Math.min(
    100,
    Math.round((todayNutrition.plannedKcal / todayNutrition.calorieTarget) * 100)
  );
  const calExtraPct = Math.min(
    100 - calPlannedPct,
    Math.round((todayNutrition.extraKcal / todayNutrition.calorieTarget) * 100)
  );
  const proteinPct = Math.min(
    100,
    Math.round((todayNutrition.totalProteinG / todayNutrition.proteinTargetG) * 100)
  );

  async function handleAddMealBlock(e: React.FormEvent) {
    e.preventDefault();
    if (!blockTitle.trim()) return;
    await addMealBlock({
      block_time: `${blockTime}:00`,
      title: blockTitle.trim().slice(0, 120),
      description: blockDesc.trim().slice(0, 300) || 'Custom fuel block',
      estimated_kcal: Math.min(5000, Math.max(0, Math.round(Number(blockKcal) || 0))),
      estimated_protein_g: Math.min(400, Math.max(0, Math.round((Number(blockProtein) || 0) * 10) / 10)),
      source_tag: 'CUSTOM',
    });
    setBlockTitle('');
    setBlockDesc('');
    setAddingBlock(false);
  }

  return (
    <AppShell title="FUEL & TIMELINE" subtitle="OFFICE ROUTINE + EXTRA VISION">
      {/* 7-Day Rolling Surplus & Protein Smoothing Strip */}
      <section
        aria-label="7-Day Rolling Surplus and Protein Smoothing"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-3.5 sm:p-4 flex flex-col gap-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary">
            <TrendingUp className="w-3.5 h-3.5" />
            7-DAY ROLLING SURPLUS &amp; PROTEIN SMOOTHING
          </span>
          <span className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase tabular-nums">
            {rollingFuel.rollingDaysCount > 0 ? `${rollingFuel.rollingDaysCount}D SAMPLE` : 'DAY 1'} •{' '}
            {rollingFuel.confidence.toUpperCase()}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
          <div className="min-w-0">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              7D AVG KCAL
            </span>
            <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
              {rollingFuel.rollingAvgKcal.toLocaleString('en-US')}
            </span>
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
              {rollingFuel.dailyKcalDelta >= 0 ? '+' : ''}
              {rollingFuel.dailyKcalDelta} vs target
            </span>
          </div>
          <div className="min-w-0">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              7D AVG PRO
            </span>
            <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
              {rollingFuel.rollingAvgProteinG}g
            </span>
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
              Target {rollingFuel.targetProteinG}g
            </span>
          </div>
          <div className="min-w-0">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              TODAY&apos;S GAP
            </span>
            <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
              {remainingKcal} kcal
            </span>
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
              {remainingProteinG}g protein left
            </span>
          </div>
        </div>

        <p className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
          {rollingFuel.balancingNote}
        </p>
      </section>

      {/* Live Daily Macro & Calorie Telemetry Bar */}
      <section
        aria-label="Macro Telemetry"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              CALORIES (PLANNED + EXTRA)
            </span>
            <span
              data-testid="fuel-kcal-total"
              className="font-mono text-mono-md font-bold tabular-nums"
            >
              {todayNutrition.totalKcal.toLocaleString('en-US')} /{' '}
              {todayNutrition.calorieTarget.toLocaleString('en-US')} kcal
            </span>
          </div>
          <div className="w-full h-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden flex">
            <div
              className="h-full bg-light-on-surface dark:bg-dark-on-surface transition-all duration-300"
              style={{ width: `${calPlannedPct}%` }}
              title={`Planned: ${todayNutrition.plannedKcal} kcal`}
            />
            <div
              className="h-full bg-light-primary dark:bg-dark-primary transition-all duration-300"
              style={{ width: `${calExtraPct}%` }}
              title={`Extra: ${todayNutrition.extraKcal} kcal`}
            />
          </div>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
            Planned: {todayNutrition.plannedKcal.toLocaleString('en-US')} kcal • Extra:{' '}
            {todayNutrition.extraKcal.toLocaleString('en-US')} kcal
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              PROTEIN TARGET
            </span>
            <span
              data-testid="fuel-protein-total"
              className={`font-mono text-mono-md font-bold tabular-nums ${
                todayNutrition.totalProteinG >= todayNutrition.proteinTargetG * 0.95
                  ? 'text-light-success dark:text-dark-success'
                  : ''
              }`}
            >
              {todayNutrition.totalProteinG} / {todayNutrition.proteinTargetG}g
            </span>
          </div>
          <div className="w-full h-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
            <div
              className="h-full bg-light-success dark:bg-dark-success transition-all duration-300"
              style={{ width: `${proteinPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Segmented View Switcher: Extra Food AI vs 9-5 Meal Timeline */}
      <SlidingTabList
        id="fuel-view-tabs"
        aria-label="Fuel View Switcher"
        className="editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-1 grid grid-cols-2 sm:inline-grid sm:self-start gap-1"
      >
        <SlidingTabButton
          active={activeTab === 'extra'}
          layoutId="fuel-view-tab"
          onClick={() => setActiveTab('extra')}
          className={`min-h-[44px] md:min-h-0 px-3 sm:px-4 py-2 rounded-sm font-mono text-label-sm uppercase transition-colors ${
            activeTab === 'extra'
              ? 'text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface'
          }`}
        >
          Extra Food AI ({snapshot.extraFoodLogs.length})
        </SlidingTabButton>
        <SlidingTabButton
          active={activeTab === 'timeline'}
          layoutId="fuel-view-tab"
          onClick={() => setActiveTab('timeline')}
          className={`min-h-[44px] md:min-h-0 px-3 sm:px-4 py-2 rounded-sm font-mono text-label-sm uppercase transition-colors ${
            activeTab === 'timeline'
              ? 'text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface'
          }`}
        >
          9–5 Meal Timeline ({completedBlocks.size}/{snapshot.mealBlocks.length})
        </SlidingTabButton>
      </SlidingTabList>

      {activeTab === 'extra' ? (
        <div className="flex flex-col gap-5">
          {/* Quick-Add Extra Food Logger (Text OR Photo Vision) */}
          <ExtraFoodLogger />

          {/* Today's Extra Intake Log List */}
          <section
            aria-label="Today's Extra Intake"
            className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-headline-md-mobile uppercase">
                TODAY&apos;S EXTRA INTAKE ({snapshot.extraFoodLogs.length})
              </h2>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                +{todayNutrition.extraKcal} kcal
              </span>
            </div>

            {snapshot.extraFoodLogs.length === 0 ? (
              <p className="font-body text-body-md text-light-muted dark:text-dark-muted py-2">
                No extra ad-hoc meals logged today yet. Type or snap a photo above to auto-roll macros
                into today&apos;s Surplus &amp; Protein habits.
              </p>
            ) : (
              <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
                <AnimatePresence initial={false}>
                {snapshot.extraFoodLogs.map((log) => (
                  <motion.div
                    key={log.id}
                    layout
                    initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: -16 }}
                    transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_LAYOUT}
                    className="py-3.5 px-1 flex items-center justify-between gap-3"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-label text-label-lg truncate">
                        {log.items_json.map((i) => `${i.name} (${i.quantity})`).join(' + ') ||
                          log.raw_query}
                      </span>
                      <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                        {log.total_kcal} kcal • {log.total_protein_g}g P • {log.total_carbs_g}g C •{' '}
                        {log.total_fat_g}g F • [{log.input_mode.toUpperCase()}]
                      </span>
                    </div>
                    <MotionButton
                      type="button"
                      onClick={() => void deleteExtraFoodLog(log.id)}
                      tooltip="Delete extra food log"
                      aria-label="Delete extra food log"
                      className="text-light-danger dark:text-dark-danger min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-2 md:p-1.5 shrink-0 flex items-center justify-center rounded-sm"
                    >
                      <Trash2 className="w-4 h-4" />
                    </MotionButton>
                  </motion.div>
                ))}
                </AnimatePresence>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Daily Office Meal Timeline */
        <section
          aria-label="Daily Office Timeline"
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                9–5 OFFICE PROTOCOL
              </span>
              <h2 className="font-headline text-headline-md-mobile uppercase">MEAL TIMELINE</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
                  isSaturday
                    ? 'bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn'
                    : 'bg-light-subtle dark:bg-dark-subtle text-light-muted dark:text-dark-muted'
                }`}
              >
                SAT: +1 BANANA &amp; 20G PEANUTS
              </span>
              <MotionButton
                type="button"
                onClick={() => setAddingBlock((v) => !v)}
                className="editorial-border min-h-[44px] md:min-h-0 px-3 md:px-2.5 py-2 md:py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
              >
                <MorphIcon
                  active={addingBlock}
                  inactiveIcon={<Plus className="w-3.5 h-3.5" />}
                  activeIcon={<X className="w-3.5 h-3.5" />}
                  className="w-3.5 h-3.5"
                />
                <span>Block</span>
              </MotionButton>
            </div>
          </div>

          <ExpandableSection open={addingBlock}>
            <form
              onSubmit={handleAddMealBlock}
              className="border-y border-light-border-ink/20 dark:border-dark-border-ink/30 py-3 grid grid-cols-2 gap-2"
            >
              <input
                type="time"
                value={blockTime}
                onChange={(e) => setBlockTime(e.target.value)}
                className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
              />
              <input
                type="text"
                required
                maxLength={120}
                placeholder="Meal block title"
                value={blockTitle}
                onChange={(e) => setBlockTitle(e.target.value)}
                className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-body text-body-md"
              />
              <input
                type="text"
                maxLength={300}
                placeholder="Foods / description"
                value={blockDesc}
                onChange={(e) => setBlockDesc(e.target.value)}
                className="col-span-2 editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-body text-body-md"
              />
              <input
                type="number"
                min={0}
                max={5000}
                value={blockKcal}
                onChange={(e) =>
                  setBlockKcal(Math.min(5000, Math.max(0, Math.round(Number(e.target.value) || 0))))
                }
                placeholder="kcal"
                className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
              />
              <input
                type="number"
                min={0}
                max={400}
                value={blockProtein}
                onChange={(e) =>
                  setBlockProtein(Math.min(400, Math.max(0, Math.round(Number(e.target.value) || 0))))
                }
                placeholder="protein (g)"
                className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
              />
              <MotionButton
                type="submit"
                magnetic
                outerClassName="col-span-2 w-full"
                className="tactile-keycap w-full min-h-[44px] md:min-h-0 py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center"
              >
                Add Meal Block
              </MotionButton>
            </form>
          </ExpandableSection>

          <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
            {[...snapshot.mealBlocks]
              .sort((a, b) => a.block_time.localeCompare(b.block_time))
              .map((block) => {
              const done = completedBlocks.has(block.id);
              return (
                <motion.button
                  key={block.id}
                  layout
                  transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_LAYOUT}
                  type="button"
                  onClick={() => void toggleMealBlock(block.id)}
                  className={`w-full min-h-[44px] md:min-h-0 py-3.5 px-2 -mx-2 rounded-sm flex items-center justify-between gap-3 text-left transition-colors ${
                    done
                      ? 'bg-light-subtle/45 dark:bg-dark-subtle/45'
                      : 'hover:bg-light-subtle/25 dark:hover:bg-dark-subtle/25'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-label-sm tabular-nums text-light-muted dark:text-dark-muted w-12 shrink-0">
                      {block.block_time.slice(0, 5)}
                    </span>
                    <div className="min-w-0">
                      <span className="font-label text-label-lg block truncate">{block.title}</span>
                      <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
                        {block.description}
                        {block.estimated_kcal > 0
                          ? ` • ${block.estimated_kcal} kcal • ${block.estimated_protein_g}g P`
                          : ''}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`editorial-border w-6 h-6 rounded-sm shrink-0 flex items-center justify-center ${
                      done
                        ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                        : 'bg-light-surface dark:bg-dark-surface'
                    }`}
                  >
                    {done && <Check className="w-4 h-4 stroke-[3]" />}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </section>
      )}
    </AppShell>
  );
}
