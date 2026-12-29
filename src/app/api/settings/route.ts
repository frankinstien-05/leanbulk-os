import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptField } from '@/lib/crypto/aes-gcm';
import { DEFAULT_NOTIFICATION_CADENCE } from '@/lib/seed/default-snapshot';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const SettingsSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('preferences'),
    patch: z.object({
      weight_unit: z.enum(['kg', 'lb']).optional(),
      height_unit: z.enum(['cm', 'ft_in']).optional(),
      volume_unit: z.enum(['ml', 'oz']).optional(),
      measurement_unit: z.enum(['cm', 'in']).optional(),
      currency_symbol: z.enum(['₹', '$', '€', '£']).optional(),
      default_weight_increment_kg: z.number().min(0.25).max(50).optional(),
      theme_mode: z.enum(['light', 'dark', 'system']).optional(),
      sound_enabled: z.boolean().optional(),
      haptics_enabled: z.boolean().optional(),
      reduced_motion: z.boolean().optional(),
      ai_autonomy_mode: z.enum(['confirm_first', 'autopilot']).optional(),
      ai_voice_tts_enabled: z.boolean().optional(),
      ai_voice_preset: z
        .enum(['us_male', 'british_male', 'friday_female', 'calm_female'])
        .optional(),
      ai_voice_rate: z.number().min(0.5).max(2.0).optional(),
      ai_hd_voice_enabled: z.boolean().optional(),
      coach_memory: z.string().max(4000).optional(),
      smart_adaptive_reminders: z.boolean().optional(),
      rest_timer_sound_enabled: z.boolean().optional(),
      rest_timer_vibrate_enabled: z.boolean().optional(),
      rest_timer_notify_enabled: z.boolean().optional(),
      available_equipment: z.array(z.string().min(1).max(60)).max(24).optional(),
      reference_workout_split: z.string().max(1500).optional(),
    }),
  }),
  z.object({
    type: z.literal('coach_memory'),
    coach_memory: z.string().max(4000),
  }),
  z.object({
    type: z.literal('byok_gemini_key'),
    apiKey: z.string().min(10).max(200),
  }),
  z.object({
    type: z.literal('habit_upsert'),
    habit: z.object({
      id: z.string().uuid().optional(),
      slug: z.string().min(1).max(120).optional(),
      title: z.string().min(1).max(120),
      xp_value: z.number().int().min(1).max(100),
      habit_type: z
        .enum(['boolean', 'numeric', 'workout_auto', 'calorie_auto', 'protein_auto'])
        .optional(),
      target_numeric: z.number().nullable().optional(),
      sort_order: z.number().int().min(0).max(500).optional(),
      is_active: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('habit_delete'),
    habitId: z.string().uuid(),
  }),
  z.object({
    type: z.literal('notification_toggle'),
    scheduleId: z.string().uuid(),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal('notification_seed_defaults'),
  }),
  z.object({
    type: z.literal('tour_completed'),
    completed: z.boolean(),
  }),
]);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = SettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid settings payload' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const data = parsed.data;

    if (data.type === 'preferences') {
      await supabase
        .from('user_preferences')
        .upsert({ user_id: user.id, ...data.patch, updated_at: new Date().toISOString() });
    } else if (data.type === 'coach_memory') {
      await supabase
        .from('user_preferences')
        .upsert({
          user_id: user.id,
          coach_memory: data.coach_memory,
          updated_at: new Date().toISOString(),
        });
    } else if (data.type === 'byok_gemini_key') {
      const encrypted = encryptField(data.apiKey, user.id);
      await supabase
        .from('user_preferences')
        .upsert({
          user_id: user.id,
          encrypted_byok_gemini_key: encrypted,
          updated_at: new Date().toISOString(),
        });
    } else if (data.type === 'habit_upsert') {
      const slug =
        data.habit.slug ||
        `${data.habit.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now()}`;
      if (data.habit.id) {
        const { data: updatedRows, error: updErr } = await supabase
          .from('habits')
          .update({
            title: data.habit.title,
            xp_value: data.habit.xp_value,
            ...(data.habit.sort_order !== undefined ? { sort_order: data.habit.sort_order } : {}),
            ...(data.habit.is_active !== undefined ? { is_active: data.habit.is_active } : {}),
          })
          .eq('id', data.habit.id)
          .eq('user_id', user.id)
          .select('id');
        if (updErr) throw updErr;
        if (!updatedRows || updatedRows.length === 0) {
          const { error: upsErr } = await supabase.from('habits').upsert(
            {
              id: data.habit.id,
              user_id: user.id,
              slug,
              title: data.habit.title,
              xp_value: data.habit.xp_value,
              habit_type: data.habit.habit_type ?? 'boolean',
              target_numeric: data.habit.target_numeric ?? null,
              sort_order: data.habit.sort_order ?? 99,
              is_active: data.habit.is_active ?? true,
            },
            { onConflict: 'id' }
          );
          if (upsErr) throw upsErr;
        }
      } else {
        await supabase.from('habits').insert({
          user_id: user.id,
          slug,
          title: data.habit.title,
          xp_value: data.habit.xp_value,
          habit_type: data.habit.habit_type ?? 'boolean',
          target_numeric: data.habit.target_numeric ?? null,
          sort_order: data.habit.sort_order ?? 99,
          is_active: data.habit.is_active ?? true,
        });
      }
    } else if (data.type === 'habit_delete') {
      await supabase.from('habits').delete().eq('id', data.habitId).eq('user_id', user.id);
    } else if (data.type === 'notification_toggle') {
      await supabase
        .from('notification_schedules')
        .update({ enabled: data.enabled })
        .eq('id', data.scheduleId)
        .eq('user_id', user.id);
    } else if (data.type === 'notification_seed_defaults') {
      // Replace schedules cleanly with non-duplicate defaults
      await supabase
        .from('notification_schedules')
        .delete()
        .eq('user_id', user.id);
      await supabase.from('notification_schedules').insert(
        DEFAULT_NOTIFICATION_CADENCE.map((item) => ({
          ...item,
          trigger_time: item.trigger_time.length === 5 ? `${item.trigger_time}:00` : item.trigger_time,
          user_id: user.id,
          enabled: true,
        }))
      );
      const { data: schedules } = await supabase
        .from('notification_schedules')
        .select('id, user_id, category, label, trigger_time, days_mask, enabled')
        .eq('user_id', user.id)
        .order('trigger_time');
      return NextResponse.json({ ok: true, schedules: schedules ?? [] });
    } else if (data.type === 'tour_completed') {
      await supabase
        .from('profiles')
        .update({ tour_completed: data.completed, updated_at: new Date().toISOString() })
        .eq('id', user.id);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Settings update failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
