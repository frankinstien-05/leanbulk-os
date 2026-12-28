import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { getLowLatencyConfig } from './client';
import type { ExtraFoodItem } from '@/lib/types';

export type FoodEstimateMode = 'log' | 'fridge_plan';

export interface FoodEstimateOptions {
  mode?: FoodEstimateMode;
  remainingKcal?: number;
  remainingProteinG?: number;
}

export const FAST_FOOD_PRIMARY_MODEL = 'gemini-flash-lite-latest';
export const FAST_FOOD_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const HEDGE_DELAY_MS = 1600;
const IMAGE_HEDGE_DELAY_MS = 2200;
const TOTAL_FOOD_TIMEOUT_MS = 9000;

export class FoodAnalysisError extends Error {
  statusCode: number;
  retryable: boolean;

  constructor(message: string, statusCode = 503, retryable = true) {
    super(message);
    this.name = 'FoodAnalysisError';
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export const FoodEstimationSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: z.string().min(1),
        kcal: z.number().min(0).max(5000),
        protein_g: z.number().min(0).max(500),
        carbs_g: z.number().min(0).max(800),
        fat_g: z.number().min(0).max(500),
      })
    )
    .min(1),
  total_kcal: z.number().min(0),
  total_protein_g: z.number().min(0),
  total_carbs_g: z.number().min(0),
  total_fat_g: z.number().min(0),
  confidence: z.enum(['high', 'medium', 'low']),
  portion_note: z.string().optional(),
  suggestedMealName: z.string().optional(),
  prepSteps: z.array(z.string()).optional(),
});

export type FoodEstimationResult = z.infer<typeof FoodEstimationSchema>;

const GEMINI_LOG_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          quantity: { type: Type.STRING },
          kcal: { type: Type.NUMBER },
          protein_g: { type: Type.NUMBER },
          carbs_g: { type: Type.NUMBER },
          fat_g: { type: Type.NUMBER },
        },
        required: ['name', 'quantity', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
      },
    },
    confidence: { type: Type.STRING },
    portion_note: { type: Type.STRING },
  },
  required: ['items', 'confidence'],
};

const GEMINI_FRIDGE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    ...GEMINI_LOG_RESPONSE_SCHEMA.properties,
    suggestedMealName: { type: Type.STRING },
    prepSteps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['items', 'confidence', 'suggestedMealName', 'prepSteps'],
};

const textEstimateCache = new Map<string, { value: FoodEstimationResult; expiresAt: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100;

function getCachedTextEstimate(key: string): FoodEstimationResult | null {
  const hit = textEstimateCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    textEstimateCache.delete(key);
    return null;
  }
  return hit.value;
}

export function getCachedFoodTextEstimate(query: string): FoodEstimationResult | null {
  const normalizedKey = `log:${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
  return getCachedTextEstimate(normalizedKey);
}

function setCachedTextEstimate(key: string, value: FoodEstimationResult) {
  if (textEstimateCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = textEstimateCache.keys().next().value;
    if (oldestKey) textEstimateCache.delete(oldestKey);
  }
  textEstimateCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function sumItemsTotals(items: ExtraFoodItem[]) {
  return {
    total_kcal: Math.round(items.reduce((s, i) => s + i.kcal, 0)),
    total_protein_g: Math.round(items.reduce((s, i) => s + i.protein_g, 0) * 10) / 10,
    total_carbs_g: Math.round(items.reduce((s, i) => s + i.carbs_g, 0) * 10) / 10,
    total_fat_g: Math.round(items.reduce((s, i) => s + i.fat_g, 0) * 10) / 10,
  };
}

function normalizeGeminiPayload(raw: Record<string, unknown>, isFridge: boolean): FoodEstimationResult {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: ExtraFoodItem[] = rawItems
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      name: String(item.name ?? '').trim() || 'Food item',
      quantity: String(item.quantity ?? '').trim() || '1 serving',
      kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
      protein_g: Math.max(0, Math.round((Number(item.protein_g) || 0) * 10) / 10),
      carbs_g: Math.max(0, Math.round((Number(item.carbs_g) || 0) * 10) / 10),
      fat_g: Math.max(0, Math.round((Number(item.fat_g) || 0) * 10) / 10),
    }));

  const rawConf = typeof raw.confidence === 'string' ? raw.confidence.toLowerCase().trim() : 'medium';
  const confidence: 'high' | 'medium' | 'low' =
    rawConf === 'high' || rawConf === 'low' ? rawConf : 'medium';

  const normalized: Record<string, unknown> = {
    items,
    ...sumItemsTotals(items),
    confidence,
    portion_note: typeof raw.portion_note === 'string' ? raw.portion_note.trim() : undefined,
  };

  if (isFridge) {
    normalized.suggestedMealName =
      typeof raw.suggestedMealName === 'string' ? raw.suggestedMealName.trim() : undefined;
    normalized.prepSteps = Array.isArray(raw.prepSteps)
      ? raw.prepSteps.map((s) => String(s).trim()).filter(Boolean)
      : undefined;
  }

  return FoodEstimationSchema.parse(normalized);
}

function classifyGeminiError(err: unknown): FoodAnalysisError {
  if (err instanceof FoodAnalysisError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    return new FoodAnalysisError('Food analyzer timed out. Please retry.', 504, true);
  }
  if (msg.includes('429') || lower.includes('quota') || lower.includes('rate')) {
    return new FoodAnalysisError('AI quota busy. Wait a moment and retry.', 429, true);
  }
  if (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('404') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('fetch failed')
  ) {
    return new FoodAnalysisError('AI nutrition service temporarily busy. Tap Retry.', 503, true);
  }
  if (msg.includes('401') || msg.includes('403') || lower.includes('api key')) {
    return new FoodAnalysisError('Invalid Gemini API key configuration.', 401, false);
  }
  return new FoodAnalysisError('Could not parse food nutrition response. Please retry.', 502, true);
}

async function callFastFoodModels<T>(
  apiKey: string,
  hedgeDelayMs: number,
  runner: (ai: GoogleGenAI, model: string, abortSignal: AbortSignal) => Promise<T>
): Promise<T> {
  const ai = new GoogleGenAI({ apiKey });
  const c1 = new AbortController();
  const c2 = new AbortController();
  let settled = false;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

  const overallTimeout = new Promise<never>((_, reject) => {
    const t = setTimeout(() => {
      if (!settled) {
        c1.abort();
        c2.abort();
        reject(new FoodAnalysisError('Food analyzer timed out. Please retry.', 504, true));
      }
    }, TOTAL_FOOD_TIMEOUT_MS);
    c1.signal.addEventListener('abort', () => {
      if (settled) clearTimeout(t);
    }, { once: true });
  });

  const runAttempt = (model: string, controller: AbortController) =>
    Promise.race([
      runner(ai, model, controller.signal),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(new FoodAnalysisError('Food analyzer timed out. Please retry.', 504, true)),
          { once: true }
        );
      }),
    ]);

  let triggerBackupNow!: () => void;
  const backupStartSignal = new Promise<void>((resolve) => {
    triggerBackupNow = resolve;
    hedgeTimer = setTimeout(resolve, hedgeDelayMs);
  });

  const primaryPromise = runAttempt(FAST_FOOD_PRIMARY_MODEL, c1).catch((err) => {
    const classified = classifyGeminiError(err);
    if (!classified.retryable) throw classified;
    triggerBackupNow();
    throw classified;
  });

  const backupPromise = backupStartSignal.then(() => {
    if (settled) throw new FoodAnalysisError('Primary completed.', 200, false);
    return runAttempt(FAST_FOOD_FALLBACK_MODEL, c2);
  });

  try {
    const winner = await Promise.race([
      Promise.any([primaryPromise, backupPromise]),
      overallTimeout,
    ]);
    settled = true;
    if (hedgeTimer) clearTimeout(hedgeTimer);
    c1.abort();
    c2.abort();
    return winner;
  } catch (err) {
    settled = true;
    if (hedgeTimer) clearTimeout(hedgeTimer);
    c1.abort();
    c2.abort();
    if (err instanceof AggregateError && err.errors.length > 0) {
      throw classifyGeminiError(err.errors[err.errors.length - 1]);
    }
    throw classifyGeminiError(err);
  }
}

function buildFridgePlanFallback(
  query: string,
  options?: FoodEstimateOptions
): FoodEstimationResult {
  const lower = query.toLowerCase();
  const remKcal = Math.max(150, Math.round(options?.remainingKcal ?? 520));
  const remPro = Math.max(15, Math.round(options?.remainingProteinG ?? 30));

  const items: ExtraFoodItem[] = [];
  const prepSteps: string[] = [];
  let suggestedMealName = 'High-Protein Gap-Closer Combo';

  if (lower.includes('paneer')) {
    items.push({ name: 'Paneer (grated / cubed)', quantity: '150g', kcal: 360, protein_g: 22, carbs_g: 6, fat_g: 27 });
    if (remKcal > 420) {
      items.push({ name: 'Whole Wheat Roti / Bread', quantity: '2 slices', kcal: 160, protein_g: 6, carbs_g: 30, fat_g: 2 });
    }
    suggestedMealName = 'Quick Spiced Paneer Skillet';
    prepSteps.push(
      'Crumble or cube 150g paneer into a hot non-stick pan with salt, pepper, and turmeric.',
      'Sear 4-5 minutes until lightly browned; serve with toast or roti if extra carbs are needed.'
    );
  } else if (lower.includes('soya')) {
    items.push({ name: 'Soya Chunks (dry weight)', quantity: '50g', kcal: 172, protein_g: 26, carbs_g: 16, fat_g: 0.3 });
    items.push({ name: 'Curd / Greek Yogurt', quantity: '150g', kcal: 95, protein_g: 6, carbs_g: 7, fat_g: 4.5 });
    suggestedMealName = 'Soya Chunks & Spiced Curd Bowl';
    prepSteps.push(
      'Boil 50g soya chunks for 5 minutes, squeeze excess water, and toss with chaat masala.',
      'Pair with 150g chilled curd to hit ~32g clean protein under 300 kcal.'
    );
  } else if (lower.includes('egg') || lower.includes('oats')) {
    const eggCount = remPro >= 30 ? 4 : 3;
    items.push({
      name: 'Whole Eggs',
      quantity: `${eggCount} eggs`,
      kcal: Math.round(eggCount * 72),
      protein_g: Math.round(eggCount * 6.2 * 10) / 10,
      carbs_g: 1.5,
      fat_g: Math.round(eggCount * 5 * 10) / 10,
    });
    if (lower.includes('oats') || remKcal >= 450) {
      items.push({ name: 'Rolled Oats + Milk', quantity: '50g oats + 200ml milk', kcal: 310, protein_g: 13, carbs_g: 43, fat_g: 8 });
      suggestedMealName = 'Protein Eggs + Quick Oats Bowl';
      prepSteps.push(
        'Simmer 50g oats in 200ml milk for 3 minutes until creamy.',
        `Scramble or boil ${eggCount} eggs alongside to lock in high-bioavailability protein.`
      );
    } else {
      suggestedMealName = `${eggCount}-Egg Recovery Scramble`;
      prepSteps.push(
        `Whisk ${eggCount} eggs with salt and pepper; scramble gently for 3 minutes.`,
        'Add chopped onions or toast if you need extra carbs toward your daily target.'
      );
    }
  } else if (lower.includes('milk') || lower.includes('peanut') || lower.includes('banana')) {
    items.push({ name: 'Toned Milk', quantity: '300ml', kcal: 180, protein_g: 10, carbs_g: 15, fat_g: 9 });
    items.push({ name: 'Roasted Peanuts / PB', quantity: '35g', kcal: 205, protein_g: 9, carbs_g: 6, fat_g: 17 });
    items.push({ name: 'Banana', quantity: '1 medium', kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0.4 });
    suggestedMealName = 'Peanut-Banana Protein Shake';
    prepSteps.push(
      'Blend 300ml chilled milk, 35g peanuts (or peanut butter), and 1 banana for 30 seconds.',
      'Optional: add 25g soya/whey or 2 boiled eggs on the side if protein gap exceeds 25g.'
    );
  } else {
    items.push({ name: 'Greek Yogurt / Curd', quantity: '200g', kcal: 135, protein_g: 14, carbs_g: 9, fat_g: 4.5 });
    items.push({ name: 'Roasted Peanuts', quantity: '30g', kcal: 175, protein_g: 7.8, carbs_g: 5, fat_g: 15 });
    if (remKcal >= 420) {
      items.push({ name: 'Whole Boiled Eggs', quantity: '2 eggs', kcal: 145, protein_g: 12.5, carbs_g: 1, fat_g: 10 });
    }
    suggestedMealName = 'Pantry Protein Gap-Closer';
    prepSteps.push(
      'Top 200g thick curd/yogurt with 30g crushed roasted peanuts and a pinch of cinnamon.',
      'Pair with 2 boiled eggs to close ~34g protein in under 8 minutes.'
    );
  }

  const totals = sumItemsTotals(items);
  return {
    items,
    ...totals,
    confidence: 'medium',
    suggestedMealName,
    prepSteps,
    portion_note: `Built for remaining gap (~${remKcal} kcal / ~${remPro}g protein).`,
  };
}

function deterministicFallbackEstimate(
  query: string,
  options?: FoodEstimateOptions
): FoodEstimationResult {
  if (options?.mode === 'fridge_plan') {
    return buildFridgePlanFallback(query, options);
  }
  const lower = query.toLowerCase();
  const items: ExtraFoodItem[] = [];

  if (lower.includes('dosa')) {
    items.push({ name: 'Masala Dosa', quantity: '2 pieces', kcal: 520, protein_g: 12, carbs_g: 78, fat_g: 18 });
  }
  if (lower.includes('coffee')) {
    items.push({ name: 'Filter Coffee (with milk & sugar)', quantity: '1 cup', kcal: 95, protein_g: 3, carbs_g: 12, fat_g: 3.5 });
  }
  if (lower.includes('idli')) {
    items.push({ name: 'Idli', quantity: '2 pieces', kcal: 150, protein_g: 5, carbs_g: 30, fat_g: 1 });
  }
  if (lower.includes('sambar')) {
    items.push({ name: 'Sambar', quantity: '1 bowl', kcal: 120, protein_g: 5.5, carbs_g: 18, fat_g: 3 });
  }
  if (lower.includes('paneer')) {
    items.push({ name: 'Paneer Bhurji', quantity: '150g', kcal: 360, protein_g: 22, carbs_g: 6, fat_g: 27 });
  }
  if (lower.includes('banana')) {
    items.push({ name: 'Banana', quantity: '1 medium', kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0.4 });
  }
  if (lower.includes('peanut')) {
    items.push({ name: 'Roasted Peanuts', quantity: '30g', kcal: 175, protein_g: 7.8, carbs_g: 5, fat_g: 15 });
  }
  if (lower.includes('egg')) {
    items.push({ name: 'Whole Boiled Eggs', quantity: '2 eggs', kcal: 145, protein_g: 12.5, carbs_g: 1, fat_g: 10 });
  }
  if (lower.includes('chana')) {
    items.push({ name: 'Roasted Chana', quantity: '100g', kcal: 360, protein_g: 20, carbs_g: 58, fat_g: 5 });
  }

  if (items.length === 0) {
    items.push({
      name: query.trim() || 'Mixed Meal Portion',
      quantity: '1 serving',
      kcal: 380,
      protein_g: 16,
      carbs_g: 46,
      fat_g: 14,
    });
  }

  const totals = sumItemsTotals(items);

  return {
    items,
    ...totals,
    confidence: 'medium',
    portion_note: 'Estimated locally (set GEMINI_API_KEY for live Gemini vision & food lookup).',
  };
}

function buildGapInstruction(options?: FoodEstimateOptions): string {
  const parts: string[] = [];
  if (typeof options?.remainingKcal === 'number') {
    parts.push(`Remaining calorie target: ~${Math.round(options.remainingKcal)} kcal.`);
  }
  if (typeof options?.remainingProteinG === 'number') {
    parts.push(`Remaining protein target: ~${Math.round(options.remainingProteinG)}g.`);
  }
  return parts.join(' ');
}

export async function estimateFoodFromText(
  query: string,
  apiKey: string | null,
  options?: FoodEstimateOptions
): Promise<FoodEstimationResult> {
  if (!apiKey) {
    return deterministicFallbackEstimate(query, options);
  }

  const isFridge = options?.mode === 'fridge_plan';
  const normalizedKey = !isFridge ? `log:${query.trim().toLowerCase().replace(/\s+/g, ' ')}` : null;
  if (normalizedKey) {
    const cached = getCachedTextEstimate(normalizedKey);
    if (cached) return cached;
  }

  const gapContext = buildGapInstruction(options);

  const result = await callFastFoodModels(apiKey, HEDGE_DELAY_MS, async (ai, model, abortSignal) => {
    const prompt = isFridge
      ? `Sports nutrition chef. Ingredients/label: "${query}". ${gapContext} Return ONE quick high-protein meal combo (suggestedMealName), 2-3 short prepSteps, portioned items (name, quantity, kcal, protein_g, carbs_g, fat_g), confidence (high|medium|low), and 1-sentence portion_note.`
      : `Estimate realistic nutrition macros for: "${query}". Break into individual items (name, quantity, kcal, protein_g, carbs_g, fat_g), confidence (high|medium|low), and a brief 1-sentence portion_note.`;

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        abortSignal,
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: isFridge ? GEMINI_FRIDGE_RESPONSE_SCHEMA : GEMINI_LOG_RESPONSE_SCHEMA,
        ...getLowLatencyConfig(model),
      },
    });
    const parsed = JSON.parse(response.text ?? '{}') as Record<string, unknown>;
    return normalizeGeminiPayload(parsed, isFridge);
  });

  if (normalizedKey) {
    setCachedTextEstimate(normalizedKey, result);
  }
  return result;
}

export async function estimateFoodFromImage(
  imageBytes: Buffer,
  mimeType: string,
  hint: string | undefined,
  apiKey: string | null,
  options?: FoodEstimateOptions
): Promise<FoodEstimationResult> {
  const isFridge = options?.mode === 'fridge_plan';
  if (!apiKey) {
    return deterministicFallbackEstimate(
      hint || (isFridge ? 'eggs milk oats banana' : 'Plate of Indian meal with protein & rice'),
      options
    );
  }

  const gapContext = buildGapInstruction(options);

  return await callFastFoodModels(apiKey, IMAGE_HEDGE_DELAY_MS, async (ai, model, abortSignal) => {
    const prompt = isFridge
      ? `Inspect this fridge/pantry photo or nutrition label.${hint ? ` Note: "${hint}".` : ''} ${gapContext} Build ONE quick high-protein meal combo with suggestedMealName, 2-3 concise prepSteps, portioned items (name, quantity, kcal, protein_g, carbs_g, fat_g), confidence (high|medium|low), and 1-sentence portion_note.`
      : `Analyze this meal photo and estimate realistic itemized calories and macros (name, quantity, kcal, protein_g, carbs_g, fat_g), confidence (high|medium|low), and a brief 1-sentence portion_note.${
          hint ? ` Portion hint: "${hint}".` : ''
        }`;

    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType,
                data: imageBytes.toString('base64'),
              },
            },
          ],
        },
      ],
      config: {
        abortSignal,
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: isFridge ? GEMINI_FRIDGE_RESPONSE_SCHEMA : GEMINI_LOG_RESPONSE_SCHEMA,
        ...getLowLatencyConfig(model),
      },
    });

    const parsed = JSON.parse(response.text ?? '{}') as Record<string, unknown>;
    return normalizeGeminiPayload(parsed, isFridge);
  });
}
