import { Type } from '@google/genai';
import { z } from 'zod';
import { generateWithFallback, getLowLatencyConfig } from './client';
import type { ExtraFoodItem } from '@/lib/types';

export type FoodEstimateMode = 'log' | 'fridge_plan';

export interface FoodEstimateOptions {
  mode?: FoodEstimateMode;
  remainingKcal?: number;
  remainingProteinG?: number;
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

const GEMINI_FOOD_RESPONSE_SCHEMA = {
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
    total_kcal: { type: Type.NUMBER },
    total_protein_g: { type: Type.NUMBER },
    total_carbs_g: { type: Type.NUMBER },
    total_fat_g: { type: Type.NUMBER },
    confidence: { type: Type.STRING },
    portion_note: { type: Type.STRING },
    suggestedMealName: { type: Type.STRING },
    prepSteps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['items', 'total_kcal', 'total_protein_g', 'total_carbs_g', 'total_fat_g', 'confidence'],
};

const GEMINI_FRIDGE_RESPONSE_SCHEMA = {
  ...GEMINI_FOOD_RESPONSE_SCHEMA,
  required: [
    'items',
    'total_kcal',
    'total_protein_g',
    'total_carbs_g',
    'total_fat_g',
    'confidence',
    'suggestedMealName',
    'prepSteps',
  ],
};

function sumItemsTotals(items: ExtraFoodItem[]) {
  return {
    total_kcal: Math.round(items.reduce((s, i) => s + i.kcal, 0)),
    total_protein_g: Math.round(items.reduce((s, i) => s + i.protein_g, 0) * 10) / 10,
    total_carbs_g: Math.round(items.reduce((s, i) => s + i.carbs_g, 0) * 10) / 10,
    total_fat_g: Math.round(items.reduce((s, i) => s + i.fat_g, 0) * 10) / 10,
  };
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
    parts.push(`Remaining daily calorie target: ~${Math.round(options.remainingKcal)} kcal.`);
  }
  if (typeof options?.remainingProteinG === 'number') {
    parts.push(`Remaining daily protein target: ~${Math.round(options.remainingProteinG)}g protein.`);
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
  const gapContext = buildGapInstruction(options);

  try {
    return await generateWithFallback(apiKey, async (ai, model) => {
      const prompt = isFridge
        ? `You are a sports nutrition chef. Based on these available pantry/fridge ingredients or nutrition label details: "${query}". ${gapContext} Design ONE practical, fast high-protein meal combo (suggestedMealName) with 2-4 crisp prepSteps, plus exact portioned items array with kcal, protein_g, carbs_g, fat_g, totals, confidence, and portion_note.`
        : `Estimate realistic nutrition macros for this meal/snack entry: "${query}". Break down into individual items with quantity, kcal, protein_g, carbs_g, fat_g, plus confidence (high|medium|low) and a short portion_note.`;

      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: isFridge ? GEMINI_FRIDGE_RESPONSE_SCHEMA : GEMINI_FOOD_RESPONSE_SCHEMA,
          ...getLowLatencyConfig(model),
        },
      });
      const parsed = JSON.parse(response.text ?? '{}');
      return FoodEstimationSchema.parse(parsed);
    });
  } catch {
    return deterministicFallbackEstimate(query, options);
  }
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

  try {
    return await generateWithFallback(apiKey, async (ai, model) => {
      const prompt = isFridge
        ? `Inspect this fridge/pantry ingredients photo or nutrition facts label. ${
            hint ? `User note: "${hint}". ` : ''
          }${gapContext} If it is a nutrition label, scale serving size cleanly to help hit the remaining protein/calorie gap; if it is ingredients, combine visible items into ONE quick high-protein meal combo. Return strict JSON with suggestedMealName, prepSteps (2-4 concise steps), portioned items array, totals, confidence (high|medium|low), and portion_note.`
        : `Analyze this meal photo and estimate itemized calories and macros (protein_g, carbs_g, fat_g).${
            hint ? ` User portion hint: "${hint}".` : ''
          } Return strict JSON with items, totals, confidence (high|medium|low), and portion_note.`;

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
          responseMimeType: 'application/json',
          responseSchema: isFridge ? GEMINI_FRIDGE_RESPONSE_SCHEMA : GEMINI_FOOD_RESPONSE_SCHEMA,
          ...getLowLatencyConfig(model),
        },
      });

      const parsed = JSON.parse(response.text ?? '{}');
      return FoodEstimationSchema.parse(parsed);
    });
  } catch {
    return deterministicFallbackEstimate(
      hint || (isFridge ? 'eggs milk oats banana' : 'Plate of Indian meal with protein & rice'),
      options
    );
  }
}
