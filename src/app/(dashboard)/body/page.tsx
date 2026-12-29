'use client';

import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  Ruler,
  Scale,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/swiss/AppShell';
import { ExpandableSection } from '@/components/motion/ExpandableSection';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { MotionButton } from '@/components/motion/MotionButton';
import { computeAdaptiveTdeeAndRollingFuel } from '@/lib/intelligence';
import { computeMetabolicTargets } from '@/lib/scoring';
import { useAppData } from '@/lib/store/AppDataProvider';
import {
  cmToDisplayHeight,
  cmToDisplayMeasurement,
  displayMeasurementToCm,
  displayWeightToKg,
  formatMeasurement,
  formatWeight,
  kgToDisplayWeight,
  roundTo,
} from '@/lib/units';
import type { DayRank, GoalPhase } from '@/lib/types';

const WeightTrajectoryChart = dynamic(
  () => import('@/components/body/WeightTrajectoryChart').then((m) => m.WeightTrajectoryChart),
  {
    ssr: false,
    loading: () => (
      <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-3 h-64 flex items-center justify-center font-mono text-label-sm uppercase text-light-muted">
        LOADING TRAJECTORY CHART...
      </div>
    ),
  }
);

const MAX_PROGRESS_WEBP_BYTES = 150 * 1024;

async function decodeImageSource(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unable to decode image file.'));
    el.src = objectUrl;
  });

  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

async function compressProgressPhotoToWebP(file: File): Promise<{
  blob: Blob;
  sizeKb: number;
}> {
  const source = await decodeImageSource(file);
  try {
    let maxEdge = 1080;
    const encodeAt = async (edgeLimit: number, quality: number): Promise<Blob> => {
      const scale = Math.min(1, edgeLimit / Math.max(source.width, source.height));
      const width = Math.max(1, Math.round(source.width * scale));
      const height = Math.max(1, Math.round(source.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      source.draw(ctx, width, height);

      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('WebP encoding failed.'))),
          'image/webp',
          quality
        );
      });
    };

    let quality = 0.82;
    let blob = await encodeAt(maxEdge, quality);
    while (blob.size > MAX_PROGRESS_WEBP_BYTES && quality > 0.34) {
      quality = Math.max(0.3, quality - 0.12);
      blob = await encodeAt(maxEdge, quality);
    }

    while (blob.size > MAX_PROGRESS_WEBP_BYTES && maxEdge > 480) {
      maxEdge = Math.round(maxEdge * 0.75);
      blob = await encodeAt(maxEdge, 0.55);
    }

    return {
      blob,
      sizeKb: Math.max(1, Math.round(blob.size / 1024)),
    };
  } finally {
    source.cleanup();
  }
}

export default function BodyPage() {
  const {
    snapshot,
    clockBiometrics,
    logWeeklyWeighIn,
    uploadProgressSnapshot,
    deleteProgressSnapshot,
    setCoachOpen,
    sendCoachPrompt,
  } = useAppData();
  const prefs = snapshot.preferences;
  const latest = snapshot.biometrics[0];

  const [editingBio, setEditingBio] = useState(false);
  const [weightInput, setWeightInput] = useState(
    String(kgToDisplayWeight(latest?.weight_kg ?? 0, prefs.weight_unit))
  );
  const [targetWeightInput, setTargetWeightInput] = useState(
    String(kgToDisplayWeight(latest?.target_weight_kg ?? 0, prefs.weight_unit))
  );
  const [heightCmInput, setHeightCmInput] = useState(String(latest?.height_cm ?? 0));
  const [ageInput, setAgeInput] = useState(String(latest?.age_years ?? 0));
  const [sexInput, setSexInput] = useState<'male' | 'female' | 'unspecified'>(
    latest?.sex ?? 'unspecified'
  );
  const [goalPhase, setGoalPhase] = useState<GoalPhase>(latest?.goal_phase ?? 'lean_bulk');
  const [activityLevel, setActivityLevel] = useState(
    latest?.activity_level ?? 'moderately_active'
  );
  const [bodyFatInput, setBodyFatInput] = useState(
    latest?.body_fat_pct != null ? String(latest.body_fat_pct) : ''
  );
  const [weeklyRateInput, setWeeklyRateInput] = useState(
    String(kgToDisplayWeight(latest?.weekly_rate_kg ?? 0.25, prefs.weight_unit))
  );
  const [waistInput, setWaistInput] = useState(
    String(cmToDisplayMeasurement(latest?.waist_cm ?? 0, prefs.measurement_unit))
  );
  const [chestInput, setChestInput] = useState(
    String(cmToDisplayMeasurement(latest?.chest_cm ?? 0, prefs.measurement_unit))
  );
  const [armsInput, setArmsInput] = useState(
    String(cmToDisplayMeasurement(latest?.arms_cm ?? 0, prefs.measurement_unit))
  );
  const [shouldersInput, setShouldersInput] = useState(
    String(cmToDisplayMeasurement(latest?.shoulders_cm ?? 0, prefs.measurement_unit))
  );
  const [thighsInput, setThighsInput] = useState(
    String(cmToDisplayMeasurement(latest?.thighs_cm ?? 0, prefs.measurement_unit))
  );
  const [calorieOverride, setCalorieOverride] = useState('');
  const [proteinOverride, setProteinOverride] = useState('');

  // Weekly weigh-in logger state
  const nextPendingWeek =
    snapshot.weeklyMilestones.find((w) => w.morning_weight_kg === null)?.week_number ?? 0;
  const [weekToLog, setWeekToLog] = useState(nextPendingWeek);
  const [weekWeightInput, setWeekWeightInput] = useState(
    String(kgToDisplayWeight(latest?.weight_kg ?? 0, prefs.weight_unit))
  );
  const [weekPrNote, setWeekPrNote] = useState('');
  const [weekOverloadHit, setWeekOverloadHit] = useState(true);
  const [weekBudgetOk, setWeekBudgetOk] = useState(true);
  const [showWeighInTable, setShowWeighInTable] = useState(false);

  // Private Progress Snapshots state
  const snapshotInputRef = useRef<HTMLInputElement | null>(null);
  const [snapshotNote, setSnapshotNote] = useState('');
  const [snapshotWeightInput, setSnapshotWeightInput] = useState(
    latest && latest.weight_kg > 0
      ? String(kgToDisplayWeight(latest.weight_kg, prefs.weight_unit))
      : ''
  );
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [snapshotStatus, setSnapshotStatus] = useState<string | null>(null);
  const [bioFormError, setBioFormError] = useState<string | null>(null);

  const loggedWeeksCount = snapshot.weeklyMilestones.filter(
    (m) => m.morning_weight_kg !== null
  ).length;

  const hasValidProfile =
    (latest?.weight_kg ?? 0) > 0 && (latest?.height_cm ?? 0) > 0 && (latest?.age_years ?? 0) > 0;

  const metabolic = useMemo(
    () =>
      hasValidProfile
        ? computeMetabolicTargets({
            weightKg: latest!.weight_kg,
            heightCm: latest!.height_cm!,
            ageYears: latest!.age_years!,
            sex: latest?.sex ?? 'unspecified',
            activityLevel: latest?.activity_level ?? 'moderately_active',
            goalPhase: latest?.goal_phase ?? 'lean_bulk',
            weeklyRateKg: latest?.weekly_rate_kg ?? 0.25,
          })
        : { bmr: 0, tdee: 0, recommendedCalories: 0, proteinMinG: 0, proteinTargetG: 0 },
    [latest, hasValidProfile]
  );

  const tdeeSummary = useMemo(() => {
    const checkinsMap = new Map(snapshot.recentCheckins.map((c) => [c.checkin_date, c]));
    if (snapshot.todayCheckin) {
      checkinsMap.set(snapshot.todayCheckin.checkin_date, {
        checkin_date: snapshot.todayCheckin.checkin_date,
        total_xp: snapshot.todayCheckin.total_xp,
        completion_pct: snapshot.todayCheckin.completion_pct,
        day_rank: (snapshot.todayCheckin.day_rank ?? 'Reset') as DayRank,
        energy_rating: snapshot.todayCheckin.energy_rating,
      });
    }
    return computeAdaptiveTdeeAndRollingFuel(
      snapshot.biometrics,
      [...checkinsMap.values()],
      snapshot.recentExtraFoodLogs ?? snapshot.extraFoodLogs,
      snapshot.mealBlocks,
      {
        completedMealBlockIds: snapshot.completedMealBlockIds,
        todayDate: snapshot.todayDate,
        weeklyMilestones: snapshot.weeklyMilestones,
      }
    );
  }, [
    snapshot.biometrics,
    snapshot.recentCheckins,
    snapshot.todayCheckin,
    snapshot.recentExtraFoodLogs,
    snapshot.extraFoodLogs,
    snapshot.mealBlocks,
    snapshot.completedMealBlockIds,
    snapshot.todayDate,
    snapshot.weeklyMilestones,
  ]);

  const compositionRatios = useMemo(() => {
    const waist = latest?.waist_cm ?? 0;
    const chest = latest?.chest_cm ?? 0;
    const shoulders = latest?.shoulders_cm ?? 0;
    return {
      waistToChest: waist > 0 && chest > 0 ? roundTo(waist / chest, 2) : null,
      waistToShoulder: waist > 0 && shoulders > 0 ? roundTo(waist / shoulders, 2) : null,
    };
  }, [latest]);

  const chartData = useMemo(() => {
    const sortedMilestones = [...snapshot.weeklyMilestones].sort(
      (a, b) => a.week_number - b.week_number
    );
    const bioPoints = snapshot.biometrics
      .filter((b) => b.weight_kg > 0)
      .map((b) => ({
        ts: Date.parse(b.recorded_at),
        weight: kgToDisplayWeight(b.weight_kg, prefs.weight_unit),
      }))
      .filter((p) => Number.isFinite(p.ts));

    const trailingActuals: number[] = [];

    return sortedMilestones.map((m) => {
      const actual =
        m.morning_weight_kg !== null
          ? kgToDisplayWeight(m.morning_weight_kg, prefs.weight_unit)
          : null;

      let movingAvg: number | null = null;
      if (actual !== null) {
        trailingActuals.push(actual);
        if (trailingActuals.length > 7) trailingActuals.shift();

        if (m.weigh_in_date) {
          const endTs = Date.parse(`${m.weigh_in_date}T23:59:59Z`);
          const startTs = endTs - 7 * 86400000;
          const windowBios = bioPoints
            .filter((p) => p.ts >= startTs && p.ts <= endTs)
            .map((p) => p.weight);
          const sample = windowBios.length >= 2 ? windowBios : trailingActuals;
          movingAvg = roundTo(sample.reduce((s, v) => s + v, 0) / sample.length, 2);
        } else {
          movingAvg = roundTo(
            trailingActuals.reduce((s, v) => s + v, 0) / trailingActuals.length,
            2
          );
        }
      }

      return {
        week: `W${m.week_number}`,
        target: kgToDisplayWeight(m.target_weight_kg, prefs.weight_unit),
        actual,
        movingAvg,
      };
    });
  }, [snapshot.weeklyMilestones, snapshot.biometrics, prefs.weight_unit]);

  const latestLogged = [...snapshot.weeklyMilestones]
    .sort((a, b) => b.week_number - a.week_number)
    .find((m) => m.morning_weight_kg !== null);

  async function handleSaveBiometrics(e: React.FormEvent) {
    e.preventDefault();
    const rawWKg = displayWeightToKg(parseFloat(weightInput) || 0, prefs.weight_unit);
    const rawTKg = displayWeightToKg(parseFloat(targetWeightInput) || 0, prefs.weight_unit);
    const rawRKg = displayWeightToKg(parseFloat(weeklyRateInput) || 0.25, prefs.weight_unit);
    const rawHCm = parseFloat(heightCmInput) || 0;
    const rawAge = parseInt(ageInput, 10) || 0;

    if (rawWKg < 0 || rawWKg > 350 || rawTKg < 0 || rawTKg > 350 || rawHCm < 0 || rawHCm > 260 || rawAge < 0 || rawAge > 120) {
      setBioFormError(
        'Values out of realistic range (Weight 0–350 kg, Height 0–260 cm, Age 0–120). Please adjust and save.'
      );
      return;
    }
    setBioFormError(null);

    const wKg = roundTo(Math.min(350, Math.max(0, rawWKg)), 2);
    const tKg = roundTo(Math.min(350, Math.max(0, rawTKg)), 2);
    const rKg = roundTo(Math.min(2, Math.max(-2, rawRKg)), 2);
    const hCm = roundTo(Math.min(260, Math.max(0, rawHCm)), 1);
    const age = Math.min(120, Math.max(0, rawAge));

    const nextTargets =
      wKg > 0 && hCm > 0 && age > 0
        ? computeMetabolicTargets({
            weightKg: wKg,
            heightCm: hCm,
            ageYears: age,
            sex: sexInput,
            activityLevel,
            goalPhase,
            weeklyRateKg: rKg,
          })
        : {
            recommendedCalories: latest?.daily_calorie_target ?? 2850,
            proteinTargetG: latest?.daily_protein_target_g ?? 125,
          };

    const finalCalories = calorieOverride.trim()
      ? Math.min(10000, Math.max(0, parseInt(calorieOverride, 10) || 0))
      : nextTargets.recommendedCalories;
    const finalProtein = proteinOverride.trim()
      ? Math.min(500, Math.max(0, parseInt(proteinOverride, 10) || 0))
      : nextTargets.proteinTargetG;

    const parsedBodyFat = parseFloat(bodyFatInput);
    const bodyFatPct =
      Number.isFinite(parsedBodyFat) && parsedBodyFat >= 3 && parsedBodyFat <= 70
        ? roundTo(parsedBodyFat, 1)
        : null;

    await clockBiometrics({
      age_years: age,
      sex: sexInput,
      height_cm: hCm,
      weight_kg: wKg,
      body_fat_pct: bodyFatPct,
      body_type: latest?.body_type ?? 'custom',
      goal_phase: goalPhase,
      activity_level: activityLevel,
      target_weight_kg: tKg,
      weekly_rate_kg: rKg,
      daily_calorie_target: finalCalories,
      daily_protein_target_g: finalProtein,
      waist_cm: Math.min(300, Math.max(0, displayMeasurementToCm(parseFloat(waistInput) || 0, prefs.measurement_unit))),
      chest_cm: Math.min(300, Math.max(0, displayMeasurementToCm(parseFloat(chestInput) || 0, prefs.measurement_unit))),
      arms_cm: Math.min(300, Math.max(0, displayMeasurementToCm(parseFloat(armsInput) || 0, prefs.measurement_unit))),
      shoulders_cm: Math.min(300, Math.max(0, displayMeasurementToCm(parseFloat(shouldersInput) || 0, prefs.measurement_unit))),
      thighs_cm: Math.min(300, Math.max(0, displayMeasurementToCm(parseFloat(thighsInput) || 0, prefs.measurement_unit))),
      notes: 'Updated via Clock Current Stats',
    });
    setEditingBio(false);
  }

  async function handleLogWeek(e: React.FormEvent) {
    e.preventDefault();
    const rawWKg = displayWeightToKg(parseFloat(weekWeightInput) || 62.0, prefs.weight_unit);
    if (rawWKg < 25 || rawWKg > 350) {
      setBioFormError('Weekly weigh-in weight must be between 25 kg and 350 kg.');
      return;
    }
    setBioFormError(null);
    await logWeeklyWeighIn(Math.min(16, Math.max(1, weekToLog)), roundTo(rawWKg, 2), {
      hitOverload: weekOverloadHit,
      budgetAdhered: weekBudgetOk,
      topPrNote: weekPrNote.trim() || undefined,
    });
    setWeekPrNote('');
    setWeekToLog((w) => Math.min(16, w + 1));
  }

  async function handleProgressPhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSnapshotBusy(true);
    setSnapshotStatus('Compressing WebP (<=150 KB)...');
    try {
      const { blob, sizeKb } = await compressProgressPhotoToWebP(file);
      const parsedWeight = parseFloat(snapshotWeightInput);
      const weightKg =
        Number.isFinite(parsedWeight) && parsedWeight > 0
          ? displayWeightToKg(parsedWeight, prefs.weight_unit)
          : latest && latest.weight_kg > 0
            ? latest.weight_kg
            : null;

      setSnapshotStatus(`Uploading private ${sizeKb} KB WebP...`);
      await uploadProgressSnapshot(blob, snapshotNote, weightKg);
      setSnapshotNote('');
      setSnapshotStatus(`Saved private snapshot (${sizeKb} KB WebP).`);
    } catch (err) {
      setSnapshotStatus(err instanceof Error ? err.message : 'Progress snapshot upload failed.');
    } finally {
      setSnapshotBusy(false);
    }
  }

  const progressSnapshots = snapshot.progressSnapshots ?? [];
  const tdeeDelta =
    tdeeSummary.backSolvedTdee !== null && tdeeSummary.formulaTdee > 0
      ? tdeeSummary.backSolvedTdee - tdeeSummary.formulaTdee
      : null;

  return (
    <AppShell title="BODY & MILESTONES" subtitle="BIOMETRICS + 16-WEEK ENGINE">
      {/* Clock Current Stats (Biometrics Command Card) */}
      <section
        aria-label="Biometrics Command"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> SYNCED WITH AI COACH
            </span>
            <h2 className="font-headline text-headline-md-mobile uppercase">
              ATHLETE BIOMETRICS
            </h2>
          </div>
          <MotionButton
            type="button"
            magnetic
            onClick={() => {
              setEditingBio((v) => !v);
              setBioFormError(null);
            }}
            className="tactile-keycap min-h-[44px] md:min-h-0 px-3 py-2 md:py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1.5"
          >
            <Scale className="w-3.5 h-3.5" />
            {editingBio ? 'Cancel' : 'Clock Current Stats'}
          </MotionButton>
        </div>

        {bioFormError && (
          <div
            role="alert"
            className="editorial-border rounded-sm p-2.5 bg-light-danger/10 text-light-danger dark:text-dark-danger font-mono text-label-sm"
          >
            {bioFormError}
          </div>
        )}

        {!editingBio ? (
          <>
            {(latest?.weight_kg ?? 0) === 0 && (
              <div className="rounded-sm bg-light-warn/15 border-l-2 border-light-warn px-3 py-2.5">
                <span className="font-mono text-label-sm">
                  BODY STATS START AT 0 — CLICK &quot;CLOCK CURRENT STATS&quot; TO ENTER YOUR OWN
                  WEIGHT, HEIGHT, TARGET &amp; MEASUREMENTS.
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                  WEIGHT
                </span>
                <span className="font-mono text-headline-md-mobile font-bold tabular-nums">
                  {formatWeight(latest?.weight_kg ?? 0, prefs.weight_unit)}
                </span>
              </div>
              <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                  HEIGHT / AGE
                </span>
                <span className="font-mono text-headline-md-mobile font-bold tabular-nums">
                  {(latest?.height_cm ?? 0) > 0
                    ? cmToDisplayHeight(latest!.height_cm!, prefs.height_unit)
                    : `0 ${prefs.height_unit === 'ft_in' ? 'ft' : 'cm'}`}{' '}
                  • {latest?.age_years ?? 0}y
                </span>
              </div>
              <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                  BMR / TDEE
                </span>
                <span className="font-mono text-mono-md font-bold tabular-nums">
                  {metabolic.bmr.toLocaleString('en-US')} / {metabolic.tdee.toLocaleString('en-US')}
                </span>
              </div>
              <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                  TARGETS
                </span>
                <span className="font-mono text-mono-md font-bold tabular-nums">
                  {latest?.daily_calorie_target ?? 2850} kcal •{' '}
                  {latest?.daily_protein_target_g ?? 125}g P
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Ruler className="w-3.5 h-3.5" />
                Waist: {formatMeasurement(latest?.waist_cm ?? 0, prefs.measurement_unit)}
              </span>
              <span>Chest: {formatMeasurement(latest?.chest_cm ?? 0, prefs.measurement_unit)}</span>
              <span>Arms: {formatMeasurement(latest?.arms_cm ?? 0, prefs.measurement_unit)}</span>
              <span>
                Shoulders: {formatMeasurement(latest?.shoulders_cm ?? 0, prefs.measurement_unit)}
              </span>
              <span>Thighs: {formatMeasurement(latest?.thighs_cm ?? 0, prefs.measurement_unit)}</span>
              <span>
                Goal: {formatWeight(latest?.target_weight_kg ?? 0, prefs.weight_unit)} (+
                {formatWeight(latest?.weekly_rate_kg ?? 0.25, prefs.weight_unit)}/wk)
              </span>
            </div>

            {/* Lean Composition Ratios */}
            <div className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-2">
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                LEAN COMPOSITION RATIOS
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                      WAIST-TO-CHEST RATIO
                    </span>
                    <span className="font-mono text-[11px] text-light-muted dark:text-dark-muted">
                      Target ≤ 0.80 (lean upper-body taper)
                    </span>
                  </div>
                  <span className="font-mono text-headline-md-mobile font-bold tabular-nums shrink-0">
                    {compositionRatios.waistToChest !== null
                      ? compositionRatios.waistToChest.toFixed(2)
                      : '—'}
                  </span>
                </div>
                <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
                      WAIST-TO-SHOULDER RATIO
                    </span>
                    <span className="font-mono text-[11px] text-light-muted dark:text-dark-muted">
                      Target ≤ 0.65 (V-taper golden ratio ~0.62)
                    </span>
                  </div>
                  <span className="font-mono text-headline-md-mobile font-bold tabular-nums shrink-0">
                    {compositionRatios.waistToShoulder !== null
                      ? compositionRatios.waistToShoulder.toFixed(2)
                      : '—'}
                  </span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <form onSubmit={handleSaveBiometrics} className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Weight ({prefs.weight_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Target ({prefs.weight_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={targetWeightInput}
                onChange={(e) => setTargetWeightInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Weekly Rate ({prefs.weight_unit})
              </span>
              <input
                type="number"
                step="0.05"
                value={weeklyRateInput}
                onChange={(e) => setWeeklyRateInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">Height (cm)</span>
              <input
                type="number"
                min="0"
                value={heightCmInput}
                onChange={(e) => setHeightCmInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">Age</span>
              <input
                type="number"
                min="0"
                value={ageInput}
                onChange={(e) => setAgeInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Body Fat % (opt)
              </span>
              <input
                type="number"
                step="0.5"
                min="3"
                max="70"
                placeholder="Auto"
                value={bodyFatInput}
                onChange={(e) => setBodyFatInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">Phase</span>
              <select
                value={goalPhase}
                onChange={(e) => setGoalPhase(e.target.value as GoalPhase)}
                className="editorial-border px-2 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              >
                <option value="lean_bulk">Lean Bulk</option>
                <option value="maintenance">Maintenance</option>
                <option value="recomp">Recomp</option>
                <option value="cut">Cut</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Waist ({prefs.measurement_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={waistInput}
                onChange={(e) => setWaistInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Chest ({prefs.measurement_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={chestInput}
                onChange={(e) => setChestInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Arms ({prefs.measurement_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={armsInput}
                onChange={(e) => setArmsInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Shoulders ({prefs.measurement_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={shouldersInput}
                onChange={(e) => setShouldersInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Thighs ({prefs.measurement_unit})
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                value={thighsInput}
                onChange={(e) => setThighsInput(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">Sex (BMR)</span>
              <select
                value={sexInput}
                onChange={(e) => setSexInput(e.target.value as 'male' | 'female' | 'unspecified')}
                className="editorial-border px-2 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="unspecified">Unspecified</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Calorie Override (opt)
              </span>
              <input
                type="number"
                placeholder="Auto"
                value={calorieOverride}
                onChange={(e) => setCalorieOverride(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Protein Override g (opt)
              </span>
              <input
                type="number"
                placeholder="Auto"
                value={proteinOverride}
                onChange={(e) => setProteinOverride(e.target.value)}
                className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                Activity Multiplier
              </span>
              <select
                value={activityLevel}
                onChange={(e) => setActivityLevel(e.target.value)}
                className="editorial-border px-2 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md"
              >
                <option value="lightly_active">Lightly Active (1.375x)</option>
                <option value="moderately_active">Moderately Active (1.55x)</option>
                <option value="very_active">Very Active (1.725x)</option>
              </select>
            </label>
            <MotionButton
              type="submit"
              magnetic
              outerClassName="col-span-2 sm:col-span-3 w-full"
              className="w-full min-h-[44px] md:min-h-0 tactile-keycap py-2 rounded-sm bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success font-headline text-label-lg uppercase inline-flex items-center justify-center"
            >
              Save Stats &amp; Sync Targets with AI Coach
            </MotionButton>
          </form>
        )}
      </section>

      {/* True TDEE Back-Solver Card */}
      <section
        aria-label="True TDEE Back-Solver"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted inline-flex items-center gap-1">
              <Activity className="w-3.5 h-3.5" /> ADAPTIVE ENERGY ENGINE
            </span>
            <h2 className="font-headline text-headline-md-mobile uppercase">
              TRUE TDEE BACK-SOLVER
            </h2>
          </div>
          <span
            className={`editorial-border px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
              tdeeSummary.confidence === 'calibrated'
                ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                : 'bg-light-warn/20 text-light-ink dark:text-dark-ink'
            }`}
          >
            {tdeeSummary.confidence === 'calibrated' ? 'CALIBRATED' : 'EARLY ESTIMATE'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              FORMULA TDEE
            </span>
            <span className="font-mono text-headline-md-mobile font-bold tabular-nums">
              {tdeeSummary.formulaTdee > 0
                ? `${tdeeSummary.formulaTdee.toLocaleString('en-US')} kcal`
                : '—'}
            </span>
          </div>
          <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              BACK-SOLVED TDEE
            </span>
            <span className="font-mono text-headline-md-mobile font-bold tabular-nums text-light-primary dark:text-dark-primary">
              {tdeeSummary.backSolvedTdee !== null
                ? `${tdeeSummary.backSolvedTdee.toLocaleString('en-US')} kcal`
                : 'Calibrating...'}
            </span>
            {tdeeDelta !== null && (
              <span className="font-mono text-[11px] text-light-muted dark:text-dark-muted block tabular-nums">
                {tdeeDelta >= 0 ? `+${tdeeDelta}` : tdeeDelta} kcal vs formula
              </span>
            )}
          </div>
          <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-3">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
              7-DAY ROLLING AVG
            </span>
            <span className="font-mono text-mono-md font-bold tabular-nums block">
              {tdeeSummary.rollingAvgKcal.toLocaleString('en-US')} kcal •{' '}
              {tdeeSummary.rollingAvgProteinG}g P
            </span>
            <span className="font-mono text-[11px] text-light-muted dark:text-dark-muted tabular-nums">
              {tdeeSummary.rollingWeightAvgKg !== null
                ? `Avg wt ${formatWeight(tdeeSummary.rollingWeightAvgKg, prefs.weight_unit)}`
                : `${tdeeSummary.rollingDaysCount}d intake logged`}
            </span>
          </div>
        </div>

        <p className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 font-mono text-label-sm text-light-muted dark:text-dark-muted">
          {tdeeSummary.balancingNote}
        </p>
      </section>

      {/* 16-Week Trajectory Chart (Recharts + 7-Day Moving Avg) */}
      <section
        aria-label="16-Week Trajectory"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              WEEK {latestLogged?.week_number ?? 0} OF 16
            </span>
            <h2 className="font-headline text-headline-md-mobile uppercase">
              16-WEEK WEIGHT TRAJECTORY ({prefs.weight_unit.toUpperCase()})
            </h2>
          </div>
          <span
            className={`editorial-border px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
              latestLogged?.status.includes('Stalled')
                ? 'bg-light-danger text-light-on-danger'
                : latestLogged?.status.includes('Too fast')
                  ? 'bg-light-warn text-light-on-warn'
                  : 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
            }`}
          >
            {latestLogged?.status ?? 'On Track'}
          </span>
        </div>

        <WeightTrajectoryChart data={chartData} unitLabel={prefs.weight_unit} />

        <div className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
            {latestLogged?.status.includes('Stalled')
              ? 'Stalled 3 wks (<=0.1 kg gain) — add ~300 kcal cleanly.'
              : latestLogged?.status.includes('Too fast')
                ? 'Gain >0.5 kg/wk — trim ~150 kcal to stay lean.'
                : `Pace on track at ${latest?.daily_calorie_target ?? 2850} kcal/day.`}
          </span>
          <button
            type="button"
            onClick={() => {
              setCoachOpen(true);
              void sendCoachPrompt(
                'Analyze my 16-week weight trajectory and check if my calories need adjusting.'
              );
            }}
            className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase shrink-0"
          >
            Ask Coach
          </button>
        </div>
      </section>

      {/* Private Progress Snapshots (RLS Signed URLs + <=150 KB Client WebP Compression) */}
      <section
        aria-label="Private Progress Snapshots"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted inline-flex items-center gap-1">
              <Lock className="w-3.5 h-3.5" /> RLS-PRIVATE SIGNED PREVIEWS • WEBP ≤150 KB
            </span>
            <h2 className="font-headline text-headline-md-mobile uppercase">
              PRIVATE PROGRESS SNAPSHOTS
            </h2>
          </div>
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted tabular-nums">
            {progressSnapshots.length} SAVED
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <label className="sm:col-span-5 flex flex-col gap-1 min-w-0">
            <span className="font-mono text-label-sm uppercase text-light-muted">
              Pose / Check-In Note
            </span>
            <input
              type="text"
              maxLength={240}
              placeholder="e.g. Fasted morning front relaxed"
              value={snapshotNote}
              onChange={(e) => setSnapshotNote(e.target.value)}
              className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md w-full"
            />
          </label>
          <label className="sm:col-span-3 flex flex-col gap-1 min-w-0">
            <span className="font-mono text-label-sm uppercase text-light-muted">
              Weight ({prefs.weight_unit})
            </span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="350"
              placeholder="Optional"
              value={snapshotWeightInput}
              onChange={(e) => setSnapshotWeightInput(e.target.value)}
              className="editorial-border min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md w-full"
            />
          </label>
          <div className="sm:col-span-4">
            <input
              ref={snapshotInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleProgressPhotoSelected(e)}
              className="hidden"
              aria-label="Upload progress snapshot photo"
            />
            <MotionButton
              type="button"
              magnetic
              outerClassName="w-full"
              disabled={snapshotBusy}
              onClick={() => snapshotInputRef.current?.click()}
              className="w-full min-h-[44px] md:min-h-0 tactile-keycap py-2 px-3 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Camera className="w-3.5 h-3.5" />
              {snapshotBusy ? 'Compressing...' : 'Add Progress Photo'}
            </MotionButton>
          </div>
        </div>

        {snapshotStatus && (
          <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
            {snapshotStatus}
          </p>
        )}

        {progressSnapshots.length === 0 ? (
          <div className="rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 p-3 font-mono text-label-sm text-light-muted dark:text-dark-muted">
            No progress snapshots logged yet. Photos are compressed client-side to ≤150 KB WebP and
            stored behind private user-scoped RLS signed URLs.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
            {progressSnapshots.map((snap) => (
              <article
                key={snap.id}
                className="editorial-border rounded-sm bg-light-subtle/40 dark:bg-dark-subtle/40 overflow-hidden flex flex-col"
              >
                <div className="aspect-[4/3] bg-light-canvas dark:bg-dark-canvas relative flex items-center justify-center overflow-hidden border-b border-light-border-ink/15 dark:border-dark-border-ink/25">
                  {snap.signed_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={snap.signed_url}
                      alt={snap.note || `Progress snapshot ${snap.snapshot_date}`}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-mono text-label-sm uppercase text-light-muted">
                      PRIVATE SNAPSHOT
                    </span>
                  )}
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-sm bg-light-canvas/90 dark:bg-dark-canvas/90 editorial-border font-mono text-[10px] uppercase tabular-nums">
                    {snap.snapshot_date}
                  </span>
                </div>
                <div className="p-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-label-sm font-bold block tabular-nums">
                      {snap.weight_kg !== null
                        ? formatWeight(snap.weight_kg, prefs.weight_unit)
                        : 'Weight unlogged'}
                    </span>
                    <span className="font-body text-body-md text-light-muted dark:text-dark-muted block truncate">
                      {snap.note || 'Progress check-in'}
                    </span>
                  </div>
                  <MotionButton
                    type="button"
                    tooltip={`Delete snapshot ${snap.snapshot_date}`}
                    aria-label={`Delete snapshot ${snap.snapshot_date}`}
                    onClick={() => void deleteProgressSnapshot(snap.id)}
                    className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-2 md:p-1.5 rounded-sm text-light-danger dark:text-dark-danger hover:bg-light-danger/10 shrink-0 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </MotionButton>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Log Weekly Fasted Weigh-In */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline text-headline-md-mobile uppercase">
            LOG WEEKLY FASTED WEIGH-IN
          </h2>
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted tabular-nums">
            {loggedWeeksCount}/16 WEEKS LOGGED
          </span>
        </div>

        <form onSubmit={handleLogWeek} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">Week #</span>
            <input
              type="number"
              min={1}
              max={16}
              value={weekToLog}
              onChange={(e) => setWeekToLog(Number(e.target.value) || 1)}
              className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">
              Weight ({prefs.weight_unit})
            </span>
            <input
              type="number"
              step="0.1"
              value={weekWeightInput}
              onChange={(e) => setWeekWeightInput(e.target.value)}
              className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md"
            />
          </label>
          <label className="col-span-2 flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">Top Lift PR</span>
            <input
              type="text"
              placeholder="e.g. Incline DB 22.5kg × 10"
              value={weekPrNote}
              onChange={(e) => setWeekPrNote(e.target.value)}
              className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md"
            />
          </label>
          <label className="flex items-center gap-2 font-mono text-label-sm">
            <input
              type="checkbox"
              checked={weekOverloadHit}
              onChange={(e) => setWeekOverloadHit(e.target.checked)}
            />
            Overload Hit
          </label>
          <label className="flex items-center gap-2 font-mono text-label-sm">
            <input
              type="checkbox"
              checked={weekBudgetOk}
              onChange={(e) => setWeekBudgetOk(e.target.checked)}
            />
            Budget OK
          </label>
          <MotionButton
            type="submit"
            magnetic
            outerClassName="col-span-2 w-full"
            className="w-full tactile-keycap py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center"
          >
            Record Week {weekToLog}
          </MotionButton>
        </form>

        {/* Collapsible 16-Week Weigh-In Log Table */}
        <div className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-3">
          <MotionButton
            type="button"
            aria-expanded={showWeighInTable}
            onClick={() => setShowWeighInTable((v) => !v)}
            className="w-full min-h-[44px] md:min-h-0 py-2 px-3 rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 flex items-center justify-between font-mono text-label-sm uppercase hover:bg-light-subtle dark:hover:bg-dark-subtle transition-colors"
          >
            <span>
              {showWeighInTable ? 'Hide' : 'Show'} 16-Week Weigh-In Log (
              {snapshot.weeklyMilestones.length} rows)
            </span>
            <MorphIcon
              active={showWeighInTable}
              inactiveIcon={<ChevronDown className="w-4 h-4" />}
              activeIcon={<ChevronUp className="w-4 h-4" />}
              className="w-4 h-4"
            />
          </MotionButton>

          <ExpandableSection open={showWeighInTable}>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-label-sm tabular-nums">
                <thead>
                  <tr className="border-b border-light-border-ink/25 dark:border-dark-border-ink/35 text-light-muted dark:text-dark-muted">
                    <th className="py-2 pr-2">WK</th>
                    <th className="py-2 pr-2">ACTUAL</th>
                    <th className="py-2 pr-2">TARGET</th>
                    <th className="py-2 pr-2">DELTA</th>
                    <th className="py-2 pr-2">STATUS</th>
                    <th className="py-2">PR / NOTE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border-ink/10 dark:divide-dark-border-ink/20">
                  {snapshot.weeklyMilestones.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-2 font-bold">
                        W{String(row.week_number).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 pr-2">
                        {row.morning_weight_kg !== null
                          ? formatWeight(row.morning_weight_kg, prefs.weight_unit)
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-2 text-light-muted dark:text-dark-muted">
                        {formatWeight(row.target_weight_kg, prefs.weight_unit)}
                      </td>
                      <td className="py-2.5 pr-2">
                        {row.weekly_change_kg !== null
                          ? `${row.weekly_change_kg >= 0 ? '+' : ''}${kgToDisplayWeight(row.weekly_change_kg, prefs.weight_unit)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-2">{row.status}</td>
                      <td className="py-2.5">{row.top_pr_note ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ExpandableSection>
        </div>
      </section>
    </AppShell>
  );
}
