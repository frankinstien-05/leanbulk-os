'use client';

import { useMemo, useState } from 'react';
import { CalendarCheck, Check, Copy, Download, FileSpreadsheet } from 'lucide-react';
import { MotionButton } from '@/components/motion/MotionButton';
import { buildWeeklySundayReview } from '@/lib/intelligence';
import { getLiveThemeTokens, type ThemePalette } from '@/lib/theme-tokens';
import { useAppData } from '@/lib/store/AppDataProvider';
import { formatWeight } from '@/lib/units';

interface WeeklyReviewCardProps {
  compact?: boolean;
}

function renderEditorialPosterPng(
  review: ReturnType<typeof buildWeeklySundayReview>,
  displayName: string,
  streakDays: number,
  weightUnit: 'kg' | 'lb',
  palette: ThemePalette
): string {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Swiss Editorial Live-Theme Poster Background
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, width, height);

  // Outer Editorial Frame
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  // Accent Top Band
  ctx.fillStyle = palette.accentPrimary;
  ctx.fillRect(36, 36, width - 72, 22);

  // Header Badge & Title
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `bold 26px ${palette.fontMono}`;
  ctx.fillText('LEANBULK OS // WEEKLY SUNDAY REVIEW', 84, 120);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `24px ${palette.fontMono}`;
  ctx.fillText(`${displayName.toUpperCase()} • ${review.weekRangeLabel}`, 84, 162);

  // Hairline Rule
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(84, 194);
  ctx.lineTo(width - 84, 194);
  ctx.stroke();

  // Hero Rank & XP Block
  ctx.fillStyle = palette.surface;
  ctx.fillRect(84, 230, width - 168, 200);
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 3;
  ctx.strokeRect(84, 230, width - 168, 200);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `bold 22px ${palette.fontMono}`;
  ctx.fillText('CONSISTENCY & RANK', 120, 276);

  ctx.fillStyle = palette.accentPrimary;
  ctx.font = `bold 72px ${palette.fontHeadline}`;
  ctx.fillText(`${review.sRankDays} S-RANK DAYS`, 120, 356);

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `24px ${palette.fontMono}`;
  ctx.fillText(
    `${review.aRankDays} A-Rank • ${review.avgCompletionPct}% Avg • ${review.totalWeeklyXp} XP • ${streakDays}D Streak`,
    120,
    404
  );

  // 2x2 Metric Grid
  const cardW = (width - 168 - 28) / 2;
  const cardH = 220;
  const gridCards = [
    {
      label: '7-DAY AVG FUEL',
      value: `${review.avgKcal.toLocaleString('en-US')} KCAL`,
      sub: `${review.avgProteinG}g protein / day (Target ${review.targetProteinG}g)`,
    },
    {
      label: 'WEIGHT TRAJECTORY',
      value:
        review.latestWeightKg !== null
          ? formatWeight(review.latestWeightKg, weightUnit)
          : 'UNLOGGED',
      sub:
        review.weightChangeKg !== null
          ? `${review.weightChangeKg >= 0 ? '+' : ''}${formatWeight(review.weightChangeKg, weightUnit)} vs +${formatWeight(review.targetWeeklyRateKg, weightUnit)}/wk`
          : `Target pace +${formatWeight(review.targetWeeklyRateKg, weightUnit)}/wk`,
    },
    {
      label: 'TRAINING VOLUME',
      value: `${review.totalSetsLast7Days} SETS`,
      sub: `${review.prSetsLast7Days} PR sets logged in 7 days`,
    },
    {
      label: 'FATIGUE VERDICT',
      value: review.fatigueStatus.replace('_', ' ').toUpperCase(),
      sub: review.fatigueStatus === 'deload_recommended' ? 'Deload -10% suggested' : 'CNS & recovery tracked',
    },
  ];

  gridCards.forEach((card, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 84 + col * (cardW + 28);
    const y = 464 + row * (cardH + 28);

    ctx.fillStyle = palette.surface;
    ctx.fillRect(x, y, cardW, cardH);
    ctx.strokeStyle = palette.borderInk;
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, cardW, cardH);

    ctx.fillStyle = palette.textMuted;
    ctx.font = `bold 20px ${palette.fontMono}`;
    ctx.fillText(card.label, x + 28, y + 48);

    ctx.fillStyle = palette.textPrimary;
    ctx.font = `bold 42px ${palette.fontHeadline}`;
    ctx.fillText(card.value, x + 28, y + 118);

    ctx.fillStyle = palette.textMuted;
    ctx.font = `20px ${palette.fontMono}`;
    ctx.fillText(card.sub.slice(0, 38), x + 28, y + 178);
  });

  // Verdict Footer Card
  ctx.fillStyle = palette.subtle;
  ctx.fillRect(84, 960, width - 168, 240);
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 3;
  ctx.strokeRect(84, 960, width - 168, 240);

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `bold 22px ${palette.fontMono}`;
  ctx.fillText('WEEKLY VERDICT & COACH AUDIT', 120, 1014);

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `26px ${palette.fontBody}`;
  ctx.fillText(review.adherenceVerdict.slice(0, 62), 120, 1072);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `24px ${palette.fontBody}`;
  ctx.fillText(review.fatigueVerdict.slice(0, 66), 120, 1134);

  // Footer Signature
  ctx.fillStyle = palette.textMuted;
  ctx.font = `20px ${palette.fontMono}`;
  ctx.fillText('SWISS PERFORMANCE LAB • ZERO BLOAT • PROGRESSIVE OVERLOAD', 84, 1266);

  return canvas.toDataURL('image/png');
}

export function WeeklyReviewCard({ compact = false }: WeeklyReviewCardProps) {
  const { snapshot } = useAppData();
  const [copiedMode, setCopiedMode] = useState<'md' | 'csv' | null>(null);
  const [exportingPng, setExportingPng] = useState(false);

  const review = useMemo(() => buildWeeklySundayReview(snapshot), [snapshot]);
  const weightUnit = snapshot.preferences.weight_unit;

  async function handleCopy(mode: 'md' | 'csv') {
    const content = mode === 'md' ? review.markdownSummary : review.csvSummary;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  async function handleDownloadPng() {
    setExportingPng(true);
    try {
      if (typeof document !== 'undefined' && 'fonts' in document) {
        await document.fonts.ready.catch(() => {});
      }
      const palette = getLiveThemeTokens();
      const dataUrl = renderEditorialPosterPng(
        review,
        snapshot.displayName || 'Athlete',
        snapshot.streakDays,
        weightUnit,
        palette
      );
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `leanbulk-review-${snapshot.todayDate}-${palette.mode}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setExportingPng(false);
    }
  }

  return (
    <section
      aria-label="Weekly Sunday Review"
      className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary">
            <CalendarCheck className="w-3.5 h-3.5" />
            WEEKLY SUNDAY REVIEW
          </span>
          <h2 className="font-headline text-headline-md-mobile uppercase">
            7-DAY PERFORMANCE AUDIT
          </h2>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
            {review.weekRangeLabel}
          </span>
        </div>

        <span
          className={`editorial-border px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase shrink-0 ${
            review.fatigueStatus === 'deload_recommended'
              ? 'bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn'
              : review.fatigueStatus === 'monitor'
                ? 'bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface'
                : 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
          }`}
        >
          {review.fatigueStatus.replace('_', ' ')}
        </span>
      </div>

      {/* Swiss Editorial 2x2 / 4-col Telemetry Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2.5 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
        <div className="editorial-border rounded-sm bg-light-subtle/50 dark:bg-dark-subtle/50 p-2.5 min-w-0">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
            7D AVG FUEL
          </span>
          <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
            {review.avgKcal.toLocaleString('en-US')} kcal
          </span>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
            {review.avgProteinG}g / {review.targetProteinG}g P
          </span>
        </div>

        <div className="editorial-border rounded-sm bg-light-subtle/50 dark:bg-dark-subtle/50 p-2.5 min-w-0">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
            RANK &amp; XP
          </span>
          <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
            {review.sRankDays} S-Rank
          </span>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
            {review.avgCompletionPct}% • {review.totalWeeklyXp} XP
          </span>
        </div>

        <div className="editorial-border rounded-sm bg-light-subtle/50 dark:bg-dark-subtle/50 p-2.5 min-w-0">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
            WEIGHT PACE
          </span>
          <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
            {review.weightChangeKg !== null
              ? `${review.weightChangeKg >= 0 ? '+' : ''}${formatWeight(review.weightChangeKg, weightUnit)}`
              : review.latestWeightKg !== null
                ? formatWeight(review.latestWeightKg, weightUnit)
                : 'Unlogged'}
          </span>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
            Target +{formatWeight(review.targetWeeklyRateKg, weightUnit)}/wk
          </span>
        </div>

        <div className="editorial-border rounded-sm bg-light-subtle/50 dark:bg-dark-subtle/50 p-2.5 min-w-0">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted block">
            SETS &amp; PRS
          </span>
          <span className="font-mono text-mono-md font-bold tabular-nums block truncate">
            {review.totalSetsLast7Days} Sets
          </span>
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums block truncate">
            {review.prSetsLast7Days} PRs (7d)
          </span>
        </div>
      </div>

      {!compact && (
        <div className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-1">
          <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
            {review.adherenceVerdict}
          </p>
          <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
            {review.fatigueVerdict}
          </p>
        </div>
      )}

      {/* Export Controls */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <MotionButton
          type="button"
          magnetic
          onClick={handleDownloadPng}
          disabled={exportingPng}
          className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          {exportingPng ? 'RENDERING...' : 'Download PNG Card'}
        </MotionButton>

        <MotionButton
          type="button"
          onClick={() => void handleCopy('md')}
          className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1.5 hover:bg-light-canvas dark:hover:bg-dark-canvas"
        >
          {copiedMode === 'md' ? <Check className="w-3.5 h-3.5 text-light-success dark:text-dark-success" /> : <Copy className="w-3.5 h-3.5" />}
          {copiedMode === 'md' ? 'Copied MD' : 'Copy Markdown'}
        </MotionButton>

        <MotionButton
          type="button"
          onClick={() => void handleCopy('csv')}
          className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1.5 hover:bg-light-canvas dark:hover:bg-dark-canvas"
        >
          {copiedMode === 'csv' ? <Check className="w-3.5 h-3.5 text-light-success dark:text-dark-success" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
          {copiedMode === 'csv' ? 'Copied CSV' : 'Copy CSV'}
        </MotionButton>
      </div>
    </section>
  );
}
