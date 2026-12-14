import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/server';
import type { PartnerNudge, PartnerPulse } from '@/lib/types';

const PartnerNudgeSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Nudge message cannot be empty')
    .max(140, 'Nudge message must be 140 characters or less'),
});

export async function GET() {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { data, error } = await auth.supabase.rpc('get_partner_pulse');
    if (error) {
      const status = /allowlisted/i.test(error.message) ? 403 : 500;
      return NextResponse.json({ ok: false, error: error.message }, { status });
    }

    return NextResponse.json({ ok: true, data: data as PartnerPulse });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load partner pulse';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = PartnerNudgeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid nudge message' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { data: nudge, error } = await auth.supabase.rpc('send_partner_nudge', {
      p_message: parsed.data.message,
    });

    if (error) {
      const msg = error.message || 'Partner nudge failed';
      const status = /allowlisted/i.test(msg)
        ? 403
        : /enable partner pulse|not opted|between 1 and 140|no allowlisted training partner/i.test(msg)
          ? 400
          : 500;
      return NextResponse.json({ ok: false, error: msg }, { status });
    }

    return NextResponse.json({
      ok: true,
      data: nudge as PartnerNudge,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to send partner nudge';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
