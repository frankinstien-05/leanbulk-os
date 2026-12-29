import { NextResponse } from 'next/server';
import {
  checkAndIncrementAiRateLimit,
  resolveEnvGeminiApiKey,
  resolveGeminiApiKey,
} from '@/lib/gemini/client';
import { estimateFoodFromImage, FoodAnalysisError } from '@/lib/gemini/food-vision';
import { getAuthenticatedUser, isSupabaseConfigured } from '@/lib/supabase/server';

const MAX_IMAGE_BYTES = 512 * 1024; // 512 KB hard server limit

function detectAllowedImageMime(buf: Buffer): 'image/webp' | 'image/jpeg' | 'image/png' | null {
  if (buf.length < 12) return null;
  // WebP: "RIFF"...."WEBP"
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  return null;
}

function parseOptionalPositiveNumber(val: FormDataEntryValue | null, max: number): number | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.min(max, num);
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser().catch(() => null);
    if (!auth && isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const form = await req.formData();
    const file = form.get('image');
    const hint = typeof form.get('hint') === 'string' ? String(form.get('hint')).slice(0, 200) : undefined;
    const mode = form.get('mode') === 'fridge_plan' ? 'fridge_plan' : 'log';
    const remainingKcal = parseOptionalPositiveNumber(form.get('remainingKcal'), 6000);
    const remainingProteinG = parseOptionalPositiveNumber(form.get('remainingProteinG'), 400);

    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'Image file is required.' }, { status: 400 });
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Compressed meal photo exceeds 512 KB limit.' },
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

    let apiKey: string | null = null;

    if (auth) {
      const [rate, resolvedKey] = await Promise.all([
        checkAndIncrementAiRateLimit(auth.supabase, auth.user.id),
        resolveGeminiApiKey(auth.supabase, auth.user.id),
      ]);
      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI quota reached (30/hr).' },
          { status: 429 }
        );
      }
      apiKey = resolvedKey;
    } else {
      apiKey = resolveEnvGeminiApiKey();
    }

    const ext = detectedMime === 'image/webp' ? 'webp' : detectedMime === 'image/png' ? 'png' : 'jpg';
    const objectPath = auth ? `${auth.user.id}/${crypto.randomUUID()}.${ext}` : null;

    const uploadPromise: Promise<string | null> =
      auth && objectPath
        ? auth.supabase.storage
            .from('meal-photos')
            .upload(objectPath, bytes, { contentType: detectedMime, upsert: false })
            .then(({ error }) => (error ? null : objectPath))
            .catch(() => null)
        : Promise.resolve(null);

    const [estimation, storageImagePath] = await Promise.all([
      estimateFoodFromImage(bytes, detectedMime, hint, apiKey, {
        mode,
        remainingKcal,
        remainingProteinG,
      }),
      uploadPromise,
    ]);

    return NextResponse.json({
      ok: true,
      data: {
        ...estimation,
        storage_image_path: storageImagePath,
      },
    });
  } catch (err) {
    if (err instanceof FoodAnalysisError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Food image analysis failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
