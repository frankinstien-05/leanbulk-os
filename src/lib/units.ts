import type {
  CurrencySymbol,
  HeightUnit,
  MeasurementUnit,
  UserPreferences,
  VolumeUnit,
  WeightUnit,
} from './types';

const KG_TO_LB = 2.20462262185;
const CM_TO_IN = 0.3937007874;
const ML_TO_FL_OZ = 0.0338140227;

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function kgToDisplayWeight(kg: number, unit: WeightUnit): number {
  return unit === 'lb' ? roundTo(kg * KG_TO_LB, 1) : roundTo(kg, 2);
}

export function displayWeightToKg(value: number, unit: WeightUnit): number {
  return unit === 'lb' ? roundTo(value / KG_TO_LB, 2) : roundTo(value, 2);
}

export function formatWeight(kg: number, unit: WeightUnit): string {
  const val = kgToDisplayWeight(kg, unit);
  return `${Number.isInteger(val) ? val.toFixed(1) : val} ${unit}`;
}

export function cmToDisplayHeight(cm: number, unit: HeightUnit): string {
  if (unit === 'cm') return `${roundTo(cm, 1)} cm`;
  const totalInches = cm * CM_TO_IN;
  let feet = Math.floor(totalInches / 12);
  let inches = Math.round(totalInches % 12);
  if (inches === 12) {
    feet += 1;
    inches = 0;
  }
  return `${feet}'${inches}"`;
}

export function feetInchesToCm(feet: number, inches: number): number {
  const totalInches = feet * 12 + inches;
  return roundTo(totalInches / CM_TO_IN, 1);
}

export function mlToDisplayVolume(ml: number, unit: VolumeUnit): number {
  return unit === 'oz' ? roundTo(ml * ML_TO_FL_OZ, 1) : Math.round(ml);
}

export function displayVolumeToMl(value: number, unit: VolumeUnit): number {
  return unit === 'oz' ? Math.round(value / ML_TO_FL_OZ) : Math.round(value);
}

export function formatVolume(ml: number, unit: VolumeUnit): string {
  if (unit === 'oz') {
    return `${mlToDisplayVolume(ml, 'oz')} fl oz`;
  }
  if (ml >= 1000) {
    return `${roundTo(ml / 1000, 2)} L`;
  }
  return `${Math.round(ml)} ml`;
}

export function cmToDisplayMeasurement(cm: number, unit: MeasurementUnit): number {
  return unit === 'in' ? roundTo(cm * CM_TO_IN, 1) : roundTo(cm, 1);
}

export function displayMeasurementToCm(value: number, unit: MeasurementUnit): number {
  return unit === 'in' ? roundTo(value / CM_TO_IN, 2) : roundTo(value, 2);
}

export function formatMeasurement(cm: number, unit: MeasurementUnit): string {
  return `${cmToDisplayMeasurement(cm, unit)} ${unit}`;
}

export function formatCurrency(amount: number, symbol: CurrencySymbol): string {
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${symbol}${formatted}`;
}

/**
 * Resolves effective overload increment for an exercise:
 * per-exercise custom override takes precedence over user's global default.
 */
export function resolveOverloadIncrementKg(
  customIncrementKg: number | null | undefined,
  userDefaultIncrementKg: number
): number {
  if (typeof customIncrementKg === 'number' && customIncrementKg > 0) {
    return customIncrementKg;
  }
  return userDefaultIncrementKg > 0 ? userDefaultIncrementKg : 2.5;
}

export const DEFAULT_PREFERENCES: Omit<UserPreferences, 'user_id'> = {
  weight_unit: 'kg',
  height_unit: 'cm',
  volume_unit: 'ml',
  measurement_unit: 'cm',
  currency_symbol: '₹',
  currency_code: 'INR',
  default_weight_increment_kg: 2.5,
  theme_mode: 'light',
  sound_enabled: true,
  haptics_enabled: true,
  reduced_motion: false,
  ai_autonomy_mode: 'confirm_first',
  ai_voice_tts_enabled: true,
  ai_voice_preset: 'friday_female',
  ai_voice_rate: 1.08,
  ai_hd_voice_enabled: false,
  coach_memory: '',
  smart_adaptive_reminders: true,
  partner_nudge_enabled: false,
  rest_timer_sound_enabled: true,
  rest_timer_vibrate_enabled: true,
  rest_timer_notify_enabled: true,
  available_equipment: [
    'barbell',
    'dumbbells',
    'bench',
    'cable',
    'pullup_bar',
    'kettlebell',
    'plyo_box',
    'jump_rope',
  ],
  reference_workout_split: '',
};
