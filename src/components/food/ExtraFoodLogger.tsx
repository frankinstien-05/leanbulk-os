'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChefHat,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { useAppData } from '@/lib/store/AppDataProvider';
import type { ExtraFoodItem } from '@/lib/types';

const PENDING_SCAN_STORAGE_KEY = 'lbos_food_pending_scan';
const CLIENT_REQUEST_TIMEOUT_MS = 15000;
const MAX_FOOD_QUERY_LEN = 500;

interface PendingScanState {
  query: string;
  mode: 'text' | 'fridge_plan';
  startedAt: number;
}

interface FailedEstimatePayload {
  kind: 'text' | 'image';
  mode: 'text' | 'photo' | 'fridge_plan';
  query?: string;
  file?: File;
  hint?: string;
}

/**
 * Compresses any uploaded photo via HTML5 Canvas to <= 85 KB WebP, max 768px edge.
 * Single-pass quality 0.68 encodes in ~20-50ms for fast upload & Gemini Vision analysis.
 */
export async function compressFoodPhotoToWebP(file: File): Promise<{
  blob: Blob;
  previewUrl: string;
  sizeKb: number;
}> {
  const bitmap = await createImageBitmap(file);
  const maxEdge = 768;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const encode = (q: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('WebP encoding failed.'))),
        'image/webp',
        q
      );
    });

  let quality = 0.68;
  let blob = await encode(quality);
  while (blob.size > 90 * 1024 && quality > 0.36) {
    quality -= 0.14;
    blob = await encode(quality);
  }

  return {
    blob,
    previewUrl: URL.createObjectURL(blob),
    sizeKb: Math.max(1, Math.round(blob.size / 1024)),
  };
}

function savePendingScan(state: PendingScanState | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!state) {
      window.sessionStorage.removeItem(PENDING_SCAN_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(PENDING_SCAN_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function readPendingScan(): PendingScanState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_SCAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingScanState;
    if (!parsed?.query || Date.now() - Number(parsed.startedAt || 0) > 5 * 60 * 1000) {
      window.sessionStorage.removeItem(PENDING_SCAN_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface ExtraFoodLoggerProps {
  compact?: boolean;
}

export function ExtraFoodLogger({ compact = false }: ExtraFoodLoggerProps) {
  const { addExtraFoodLog, todayNutrition, isOnline } = useAppData();
  const prefersReduced = useReducedMotion();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const savingRef = useRef(false);
  const unloadingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const lastFailedRef = useRef<FailedEstimatePayload | null>(null);
  const draftResultRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<'text' | 'photo' | 'fridge_plan'>('text');
  const [textQuery, setTextQuery] = useState('');
  const [portionHint, setPortionHint] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<string>('Analyzing nutrition...');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [compressedSizeKb, setCompressedSizeKb] = useState<number | null>(null);
  const [storagePath, setStoragePath] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<ExtraFoodItem[] | null>(null);
  const [suggestedMealName, setSuggestedMealName] = useState<string | null>(null);
  const [prepSteps, setPrepSteps] = useState<string[] | null>(null);
  const [lastInputSource, setLastInputSource] = useState<'text' | 'image'>('text');
  const [confidence, setConfidence] = useState<'high' | 'medium' | 'low' | 'manual'>('medium');
  const [portionNote, setPortionNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [interruptedBanner, setInterruptedBanner] = useState<PendingScanState | null>(null);

  const remainingKcal = Math.max(0, Math.round(todayNutrition.calorieTarget - todayNutrition.totalKcal));
  const remainingProteinG = Math.max(0, Math.round(todayNutrition.proteinTargetG - todayNutrition.totalProteinG));

  useEffect(() => {
    const pending = readPendingScan();
    if (pending) {
      setMode(pending.mode);
      setTextQuery(pending.query);
      setInterruptedBanner(pending);
    }
    const markUnloading = () => {
      unloadingRef.current = true;
    };
    window.addEventListener('beforeunload', markUnloading);
    window.addEventListener('pagehide', markUnloading);
    return () => {
      window.removeEventListener('beforeunload', markUnloading);
      window.removeEventListener('pagehide', markUnloading);
      abortRef.current?.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!scanning) {
      setElapsedMs(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(timer);
  }, [scanning]);

  function replacePreviewUrl(nextUrl: string | null) {
    if (previewUrlRef.current && previewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }

  function switchMode(nextMode: 'text' | 'photo' | 'fridge_plan') {
    if (inFlightRef.current) {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      savePendingScan(null);
      setScanning(false);
    }
    setMode(nextMode);
    clearDraftResults();
  }

  function clearDraftResults() {
    setDraftItems(null);
    setSuggestedMealName(null);
    setPrepSteps(null);
    setPortionNote(null);
    setErrorMsg(null);
    setCanRetry(false);
    lastFailedRef.current = null;
  }

  function cancelActiveScan() {
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current = false;
    savePendingScan(null);
    setScanning(false);
    setErrorMsg('Analysis canceled. Edit your entry or retry anytime.');
    setCanRetry(Boolean(lastFailedRef.current));
  }

  function openManualFallback() {
    const seedName = textQuery.trim().slice(0, 80) || portionHint.trim().slice(0, 80) || 'Custom Meal';
    setErrorMsg(null);
    setCanRetry(false);
    setConfidence('manual');
    setSuggestedMealName(null);
    setPrepSteps(null);
    setPortionNote('Manual entry — adjust calories and macros below.');
    setDraftItems([
      {
        name: seedName,
        quantity: '1 serving',
        kcal: 300,
        protein_g: 15,
        carbs_g: 35,
        fat_g: 10,
      },
    ]);
  }

  async function runTextEstimate(rawQuery: string, targetMode: 'text' | 'fridge_plan') {
    if (inFlightRef.current) return;
    const trimmed = rawQuery.trim();
    setInterruptedBanner(null);

    if (trimmed.length < 2) {
      setErrorMsg('Please enter a food item (at least 2 characters).');
      setCanRetry(false);
      return;
    }
    if (trimmed.length > MAX_FOOD_QUERY_LEN) {
      setErrorMsg(
        `Entry is too long (${trimmed.length}/${MAX_FOOD_QUERY_LEN} chars). Please shorten to ${MAX_FOOD_QUERY_LEN} characters or fewer.`
      );
      setCanRetry(false);
      return;
    }

    lastFailedRef.current = { kind: 'text', mode: targetMode, query: trimmed };

    if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setErrorMsg('You are offline. Reconnect to analyze with AI, or add a manual entry.');
      setCanRetry(true);
      return;
    }

    inFlightRef.current = true;
    setErrorMsg(null);
    setCanRetry(false);
    setScanning(true);
    setScanStage(targetMode === 'fridge_plan' ? 'Building high-protein meal plan...' : 'Analyzing calories & macros...');
    savePendingScan({ query: trimmed, mode: targetMode, startedAt: Date.now() });

    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_REQUEST_TIMEOUT_MS);

    try {
      const payload =
        targetMode === 'fridge_plan'
          ? {
              query: trimmed,
              mode: 'fridge_plan' as const,
              remainingKcal,
              remainingProteinG,
            }
          : {
              query: trimmed,
              mode: 'log' as const,
            };

      const res = await fetch('/api/food/estimate-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.data) {
        throw new Error(json?.error ?? `Food estimation failed (HTTP ${res.status}).`);
      }

      lastFailedRef.current = null;
      setLastInputSource('text');
      setDraftItems(json.data.items);
      setConfidence(json.data.confidence ?? 'medium');
      setPortionNote(json.data.portion_note ?? null);
      if (targetMode === 'fridge_plan') {
        setSuggestedMealName(json.data.suggestedMealName ?? null);
        setPrepSteps(Array.isArray(json.data.prepSteps) ? json.data.prepSteps : null);
      } else {
        setSuggestedMealName(null);
        setPrepSteps(null);
      }
      requestAnimationFrame(() => {
        draftResultRef.current?.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'nearest',
        });
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          setErrorMsg('Food analysis timed out. Please retry.');
          setCanRetry(true);
        }
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Estimation failed. Please retry.');
        setCanRetry(true);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      inFlightRef.current = false;
      if (!unloadingRef.current) {
        savePendingScan(null);
      }
      setScanning(false);
    }
  }

  async function handleTextEstimate(e: React.FormEvent) {
    e.preventDefault();
    const targetMode = mode === 'fridge_plan' ? 'fridge_plan' : 'text';
    await runTextEstimate(textQuery, targetMode);
  }

  async function runPhotoEstimate(
    file: File,
    targetMode: 'photo' | 'fridge_plan',
    hintText: string
  ) {
    if (inFlightRef.current) return;
    setInterruptedBanner(null);
    lastFailedRef.current = {
      kind: 'image',
      mode: targetMode,
      file,
      hint: hintText,
    };

    if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setErrorMsg('You are offline. Reconnect to analyze meal photos, or add a manual entry.');
      setCanRetry(true);
      return;
    }

    inFlightRef.current = true;
    setErrorMsg(null);
    setCanRetry(false);
    setScanning(true);
    setScanStage('Compressing meal photo...');
    setDraftItems(null);
    setSuggestedMealName(null);
    setPrepSteps(null);

    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_REQUEST_TIMEOUT_MS);

    try {
      const { blob, previewUrl: url, sizeKb } = await compressFoodPhotoToWebP(file);
      replacePreviewUrl(url);
      setCompressedSizeKb(sizeKb);
      setScanStage(
        targetMode === 'fridge_plan'
          ? 'Scanning fridge/label & building meal...'
          : 'Analyzing photo with Gemini Vision...'
      );

      const form = new FormData();
      form.append('image', new File([blob], 'meal.webp', { type: 'image/webp' }));
      if (hintText.trim()) form.append('hint', hintText.trim());
      if (targetMode === 'fridge_plan') {
        form.append('mode', 'fridge_plan');
        form.append('remainingKcal', String(remainingKcal));
        form.append('remainingProteinG', String(remainingProteinG));
      } else {
        form.append('mode', 'log');
      }

      const res = await fetch('/api/food/estimate-image', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.data) {
        throw new Error(json?.error ?? `Vision analysis failed (HTTP ${res.status}).`);
      }

      lastFailedRef.current = null;
      setLastInputSource('image');
      setDraftItems(json.data.items);
      setConfidence(json.data.confidence ?? 'medium');
      setPortionNote(json.data.portion_note ?? null);
      setStoragePath(json.data.storage_image_path ?? null);
      if (targetMode === 'fridge_plan') {
        setSuggestedMealName(json.data.suggestedMealName ?? null);
        setPrepSteps(Array.isArray(json.data.prepSteps) ? json.data.prepSteps : null);
      } else {
        setSuggestedMealName(null);
        setPrepSteps(null);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          setErrorMsg('Photo analysis timed out. Please retry.');
          setCanRetry(true);
        }
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Photo analysis failed. Please retry.');
        setCanRetry(true);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      inFlightRef.current = false;
      setScanning(false);
    }
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const targetMode = mode === 'fridge_plan' ? 'fridge_plan' : 'photo';
    await runPhotoEstimate(file, targetMode, portionHint);
  }

  async function retryLastEstimate() {
    const failed = lastFailedRef.current;
    if (!failed) return;
    if (failed.kind === 'text') {
      await runTextEstimate(
        failed.query ?? textQuery,
        failed.mode === 'fridge_plan' ? 'fridge_plan' : 'text'
      );
    } else if (failed.file) {
      await runPhotoEstimate(
        failed.file,
        failed.mode === 'fridge_plan' ? 'fridge_plan' : 'photo',
        failed.hint ?? portionHint
      );
    }
  }

  function updateDraftItem(idx: number, field: keyof ExtraFoodItem, value: string | number) {
    setDraftItems((prev) => {
      if (!prev) return prev;
      return prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item));
    });
  }

  function removeDraftItem(idx: number) {
    setDraftItems((prev) => (prev ? prev.filter((_, i) => i !== idx) : prev));
  }

  async function confirmAndLog() {
    if (!draftItems || draftItems.length === 0 || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setErrorMsg(null);
    const isImageSource = mode === 'photo' || (mode === 'fridge_plan' && lastInputSource === 'image');
    try {
      await addExtraFoodLog({
        input_mode: isImageSource ? 'image' : 'text',
        raw_query:
          (mode === 'fridge_plan' ? suggestedMealName : null) ||
          (isImageSource ? portionHint || 'Photo meal scan' : textQuery.trim()) ||
          'Extra meal',
        storage_image_path: storagePath,
        items: draftItems,
        ai_confidence: confidence,
      });
      setTextQuery('');
      setPortionHint('');
      setDraftItems(null);
      replacePreviewUrl(null);
      setCompressedSizeKb(null);
      setStoragePath(null);
      setPortionNote(null);
      setSuggestedMealName(null);
      setPrepSteps(null);
      lastFailedRef.current = null;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save meal log. Please retry.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const draftTotals = (draftItems ?? []).reduce(
    (acc, item) => ({
      kcal: acc.kcal + Number(item.kcal || 0),
      protein: acc.protein + Number(item.protein_g || 0),
      carbs: acc.carbs + Number(item.carbs_g || 0),
      fat: acc.fat + Number(item.fat_g || 0),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const isOverCharLimit = textQuery.trim().length > MAX_FOOD_QUERY_LEN;

  return (
    <section
      aria-label="Extra Food Logger"
      className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="min-w-0">
          <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
            GEMINI VISION + AUTO ROLL-UP
          </span>
          <h2 className="font-headline text-headline-md-mobile uppercase">
            QUICK-ADD EXTRA FOOD
          </h2>
        </div>

        <SlidingTabList
          id="food-mode-tabs"
          aria-label="Food logging mode"
          className="editorial-border grid grid-cols-3 sm:inline-flex rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5 gap-0.5 shrink-0"
        >
          <SlidingTabButton
            active={mode === 'text'}
            layoutId="food-mode-tab"
            onClick={() => switchMode('text')}
            className={`min-h-[44px] md:min-h-0 px-2.5 py-1.5 md:py-1 rounded-sm font-mono text-label-sm uppercase ${
              mode === 'text'
                ? 'text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-muted dark:text-dark-muted'
            }`}
          >
            Type
          </SlidingTabButton>
          <SlidingTabButton
            active={mode === 'photo'}
            layoutId="food-mode-tab"
            onClick={() => switchMode('photo')}
            className={`min-h-[44px] md:min-h-0 px-2.5 py-1.5 md:py-1 rounded-sm font-mono text-label-sm uppercase ${
              mode === 'photo'
                ? 'text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-muted dark:text-dark-muted'
            }`}
          >
            Photo
          </SlidingTabButton>
          <SlidingTabButton
            active={mode === 'fridge_plan'}
            layoutId="food-mode-tab"
            onClick={() => switchMode('fridge_plan')}
            className={`min-h-[44px] md:min-h-0 px-2 py-1.5 md:py-1 rounded-sm font-mono text-label-sm uppercase whitespace-nowrap ${
              mode === 'fridge_plan'
                ? 'text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-muted dark:text-dark-muted'
            }`}
          >
            Fridge Plan
          </SlidingTabButton>
        </SlidingTabList>
      </div>

      {interruptedBanner && (
        <div
          role="status"
          className="editorial-border rounded-sm p-2.5 bg-light-warn/15 dark:bg-dark-warn/15 flex flex-wrap items-center justify-between gap-2 font-mono text-label-sm"
        >
          <span>Previous scan was interrupted by a refresh. Your entry is preserved.</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void runTextEstimate(interruptedBanner.query, interruptedBanner.mode)
              }
              className="editorial-border px-2 py-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary uppercase inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> Retry Scan
            </button>
            <button
              type="button"
              aria-label="Dismiss interrupted scan notice"
              onClick={() => {
                savePendingScan(null);
                setInterruptedBanner(null);
              }}
              className="p-1 text-light-muted hover:text-light-on-surface"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {mode === 'text' ? (
        <form onSubmit={handleTextEstimate} className="flex flex-col gap-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={textQuery}
              onChange={(e) => {
                setTextQuery(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder='e.g. "2 masala dosa + 1 filter coffee" or "100g chana"'
              aria-label="Extra food text and quantity"
              className="editorial-border flex-1 min-w-0 px-3 py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-body text-body-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
            />
            <MotionButton
              type="submit"
              magnetic
              outerClassName="shrink-0"
              disabled={scanning}
              className="tactile-keycap min-h-[44px] md:min-h-0 px-3.5 sm:px-4 py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center disabled:opacity-50"
            >
              {scanning ? 'SCANNING...' : 'ESTIMATE'}
            </MotionButton>
          </div>
          {(textQuery.length > 380 || isOverCharLimit) && (
            <span
              className={`font-mono text-label-sm tabular-nums ${
                isOverCharLimit
                  ? 'text-light-danger dark:text-dark-danger'
                  : 'text-light-muted dark:text-dark-muted'
              }`}
            >
              {textQuery.trim().length}/{MAX_FOOD_QUERY_LEN} characters
            </span>
          )}
          {!compact && (
            <div className="flex flex-wrap gap-1.5">
              {[
                '2 idli + 1 bowl sambar',
                '150g paneer bhurji',
                '1 banana + 30g peanuts',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setTextQuery(preset);
                    setErrorMsg(null);
                  }}
                  className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                >
                  + {preset}
                </button>
              ))}
            </div>
          )}
        </form>
      ) : mode === 'photo' ? (
        <div className="flex flex-col gap-2">
          <input
            type="text"
            value={portionHint}
            onChange={(e) => setPortionHint(e.target.value)}
            placeholder="Optional portion hint (e.g., half plate, homemade less oil)"
            className="editorial-border w-full px-3 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-body text-body-md focus:outline-none"
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoSelected}
            className="hidden"
            aria-label="Upload meal photo"
          />

          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            className="editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-5 flex flex-col items-center justify-center gap-1.5 text-center relative overflow-hidden hover:bg-light-canvas dark:hover:bg-dark-canvas disabled:opacity-75"
          >
            {previewUrl ? (
              <div className="relative w-full max-h-48 overflow-hidden rounded-sm editorial-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt="Uploaded meal preview"
                  className="w-full h-44 object-cover"
                />
                {scanning && !prefersReduced && (
                  <div className="animate-scan-sweep absolute inset-x-0 top-0 h-1 bg-light-primary dark:bg-dark-primary shadow-[0_0_8px_#D9381E]" />
                )}
                {compressedSizeKb !== null && (
                  <span className="editorial-border absolute bottom-2 right-2 px-1.5 py-0.5 rounded-sm bg-light-surface/95 dark:bg-dark-surface/95 font-mono text-label-sm tabular-nums">
                    WEBP {compressedSizeKb} KB
                  </span>
                )}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 text-light-primary dark:text-dark-primary">
                  <Camera className="w-5 h-5" />
                  <Upload className="w-4 h-4" />
                </div>
                <span className="font-label text-label-lg">
                  Snap or Upload Meal Photo
                </span>
                <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                  Auto-compressed WebP (&le;90 KB) • Fast Gemini Vision macros
                </span>
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-light-border-ink/15 dark:border-dark-border-ink/25">
            <span className="inline-flex items-center gap-1.5 font-mono text-label-sm uppercase text-light-primary dark:text-dark-primary">
              <ChefHat className="w-3.5 h-3.5" />
              Fridge / Label → Meal Plan
            </span>
            <span className="font-mono text-label-sm tabular-nums px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle text-light-on-surface dark:text-dark-on-surface">
              GAP: {remainingKcal} kcal • {remainingProteinG}g P
            </span>
          </div>

          <form onSubmit={handleTextEstimate} className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={textQuery}
                onChange={(e) => {
                  setTextQuery(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder='Pantry / label items: e.g. "4 eggs, milk, oats, peanuts"'
                aria-label="Fridge ingredients or label details"
                className="editorial-border flex-1 min-w-0 px-3 py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-body text-body-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
              />
              <MotionButton
                type="submit"
                magnetic
                outerClassName="shrink-0"
                disabled={scanning}
                className="tactile-keycap min-h-[44px] md:min-h-0 px-3 py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center disabled:opacity-50"
              >
                {scanning ? 'BUILDING...' : 'BUILD MEAL'}
              </MotionButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                'eggs, milk, oats, banana',
                '150g paneer, 2 roti',
                '50g soya chunks, curd',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setTextQuery(preset);
                    setErrorMsg(null);
                  }}
                  className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm text-light-muted dark:text-dark-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </form>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoSelected}
              className="hidden"
              aria-label="Upload fridge or nutrition label photo"
            />
            <button
              type="button"
              disabled={scanning}
              onClick={() => fileInputRef.current?.click()}
              className="editorial-border w-full py-2.5 px-3 rounded-sm bg-light-subtle dark:bg-dark-subtle flex items-center justify-center gap-2 font-mono text-label-sm uppercase hover:bg-light-canvas dark:hover:bg-dark-canvas disabled:opacity-75"
            >
              <Camera className="w-4 h-4 text-light-primary dark:text-dark-primary" />
              <span>{previewUrl ? 'Re-Snap Fridge / Label Photo' : 'Snap Fridge or Nutrition Label Photo'}</span>
              {compressedSizeKb !== null && (
                <span className="text-light-muted dark:text-dark-muted tabular-nums">
                  ({compressedSizeKb} KB)
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {scanning && (
        <div
          role="status"
          aria-live="polite"
          data-testid="food-scanning-indicator"
          className="editorial-border rounded-sm p-2.5 bg-light-subtle dark:bg-dark-subtle flex items-center justify-between gap-2 font-mono text-label-sm"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Loader2 className="w-4 h-4 animate-spin text-light-primary dark:text-dark-primary shrink-0" />
            <span className="truncate">{scanStage}</span>
            <span className="text-light-muted dark:text-dark-muted tabular-nums shrink-0">
              {(elapsedMs / 1000).toFixed(1)}s
            </span>
          </span>
          <button
            type="button"
            onClick={cancelActiveScan}
            className="editorial-border px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface uppercase shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          data-testid="food-error-banner"
          className="editorial-border rounded-sm p-2.5 bg-light-danger/10 text-light-danger dark:text-dark-danger flex flex-wrap items-center justify-between gap-2 font-mono text-label-sm"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {!isOnline ? (
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{errorMsg}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {canRetry && (
              <button
                type="button"
                onClick={() => void retryLastEstimate()}
                className="editorial-border px-2.5 py-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary uppercase inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Retry
              </button>
            )}
            <button
              type="button"
              onClick={openManualFallback}
              className="editorial-border px-2 py-1 rounded-sm bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface uppercase"
            >
              Manual Entry
            </button>
          </div>
        </div>
      )}

      {/* Editable Itemized Breakdown */}
      {draftItems && draftItems.length > 0 && (
        <motion.div
          ref={draftResultRef}
          data-testid="food-draft-result"
          initial={prefersReduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-3 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono text-label-sm uppercase">
              <Sparkles className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary" />
              {mode === 'fridge_plan' && suggestedMealName
                ? `MEAL PLAN (${confidence.toUpperCase()})`
                : `DETECTED ITEMS (${confidence.toUpperCase()} CONFIDENCE)`}
            </span>
            <MotionButton
              type="button"
              onClick={clearDraftResults}
              tooltip="Discard estimate"
              aria-label="Discard estimate"
              className="text-light-muted hover:text-light-danger min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 flex items-center justify-center rounded-sm"
            >
              <X className="w-4 h-4" />
            </MotionButton>
          </div>

          {mode === 'fridge_plan' && suggestedMealName && (
            <div className="editorial-border rounded-sm bg-light-surface dark:bg-dark-surface p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-headline text-label-lg uppercase text-light-primary dark:text-dark-primary">
                  {suggestedMealName}
                </h3>
              </div>
              {prepSteps && prepSteps.length > 0 && (
                <ol className="flex flex-col gap-1 pl-4 list-decimal font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  {prepSteps.map((step, i) => (
                    <li key={i} className="leading-snug">
                      {step}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {portionNote && (
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
              {portionNote}
            </p>
          )}

          <div className="flex flex-col gap-2">
            {draftItems.map((item, idx) => (
              <div
                key={`${item.name}-${idx}`}
                className="editorial-border rounded-sm bg-light-surface dark:bg-dark-surface p-2 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) => updateDraftItem(idx, 'name', e.target.value)}
                    aria-label="Item name"
                    className="font-label text-label-lg bg-transparent flex-1 min-w-0 focus:outline-none border-b border-transparent focus:border-light-border-ink"
                  />
                  <input
                    type="text"
                    value={item.quantity}
                    onChange={(e) => updateDraftItem(idx, 'quantity', e.target.value)}
                    aria-label="Item quantity"
                    className="font-mono text-label-sm w-24 text-right bg-light-subtle dark:bg-dark-subtle px-1.5 py-0.5 rounded-sm"
                  />
                  <button
                    type="button"
                    onClick={() => removeDraftItem(idx)}
                    aria-label="Remove detected item"
                    className="text-light-danger dark:text-dark-danger p-0.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5 font-mono text-label-sm tabular-nums">
                  <label className="flex flex-col">
                    <span className="text-light-muted dark:text-dark-muted">KCAL</span>
                    <input
                      type="number"
                      min={0}
                      value={item.kcal}
                      onChange={(e) => updateDraftItem(idx, 'kcal', Math.max(0, Number(e.target.value) || 0))}
                      className="editorial-border rounded-sm px-1.5 py-0.5 bg-light-subtle dark:bg-dark-subtle"
                    />
                  </label>
                  <label className="flex flex-col">
                    <span className="text-light-muted dark:text-dark-muted">PRO (G)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={item.protein_g}
                      onChange={(e) =>
                        updateDraftItem(idx, 'protein_g', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="editorial-border rounded-sm px-1.5 py-0.5 bg-light-subtle dark:bg-dark-subtle"
                    />
                  </label>
                  <label className="flex flex-col">
                    <span className="text-light-muted dark:text-dark-muted">CARB (G)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={item.carbs_g}
                      onChange={(e) => updateDraftItem(idx, 'carbs_g', Math.max(0, Number(e.target.value) || 0))}
                      className="editorial-border rounded-sm px-1.5 py-0.5 bg-light-subtle dark:bg-dark-subtle"
                    />
                  </label>
                  <label className="flex flex-col">
                    <span className="text-light-muted dark:text-dark-muted">FAT (G)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={item.fat_g}
                      onChange={(e) => updateDraftItem(idx, 'fat_g', Math.max(0, Number(e.target.value) || 0))}
                      className="editorial-border rounded-sm px-1.5 py-0.5 bg-light-subtle dark:bg-dark-subtle"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-1 font-mono text-mono-md tabular-nums">
            <span>
              TOTAL: {Math.round(draftTotals.kcal)} kcal • {draftTotals.protein.toFixed(1)}g P
            </span>
            <button
              type="button"
              onClick={() =>
                setDraftItems((prev) => [
                  ...(prev ?? []),
                  { name: 'Custom Add-On', quantity: '1 serving', kcal: 150, protein_g: 5, carbs_g: 20, fat_g: 5 },
                ])
              }
              className="editorial-border px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Item
            </button>
          </div>

          <MotionButton
            type="button"
            magnetic
            outerClassName="w-full"
            disabled={saving}
            onClick={() => void confirmAndLog()}
            className="tactile-keycap w-full min-h-[44px] md:min-h-0 py-2.5 rounded-sm bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success font-headline text-label-lg uppercase flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>
              {saving
                ? 'LOGGING...'
                : mode === 'fridge_plan' && suggestedMealName
                  ? 'Log Meal Plan to Today'
                  : 'Confirm & Add to Today'}
            </span>
          </MotionButton>
        </motion.div>
      )}
    </section>
  );
}
