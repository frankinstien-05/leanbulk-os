'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  CalendarDays,
  Check,
  Dumbbell,
  SlidersHorizontal,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { MotionButton } from '@/components/motion/MotionButton';
import { useAppData } from '@/lib/store/AppDataProvider';

interface FeatureGuideItem {
  control: string;
  usage: string;
}

interface TourStep {
  tabLabel: string;
  kicker: string;
  title: string;
  showsSummary: string;
  controls: FeatureGuideItem[];
  routeHref: string;
  routeLabel: string;
  Icon: typeof BookOpen;
}

const TOUR_STEPS: TourStep[] = [
  {
    tabLabel: 'Start',
    kicker: 'SECTION 01 / 07 • APP OVERVIEW & TOP BAR',
    title: 'ZERO-START PERFORMANCE LAB',
    showsSummary:
      'Every metric starts at 0 so only your real logged data counts. Your top bar stays visible on every screen for instant actions and live sync telemetry.',
    controls: [
      {
        control: 'Header COACH Button',
        usage: 'Opens your live AI Coach anywhere for chat, voice Hold-to-Talk, or Gym Equipment Photo split generation.',
      },
      {
        control: 'Offline / Sync Pill',
        usage: 'Shows when gym-floor sets or habits are queued offline in IndexedDB; tap Sync Now once back online.',
      },
      {
        control: 'Theme Toggle (Sun/Moon)',
        usage: 'Switches between Swiss Archival Paper (Light) and Carbon Ink (Dark) with zero contrast loss.',
      },
      {
        control: 'Skip / Replay Anytime',
        usage: 'Close this manual anytime via Skip Tutorial, and reopen it whenever needed from Settings.',
      },
    ],
    routeHref: '/',
    routeLabel: 'Go to Today',
    Icon: BookOpen,
  },
  {
    tabLabel: 'Today',
    kicker: 'SECTION 02 / 07 • TODAY COMMAND CENTER (/)',
    title: 'HABITS, XP ENGINE & WEEKLY REVIEW',
    showsSummary:
      'Displays today’s Completion Ring, XP score (up to 115 XP/day), Day Rank badge (S-Rank >=90%, A-Rank, B-Rank, Reset), cumulative Level-Up tier, and streak counter.',
    controls: [
      {
        control: 'Habit Checkboxes (8 Habits)',
        usage: 'Tap boolean habits (Eggs+Milk, Pre-Gym Snack, Mobility, Sleep) for +XP popups & S-Rank confetti; Workout/Surplus/Protein auto-complete from logs.',
      },
      {
        control: '+250ml / +500ml Water Pills',
        usage: 'Instant hydration quick-adds right inside the Hydration 3L+ row without opening another modal.',
      },
      {
        control: 'Energy Rating (1–5) & Daily Field Note',
        usage: 'Logs recovery energy for fatigue detection and encrypts personal daily notes with AES-256-GCM.',
      },
      {
        control: 'Daily Protocol vs 30-Day Scorecard Tabs',
        usage: 'Switch to Scorecard to inspect your 30-day completion heatmap + Weekly Sunday Review card (Download PNG, Copy Markdown, Copy CSV).',
      },
    ],
    routeHref: '/',
    routeLabel: 'Open Today Tab',
    Icon: CalendarDays,
  },
  {
    tabLabel: 'Workout',
    kicker: 'SECTION 03 / 07 • WORKOUT LAB (/workout)',
    title: 'SETS, RPE, PLATES & AUTO-DELOAD',
    showsSummary:
      'Shows your Mon–Sun training split, working weights, double-progression rep targets, fatigue/deload status banner, and PR overload alerts.',
    controls: [
      {
        control: 'Day Pills (Mon–Sun)',
        usage: 'Switch days to preview upcoming sessions or log today’s workout split.',
      },
      {
        control: 'Auto-Rest Timer (60s / 90s / 150s / 180s)',
        usage: 'Auto-picks 150s for heavy compounds and 90s for isolations; tap Start/Reset for audio + vibration alerts.',
      },
      {
        control: 'Log Set + RPE (6–10)',
        usage: 'Enter reps and RPE per set. Hitting the top of the rep range triggers a Double-Progression PR weight bump prompt.',
      },
      {
        control: 'Plates Toggle & +kg Stepper',
        usage: 'Plates computes exact barbell plates needed per side; +kg lets you customize overload increments per exercise.',
      },
      {
        control: 'Swap Button & -10% Deload Banner',
        usage: 'Swap switches to a dumbbell/machine substitute when gym gear is busy; Deload Banner cuts weights 10% when consecutive high-RPE fatigue is detected.',
      },
    ],
    routeHref: '/workout',
    routeLabel: 'Open Workout Lab',
    Icon: Dumbbell,
  },
  {
    tabLabel: 'Fuel',
    kicker: 'SECTION 04 / 07 • FUEL & TIMELINE (/fuel)',
    title: 'MACROS, 9–5 MEALS & FRIDGE AI',
    showsSummary:
      'Displays today’s total kcal & protein against targets, 7-day rolling calorie/protein smoothing advice, your 9–5 meal schedule, and ad-hoc Extra Food logs.',
    controls: [
      {
        control: '7-Day Rolling Surplus Banner',
        usage: 'Compares your 7-day average intake vs target so you can smooth missed calories cleanly over the week.',
      },
      {
        control: '9–5 Meal Timeline Checkboxes',
        usage: 'Tap planned office/home meals to roll their kcal & protein into today and auto-trigger Surplus (+20 XP) & Protein (+20 XP).',
      },
      {
        control: 'Extra Food Logger (Text / Photo)',
        usage: 'Type natural meals ("2 masala dosa") or snap a plate photo (compressed <=150 KB WebP) for Gemini macro estimation and editable confirmation.',
      },
      {
        control: 'Fridge Plan Mode',
        usage: 'List available ingredients or snap a nutrition label/fridge photo to build a fast meal sized to your exact remaining kcal & protein gap.',
      },
    ],
    routeHref: '/fuel',
    routeLabel: 'Open Fuel Tab',
    Icon: Utensils,
  },
  {
    tabLabel: 'Body',
    kicker: 'SECTION 05 / 07 • BODY & TDEE ENGINE (/body)',
    title: 'BIOMETRICS, TRUE TDEE & SNAPSHOTS',
    showsSummary:
      'Shows your Weight Trajectory Chart with 7-Day Moving Average trendline, Formula vs Back-Solved True TDEE, Lean Composition Ratios, and 16-Week Milestone table.',
    controls: [
      {
        control: 'Clock Current Stats Form',
        usage: 'Log weight, height, age, waist/chest/arms/shoulders/thighs, goal phase, and weekly target pace; recalculates calories & protein automatically.',
      },
      {
        control: 'True TDEE Back-Solver Card',
        usage: 'Compares static formula TDEE against your real logged calorie-to-weight-change TDEE as check-ins accumulate.',
      },
      {
        control: '16-Week Milestone Rules',
        usage: 'Auto-flags 3-week weight stalls (<=0.1 kg → add ~300 kcal) and overly fast gain (>0.5 kg/wk → trim slightly).',
      },
      {
        control: 'Private Progress Snapshots',
        usage: 'Upload client-compressed (<=150 KB WebP) physique check-in photos stored strictly inside your RLS-isolated storage folder.',
      },
    ],
    routeHref: '/body',
    routeLabel: 'Open Body Tab',
    Icon: Activity,
  },
  {
    tabLabel: 'Ledger',
    kicker: 'SECTION 06 / 07 • LEDGER & GROCERY (/ledger)',
    title: 'MONTHLY BUDGET, GROCERY & GEAR',
    showsSummary:
      'Displays monthly nutrition spend vs your soft target & hard cap, gym fee tracking, weekly protein-efficiency grocery rankings, and prioritized gear.',
    controls: [
      {
        control: 'Monthly Budget | Grocery List | Gear Tabs',
        usage: 'Switch cleanly between monthly spending controls, weekly shopping checklists, and equipment priorities.',
      },
      {
        control: 'Edit Qty / Price & Add Food Extra',
        usage: 'Update quantities or local prices anytime; budget buffer warnings highlight when spend nears your hard cap.',
      },
      {
        control: 'Grocery List (₹ / 10g Protein)',
        usage: 'Ranks staple foods by cost per 10g protein with weekly quantities and interactive shopped checkmarks.',
      },
      {
        control: 'Gear Checklist (Must / Useful / Later / Skip)',
        usage: 'Marks owned gear and blocks overpriced supplements without cluttering daily workouts.',
      },
    ],
    routeHref: '/ledger',
    routeLabel: 'Open Ledger Tab',
    Icon: Wallet,
  },
  {
    tabLabel: 'Coach',
    kicker: 'SECTION 07 / 07 • AI COACH & SETTINGS (/settings)',
    title: 'VOICE COACH, GYM SCAN & PUSH CONTROLS',
    showsSummary:
      'Combines live AI Performance Coach controls with unit customization, 5-pour hydration alerts, Coach Memory, and encrypted backups.',
    controls: [
      {
        control: 'Hold-to-Talk Mic & Voice Loop',
        usage: 'Hold the mic button to speak, release to auto-send, and hear crisp replies across 4 free voices (US Direct, British Pro, F.R.I.D.A.Y., English US).',
      },
      {
        control: 'Capture Gym Equipment (Dumbbell Icon)',
        usage: 'Snap 1–4 photos of your gym machines/weights inside COACH to build a custom 7-day split tailored to your goal.',
      },
      {
        control: 'Confirm-First vs Autopilot + 1-Click Undo',
        usage: 'Approve proposed calorie/split/budget edits via Action Cards or auto-apply with instant Audit Log rollback.',
      },
      {
        control: 'Settings: Push, Units & Tutorial',
        usage: 'Sync Android lock-screen quick actions (Mark Done / +500ml / Snooze), edit Coach Memory, export ML-KEM-768 backups, or replay this full tutorial anytime.',
      },
    ],
    routeHref: '/settings',
    routeLabel: 'Open Settings',
    Icon: SlidersHorizontal,
  },
];

export function AppTourModal() {
  const { tourOpen, completeTour } = useAppData();
  const prefersReduced = useReducedMotion();
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (tourOpen) {
      setStepIdx(0);
    }
  }, [tourOpen]);

  if (!tourOpen) return null;

  const step = TOUR_STEPS[stepIdx];
  const Icon = step.Icon;
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  return (
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="LeanBulk OS Complete Functionality Tutorial"
        className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4"
      >
        <motion.div
          initial={prefersReduced ? false : { opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: prefersReduced ? 0.05 : 0.2 }}
          className="w-full max-w-xl editorial-card rounded bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface p-4 sm:p-6 flex flex-col gap-3.5 max-h-[92vh] overflow-y-auto"
        >
          {/* Top Bar with Skip */}
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-light-border-ink dark:border-dark-border-ink">
            <span className="editorial-border px-2 py-0.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-[11px] uppercase">
              {step.kicker}
            </span>
            <button
              type="button"
              onClick={() => void completeTour()}
              className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-[11px] uppercase text-light-muted dark:text-dark-muted hover:text-light-on-surface inline-flex items-center gap-1 shrink-0"
            >
              <span>Skip Tour</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Interactive Section Switcher Pills */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.tabLabel}
                type="button"
                onClick={() => setStepIdx(idx)}
                className={`px-2 py-1 rounded-sm font-mono text-[11px] uppercase shrink-0 border transition-colors ${
                  idx === stepIdx
                    ? 'border-transparent bg-light-on-canvas text-light-canvas dark:bg-dark-on-canvas dark:text-dark-canvas font-bold'
                    : idx < stepIdx
                      ? 'border-light-primary/40 bg-light-primary/10 text-light-primary dark:border-dark-primary/40 dark:text-dark-primary'
                      : 'border-light-border-ink/20 dark:border-dark-border-ink/35 bg-light-subtle/60 dark:bg-dark-subtle/60 text-light-muted dark:text-dark-muted'
                }`}
              >
                {idx + 1}. {s.tabLabel}
              </button>
            ))}
          </div>

          {/* Header & What This Tab Shows */}
          <div className="flex items-start gap-3">
            <div className="editorial-border p-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle text-light-primary dark:text-dark-primary shrink-0">
              <Icon className="w-5 h-5" />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <h2 className="font-headline text-headline-md uppercase tracking-tight">
                {step.title}
              </h2>
              <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
                <strong className="text-light-on-surface dark:text-dark-on-surface font-semibold">
                  What it shows:{' '}
                </strong>
                {step.showsSummary}
              </p>
            </div>
          </div>

          {/* Buttons & Sections Guide */}
          <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-3 flex flex-col gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-light-muted dark:text-dark-muted flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary" />
              BUTTONS &amp; SECTIONS USAGE
            </span>
            <ul className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
              {step.controls.map((item) => (
                <li key={item.control} className="py-2 first:pt-0.5 last:pb-0.5 flex flex-col gap-0.5">
                  <span className="font-mono text-label-sm uppercase font-bold text-light-primary dark:text-dark-primary">
                    {item.control}
                  </span>
                  <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {item.usage}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Footer Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-light-border-ink dark:border-dark-border-ink">
            <div className="flex items-center gap-2">
              {stepIdx > 0 && (
                <MotionButton
                  type="button"
                  onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                  className="editorial-border px-3 py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </MotionButton>
              )}
              <Link
                href={step.routeHref}
                onClick={() => void completeTour()}
                className="editorial-border px-3 py-2 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-label-sm uppercase inline-flex items-center gap-1 hover:bg-light-subtle"
              >
                {step.routeLabel}
              </Link>
            </div>

            {!isLast ? (
              <MotionButton
                type="button"
                magnetic
                onClick={() => setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                className="tactile-keycap px-4 py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1.5"
              >
                <span>Next Section</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </MotionButton>
            ) : (
              <MotionButton
                type="button"
                magnetic
                onClick={() => void completeTour()}
                className="tactile-keycap px-4 py-2 rounded-sm bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success font-mono text-label-sm uppercase inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>Finish &amp; Start</span>
              </MotionButton>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
