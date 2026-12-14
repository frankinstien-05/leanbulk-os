import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const PushSubSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(10),
    auth: z.string().min(6),
  }),
});

export async function GET(req: Request) {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const endpoint = searchParams.get('endpoint');

    const { data, error } = await auth.supabase
      .from('push_subscriptions')
      .select('id, endpoint')
      .eq('user_id', auth.user.id);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const list = data ?? [];
    const hasEndpoint = endpoint ? list.some((row) => row.endpoint === endpoint) : undefined;

    return NextResponse.json({
      ok: true,
      subscribed: list.length > 0,
      count: list.length,
      ...(hasEndpoint !== undefined ? { hasEndpoint } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Push status check failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = PushSubSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid push subscription' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { error } = await auth.supabase.from('push_subscriptions').upsert(
      {
        user_id: auth.user.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth_secret: parsed.data.keys.auth,
        user_agent: req.headers.get('user-agent') ?? null,
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Push subscribe failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json();
    const parsed = z.object({ endpoint: z.string().url() }).safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid endpoint' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { error } = await auth.supabase
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', parsed.data.endpoint)
      .eq('user_id', auth.user.id);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Push unsubscribe failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
