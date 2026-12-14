import { NextResponse } from 'next/server';
import { z } from 'zod';
import { decryptOptionalField, encryptOptionalField } from '@/lib/crypto/aes-gcm';
import { getTodayIsoDate } from '@/lib/seed/default-snapshot';
import { evaluateMilestoneStatus } from '@/lib/scoring';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const MAX_SNAPSHOT_BYTES = 512 * 1024; // 512 KB bucket limit

function detectAllowedImageMime(buf: Buffer): 'image/webp' | 'image/jpeg' | 'image/png' | null {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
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

async function fetchSignedSnapshots(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedUser>>>['supabase'],
  userId: string
) {
  const { data: rows, error } = await supabase
    .from('progress_snapshots')
    .select('id, user_id, snapshot_date, storage_path, note, weight_kg, created_at')
    .eq('user_id', userId)
    .order('snapshot_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(24);

  if (error || !rows) return [];

  return await Promise.all(
    rows.map(async (row) => {
      const { data: signed } = await supabase.storage
        .from('meal-photos')
        .createSignedUrl(row.storage_path, 3600);
      return {
        ...row,
        note: row.note ?? '',
        weight_kg: row.weight_kg !== null && row.weight_kg !== undefined ? Number(row.weight_kg) : null,
        signed_url: signed?.signedUrl ?? null,
      };
    })
  );
}

const BiometricsSchema = z.object({
  type: z.literal('biometrics').optional(),
  age_years: z.number().int().min(0).max(100).nullable().optional(),
  sex: z.enum(['male', 'female', 'unspecified']).nullable().optional(),
  height_cm: z.number().min(0).max(250).nullable().optional(),
  weight_kg: z.number().min(0).max(300),
  body_fat_pct: z.number().min(3).max(70).nullable().optional(),
  body_type: z.string().max(60).nullable().optional(),
  goal_phase: z.enum(['lean_bulk', 'cut', 'maintenance', 'recomp']).default('lean_bulk'),
  activity_level: z.string().default('moderately_active'),
  target_weight_kg: z.number().min(0).max(300).nullable().optional(),
  weekly_rate_kg: z.number().min(-2).max(2).default(0.25),
  daily_calorie_target: z.number().int().min(0).max(7000).default(2850),
  daily_protein_target_g: z.number().int().min(0).max(400).default(125),
  waist_cm: z.number().min(0).max(200).nullable().optional(),
  chest_cm: z.number().min(0).max(200).nullable().optional(),
  arms_cm: z.number().min(0).max(80).nullable().optional(),
  shoulders_cm: z.number().min(0).max(200).nullable().optional(),
  thighs_cm: z.number().min(0).max(150).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const WeeklyMilestoneSchema = z.object({
  type: z.literal('weekly_milestone'),
  weekNumber: z.number().int().min(0).max(52),
  weightKg: z.number().min(25).max(300),
  hitOverload: z.boolean().optional(),
  budgetAdhered: z.boolean().optional(),
  topPrNote: z.string().max(240).optional(),
});

export async function GET(req: Request) {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const { searchParams } = new URL(req.url);

    if (searchParams.get('type') === 'progress_snapshots') {
      const snapshots = await fetchSignedSnapshots(supabase, user.id);
      return NextResponse.json({ ok: true, data: snapshots });
    }

    const [{ data, error }, snapshots] = await Promise.all([
      supabase
        .from('athlete_biometrics_log')
        .select('*')
        .eq('user_id', user.id)
        .order('recorded_at', { ascending: false })
        .limit(25),
      fetchSignedSnapshots(supabase, user.id),
    ]);
    if (error) throw error;

    const decrypted = (data ?? []).map((row) => ({
      ...row,
      notes: decryptOptionalField(row.encrypted_notes, user.id),
    }));
    return NextResponse.json({ ok: true, data: decrypted, progressSnapshots: snapshots });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Biometrics fetch failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const contentType = req.headers.get('content-type') ?? '';

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('image') ?? form.get('file');
      const noteRaw = form.get('note');
      const dateRaw = form.get('snapshotDate');
      const weightRaw = form.get('weightKg');

      if (!(file instanceof File)) {
        return NextResponse.json({ ok: false, error: 'Snapshot image file is required.' }, { status: 400 });
      }
      if (file.size > MAX_SNAPSHOT_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Compressed progress snapshot exceeds 512 KB limit.' },
          { status: 413 }
        );
      }

      const bytes = Buffer.from(await file.arrayBuffer());
      const detectedMime = detectAllowedImageMime(bytes);
      if (!detectedMime) {
        return NextResponse.json(
          { ok: false, error: 'Unsupported image magic bytes. Upload WebP, JPEG, or PNG.' },
          { status: 400 }
        );
      }

      const snapshotDate =
        typeof dateRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateRaw)
          ? dateRaw
          : getTodayIsoDate();
      const note = typeof noteRaw === 'string' ? noteRaw.trim().slice(0, 300) : '';
      const parsedWeight =
        typeof weightRaw === 'string' && weightRaw.trim() !== ''
          ? Number(weightRaw)
          : null;
      const weightKg =
        parsedWeight !== null && Number.isFinite(parsedWeight) && parsedWeight >= 20 && parsedWeight <= 300
          ? Math.round(parsedWeight * 100) / 100
          : null;

      const ext = detectedMime === 'image/webp' ? 'webp' : detectedMime === 'image/png' ? 'png' : 'jpg';
      const storagePath = `${user.id}/progress/${crypto.randomUUID()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from('meal-photos')
        .upload(storagePath, bytes, { contentType: detectedMime, upsert: false });

      if (uploadError) {
        return NextResponse.json(
          { ok: false, error: uploadError.message || 'Progress snapshot upload failed' },
          { status: 500 }
        );
      }

      const { data: inserted, error: insertError } = await supabase
        .from('progress_snapshots')
        .insert({
          user_id: user.id,
          snapshot_date: snapshotDate,
          storage_path: storagePath,
          note,
          weight_kg: weightKg,
        })
        .select('id, user_id, snapshot_date, storage_path, note, weight_kg, created_at')
        .single();

      if (insertError) {
        await supabase.storage.from('meal-photos').remove([storagePath]);
        throw insertError;
      }

      const { data: signed } = await supabase.storage
        .from('meal-photos')
        .createSignedUrl(storagePath, 3600);

      return NextResponse.json({
        ok: true,
        data: {
          ...inserted,
          note: inserted.note ?? '',
          weight_kg: inserted.weight_kg !== null ? Number(inserted.weight_kg) : null,
          signed_url: signed?.signedUrl ?? null,
        },
      });
    }

    const body = await req.json();

    if (body?.type === 'weekly_milestone') {
      const parsed = WeeklyMilestoneSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid milestone payload' },
          { status: 400 }
        );
      }

      const { weekNumber, weightKg, hitOverload, budgetAdhered, topPrNote } = parsed.data;
      const [{ data: milestones }, { data: bio }] = await Promise.all([
        supabase
          .from('weekly_milestones')
          .select('*')
          .eq('user_id', user.id)
          .order('week_number'),
        supabase
          .from('athlete_biometrics_log')
          .select('target_weight_kg, weekly_rate_kg')
          .eq('user_id', user.id)
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const prev = (milestones ?? []).find((m) => m.week_number === weekNumber - 1);
      const threeAgo = (milestones ?? []).find((m) => m.week_number === weekNumber - 3);
      const evaluated = evaluateMilestoneStatus({
        weekNumber,
        morningWeightKg: weightKg,
        previousWeightKg: prev?.morning_weight_kg ?? null,
        weightThreeWeeksAgoKg: threeAgo?.morning_weight_kg ?? null,
        finalGoalWeightKg: bio?.target_weight_kg ?? 65.0,
        targetWeeklyRateKg: bio?.weekly_rate_kg ?? 0.25,
      });

      await supabase
        .from('weekly_milestones')
        .update({
          morning_weight_kg: weightKg,
          weigh_in_date: new Date().toISOString().slice(0, 10),
          weekly_change_kg: evaluated.weeklyChangeKg,
          status: evaluated.status,
          ...(typeof hitOverload === 'boolean' ? { hit_overload: hitOverload } : {}),
          ...(typeof budgetAdhered === 'boolean' ? { budget_adhered: budgetAdhered } : {}),
          ...(topPrNote ? { top_pr_note: topPrNote } : {}),
        })
        .eq('user_id', user.id)
        .eq('week_number', weekNumber);

      return NextResponse.json({ ok: true, data: evaluated });
    }

    const parsed = BiometricsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid biometrics payload' },
        { status: 400 }
      );
    }

    const { notes, type: _omit, ...rest } = parsed.data;
    const { data, error } = await supabase
      .from('athlete_biometrics_log')
      .insert({
        ...rest,
        user_id: user.id,
        encrypted_notes: encryptOptionalField(notes, user.id),
      })
      .select('*')
      .single();

    if (error) throw error;

    // Also update 16-week target weight trajectory when starting weight > 0
    if (rest.weight_kg > 0) {
      const rate = rest.weekly_rate_kg ?? 0.25;
      const goal = rest.target_weight_kg && rest.target_weight_kg > 0 ? rest.target_weight_kg : null;
      for (let week = 0; week <= 16; week += 1) {
        let proj = Number((rest.weight_kg + week * rate).toFixed(2));
        if (goal !== null) {
          proj = rate >= 0 ? Math.min(goal, proj) : Math.max(goal, proj);
        }
        await supabase
          .from('weekly_milestones')
          .update({
            target_weight_kg: proj,
            ...(week === 0 ? { morning_weight_kg: rest.weight_kg, status: 'Baseline', weekly_change_kg: 0 } : {}),
          })
          .eq('user_id', user.id)
          .eq('week_number', week);
      }
    }

    return NextResponse.json({ ok: true, data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Biometrics save failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json();
    const parsed = z
      .object({
        type: z.literal('progress_snapshot').optional(),
        id: z.string().uuid(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid snapshot id' }, { status: 400 });
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { user, supabase } = auth;
    const { data: existing } = await supabase
      .from('progress_snapshots')
      .select('id, storage_path')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ ok: false, error: 'Snapshot not found' }, { status: 404 });
    }

    if (existing.storage_path?.startsWith(`${user.id}/progress/`)) {
      await supabase.storage.from('meal-photos').remove([existing.storage_path]);
    }

    const { error } = await supabase
      .from('progress_snapshots')
      .delete()
      .eq('id', parsed.data.id)
      .eq('user_id', user.id);

    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Snapshot delete failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
