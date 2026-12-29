'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { MotionButton } from '@/components/motion/MotionButton';
import { getLiveThemeTokens, type ThemePalette } from '@/lib/theme-tokens';
import type { DayRank, Habit } from '@/lib/types';

export interface ScorecardExportInput {
  displayName: string;
  todayDate: string;
  scorecardAvgPct: number;
  todayDayRank: DayRank;
  habits: Habit[];
  completedHabitIds: string[];
  habit30DayCounts: Record<string, number>;
  recentCheckins: Array<{
    checkin_date: string;
    day_rank: DayRank;
    completion_pct: number;
  }>;
}

export function renderScorecardPng(
  data: ScorecardExportInput,
  palette: ThemePalette
): string {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // Canvas backdrop
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, width, height);

  // Outer frame + vermilion band
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  ctx.fillStyle = palette.accentPrimary;
  ctx.fillRect(36, 36, width - 72, 20);

  // Header
  ctx.fillStyle = palette.textMuted;
  ctx.font = `700 22px ${palette.fontMono}`;
  ctx.fillText('LEANBULK OS // 30-DAY CONSISTENCY SCORECARD', 84, 110);

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 44px ${palette.fontHeadline}`;
  ctx.fillText(
    `${data.displayName.toUpperCase()} — ${data.scorecardAvgPct}% AVG`,
    84,
    164
  );

  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 20px ${palette.fontMono}`;
  ctx.fillText(
    `DATE: ${data.todayDate}  •  TODAY: ${data.todayDayRank.toUpperCase()}  •  THEME: ${palette.mode.toUpperCase()}`,
    84,
    200
  );

  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(84, 224);
  ctx.lineTo(width - 84, 224);
  ctx.stroke();

  // Habit Consistency Card + Hard Offset Shadow
  const cardX = 84;
  const cardY = 256;
  const cardW = width - 168;
  const cardH = 510;

  ctx.fillStyle = palette.borderInk;
  ctx.fillRect(cardX + 6, cardY + 6, cardW, cardH);
  ctx.fillStyle = palette.surface;
  ctx.fillRect(cardX, cardY, cardW, cardH);
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 3;
  ctx.strokeRect(cardX, cardY, cardW, cardH);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `700 20px ${palette.fontMono}`;
  ctx.fillText('30-DAY HABIT EXECUTION BARS', cardX + 28, cardY + 42);

  const completedSet = new Set(data.completedHabitIds);
  const rows = data.habits.filter((h) => h.is_active).slice(0, 6);
  const barTrackX = cardX + 320;
  const barTrackW = cardW - 430;

  rows.forEach((h, idx) => {
    const rowY = cardY + 92 + idx * 66;
    const hitCount = Math.min(
      30,
      (data.habit30DayCounts[h.id] ?? 0) + (completedSet.has(h.id) ? 1 : 0)
    );
    const pct = Math.round((hitCount / 30) * 100);

    ctx.fillStyle = palette.textPrimary;
    ctx.font = `600 22px ${palette.fontBody}`;
    ctx.fillText(h.title.slice(0, 24), cardX + 28, rowY + 18);

    // Track
    ctx.fillStyle = palette.subtle;
    ctx.fillRect(barTrackX, rowY, barTrackW, 22);
    ctx.strokeStyle = palette.borderInk;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barTrackX, rowY, barTrackW, 22);

    // Fill
    ctx.fillStyle = pct >= 80 ? palette.signalSuccess : palette.accentPrimary;
    const fillW = Math.round((barTrackW * Math.min(100, pct)) / 100);
    if (fillW > 0) {
      ctx.fillRect(barTrackX, rowY, fillW, 22);
    }

    ctx.fillStyle = palette.textMuted;
    ctx.font = `700 20px ${palette.fontMono}`;
    ctx.fillText(`${hitCount}/30`, cardX + cardW - 92, rowY + 18);
  });

  // 30-Day Rank Matrix Card
  const matrixX = 84;
  const matrixY = 804;
  const matrixW = width - 168;
  const matrixH = 380;

  ctx.fillStyle = palette.borderInk;
  ctx.fillRect(matrixX + 6, matrixY + 6, matrixW, matrixH);
  ctx.fillStyle = palette.surface;
  ctx.fillRect(matrixX, matrixY, matrixW, matrixH);
  ctx.strokeStyle = palette.borderInk;
  ctx.lineWidth = 3;
  ctx.strokeRect(matrixX, matrixY, matrixW, matrixH);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `700 20px ${palette.fontMono}`;
  ctx.fillText('30-DAY RANK MATRIX (10×3 GRID)', matrixX + 28, matrixY + 42);

  // Legend
  const legendItems: Array<{ label: string; color: string }> = [
    { label: 'S-RANK', color: palette.accentPrimary },
    { label: 'A-RANK', color: palette.signalSuccess },
    { label: 'B-RANK', color: palette.signalWarn },
    { label: 'RESET / EMPTY', color: palette.subtle },
  ];
  let lx = matrixX + 430;
  legendItems.forEach((leg) => {
    ctx.fillStyle = leg.color;
    ctx.fillRect(lx, matrixY + 26, 18, 18);
    ctx.strokeStyle = palette.borderInk;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(lx, matrixY + 26, 18, 18);
    ctx.fillStyle = palette.textMuted;
    ctx.font = `600 15px ${palette.fontMono}`;
    ctx.fillText(leg.label, lx + 24, matrixY + 41);
    lx += leg.label.length * 9 + 46;
  });

  // 30 cells: (29 - recent.length) empty + recentCheckins + today
  const cells: Array<'S-Rank' | 'A-Rank' | 'B-Rank' | 'Reset' | 'Empty'> = [];
  const empties = Math.max(0, 29 - data.recentCheckins.length);
  for (let i = 0; i < empties; i += 1) cells.push('Empty');
  for (const day of data.recentCheckins.slice(-29)) cells.push(day.day_rank);
  cells.push(data.todayDayRank);

  const cols = 10;
  const gap = 14;
  const cellW = Math.floor((matrixW - 56 - gap * (cols - 1)) / cols);
  const cellH = 68;

  cells.slice(0, 30).forEach((rank, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = matrixX + 28 + col * (cellW + gap);
    const cy = matrixY + 78 + row * (cellH + 18);

    ctx.fillStyle =
      rank === 'S-Rank'
        ? palette.accentPrimary
        : rank === 'A-Rank'
          ? palette.signalSuccess
          : rank === 'B-Rank'
            ? palette.signalWarn
            : palette.subtle;
    ctx.fillRect(cx, cy, cellW, cellH);

    ctx.strokeStyle = palette.borderInk;
    ctx.lineWidth = idx === 29 ? 3 : 1.5;
    ctx.strokeRect(cx, cy, cellW, cellH);

    ctx.fillStyle =
      rank === 'S-Rank'
        ? palette.accentPrimaryFg
        : rank === 'A-Rank' || rank === 'B-Rank'
          ? palette.mode === 'dark'
            ? '#121210'
            : '#FFFFFF'
          : palette.textMuted;
    ctx.font = `700 18px ${palette.fontMono}`;
    const shortLabel =
      rank === 'S-Rank' ? 'S' : rank === 'A-Rank' ? 'A' : rank === 'B-Rank' ? 'B' : rank === 'Reset' ? 'R' : '—';
    ctx.fillText(shortLabel, cx + Math.floor(cellW / 2) - 6, cy + 41);
  });

  // Footer
  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 18px ${palette.fontMono}`;
  ctx.fillText(
    'SWISS EDITORIAL PERFORMANCE LAB  •  LIVE THEME TOKEN EXPORT',
    84,
    1260
  );

  return canvas.toDataURL('image/png');
}

export function ScorecardExportButton(props: ScorecardExportInput) {
  const [busy, setBusy] = useState(false);

  async function handleExport() {
    setBusy(true);
    try {
      if (typeof document !== 'undefined' && 'fonts' in document) {
        await document.fonts.ready.catch(() => {});
      }
      const palette = getLiveThemeTokens();
      const dataUrl = renderScorecardPng(props, palette);
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `leanbulk-scorecard-${props.todayDate}-${palette.mode}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setBusy(false);
    }
  }

  return (
    <MotionButton
      type="button"
      disabled={busy}
      onClick={() => void handleExport()}
      aria-label="Export 30-Day Scorecard PNG"
      className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1 disabled:opacity-50"
    >
      <Download className="w-3.5 h-3.5" />
      {busy ? 'EXPORTING...' : 'EXPORT PNG'}
    </MotionButton>
  );
}
