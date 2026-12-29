import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAndIncrementAiRateLimit,
  resolveEnvGeminiApiKey,
  resolveGeminiApiKeyFromEncrypted,
} from '@/lib/gemini/client';
import {
  buildEquipmentWorkoutPlan,
  type EquipmentPhotoInput,
} from '@/lib/gemini/equipment-vision';
import {
  applyCoachServerMutation,
  buildProposedActionFromToolCall,
} from '@/lib/gemini/tools';
import { getAuthenticatedUser, isSupabaseConfigured } from '@/lib/supabase/server';

const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_PHOTOS = 4;

const OptionalMetaSchema = z.object({
  note: z.string().max(400).optional(),
  goalPhase: z.string().max(40).optional(),
  autonomyMode: z.enum(['confirm_first', 'autopilot']).optional(),
});

function detectAllowedImageMime(
  buf: Buffer
): 'image/webp' | 'image/jpeg' | 'image/png' | null {
  if (buf.length < 12) return null;
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  return null;
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser().catch(() => null);
    if (!auth && isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const form = await req.formData().catch(() => null);

    if (!form) {
      return NextResponse.json(
        { ok: false, error: 'Multipart form data with equipment photo(s) is required.' },
        { status: 400 }
      );
    }

    const rawEntries = [
      ...form.getAll('images'),
      ...form.getAll('image'),
    ].filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (rawEntries.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Upload at least 1 gym equipment photo.' },
        { status: 400 }
      );
    }

    if (rawEntries.length > MAX_PHOTOS) {
      return NextResponse.json(
        { ok: false, error: `Maximum ${MAX_PHOTOS} equipment photos per scan.` },
        { status: 400 }
      );
    }

    const photos: EquipmentPhotoInput[] = [];
    for (const file of rawEntries) {
      if (file.size > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Compressed equipment photo exceeds 512 KB limit.' },
          { status: 413 }
        );
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const mimeType = detectAllowedImageMime(bytes);
      if (!mimeType) {
        return NextResponse.json(
          { ok: false, error: 'Unsupported image format. Upload WebP, JPEG, or PNG.' },
          { status: 400 }
        );
      }
      photos.push({ bytes, mimeType });
    }

    const parsedMeta = OptionalMetaSchema.safeParse({
      note: typeof form.get('note') === 'string' ? form.get('note') : undefined,
      goalPhase: typeof form.get('goalPhase') === 'string' ? form.get('goalPhase') : undefined,
      autonomyMode:
        form.get('autonomyMode') === 'autopilot' || form.get('autonomyMode') === 'confirm_first'
          ? form.get('autonomyMode')
          : undefined,
    });

    if (!parsedMeta.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid equipment scan options.' },
        { status: 400 }
      );
    }

    let autonomyMode: 'confirm_first' | 'autopilot' =
      parsedMeta.data.autonomyMode ?? 'confirm_first';
    let apiKey: string | null = null;
    let athleteContext: Parameters<typeof buildEquipmentWorkoutPlan>[1] = {
      goal_phase: parsedMeta.data.goalPhase ?? 'lean_bulk',
      user_note: parsedMeta.data.note,
    };

    if (auth) {
      const [rate, prefsRes, bioRes, daysRes] = await Promise.all([
        checkAndIncrementAiRateLimit(auth.supabase, auth.user.id),
        auth.supabase
          .from('user_preferences')
          .select('ai_autonomy_mode, encrypted_byok_gemini_key, coach_memory')
          .eq('user_id', auth.user.id)
          .maybeSingle(),
        auth.supabase
          .from('athlete_biometrics_log')
          .select('goal_phase, weight_kg, target_weight_kg, weekly_rate_kg')
          .eq('user_id', auth.user.id)
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        auth.supabase
          .from('workout_days')
          .select('day_of_week, session_name, session_type')
          .eq('user_id', auth.user.id)
          .order('day_of_week', { ascending: true }),
      ]);

      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI quota reached (30/hr).' },
          { status: 429 }
        );
      }

      if (prefsRes.data?.ai_autonomy_mode === 'autopilot') {
        autonomyMode = 'autopilot';
      }

      apiKey = resolveGeminiApiKeyFromEncrypted(
        prefsRes.data?.encrypted_byok_gemini_key,
        auth.user.id
      );

      athleteContext = {
        goal_phase: bioRes.data?.goal_phase ?? athleteContext.goal_phase,
        weight_kg: bioRes.data?.weight_kg ?? null,
        target_weight_kg: bioRes.data?.target_weight_kg ?? null,
        weekly_rate_kg: bioRes.data?.weekly_rate_kg ?? null,
        coach_memory:
          typeof prefsRes.data?.coach_memory === 'string' ? prefsRes.data.coach_memory : '',
        user_note: parsedMeta.data.note,
        current_workout_days: daysRes.data ?? [],
      };
    } else {
      apiKey = resolveEnvGeminiApiKey();
    }

    const plan = await buildEquipmentWorkoutPlan(photos, athleteContext, apiKey);
    const planArgs = {
      detectedEquipment: plan.detectedEquipment,
      coachSummary: plan.coachSummary,
      days: plan.days,
    };

    if (auth && autonomyMode === 'autopilot') {
      const mutation = await applyCoachServerMutation(
        auth.supabase,
        auth.user.id,
        'apply_equipment_plan',
        planArgs
      );
      let autoAppliedAudit = null;
      if (mutation) {
        const { data: audit } = await auth.supabase
          .from('ai_action_audit_log')
          .insert({
            user_id: auth.user.id,
            tool_name: 'apply_equipment_plan',
            execution_mode: 'autopilot',
            summary: mutation.summary,
            payload_args: planArgs,
            before_snapshot: mutation.beforeSnapshot,
            after_snapshot: mutation.afterSnapshot,
          })
          .select('*')
          .single();
        autoAppliedAudit = audit ?? null;
      }

      void Promise.resolve(
        auth.supabase.from('ai_messages').insert({
          user_id: auth.user.id,
          role: 'assistant',
          content: plan.coachSummary,
          proposed_actions: null,
        })
      ).catch(() => {});

      return NextResponse.json({
        ok: true,
        data: {
          ...plan,
          autonomyMode,
          proposedAction: null,
          autoAppliedAudit,
        },
      });
    }

    const proposedAction = buildProposedActionFromToolCall('apply_equipment_plan', planArgs, {});

    if (auth) {
      void Promise.resolve(
        auth.supabase.from('ai_messages').insert({
          user_id: auth.user.id,
          role: 'assistant',
          content: plan.coachSummary,
          proposed_actions: [proposedAction],
        })
      ).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      data: {
        ...plan,
        autonomyMode,
        proposedAction,
        autoAppliedAudit: null,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gym equipment analysis failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
