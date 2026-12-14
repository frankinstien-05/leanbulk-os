import { NextResponse } from 'next/server';
import webpush from 'web-push';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const TestPushBodySchema = z
  .object({
    title: z.string().min(1).max(120).optional(),
    body: z.string().min(1).max(300).optional(),
    url: z.string().min(1).max(200).optional(),
  })
  .optional();

function getVapidConfig() {
  const publicKey = (
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ??
    process.env.VAPID_PUBLIC_KEY ??
    ''
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = (process.env.VAPID_SUBJECT ?? 'mailto:owner@leanbulk.local').trim();

  if (
    !publicKey ||
    !privateKey ||
    publicKey.startsWith('your-') ||
    privateKey.startsWith('your-')
  ) {
    return null;
  }
  return { publicKey, privateKey, subject };
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const vapid = getVapidConfig();
    if (!vapid) {
      return NextResponse.json(
        {
          ok: false,
          error: 'VAPID keys are not configured on the server.',
        },
        { status: 500 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = TestPushBodySchema.safeParse(rawBody);
    const custom = parsed.success ? parsed.data : undefined;

    const { data: subs, error: subsError } = await auth.supabase
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth_secret')
      .eq('user_id', auth.user.id);

    if (subsError) {
      return NextResponse.json(
        { ok: false, error: subsError.message },
        { status: 500 }
      );
    }

    if (!subs || subs.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'No push subscription found for your account. Click "Enable PWA Push" on this device first.',
        },
        { status: 404 }
      );
    }

    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

    const payload = JSON.stringify({
      title: custom?.title ?? 'LeanBulk OS • PUSH TEST',
      body:
        custom?.body ??
        'Mobile Web Push is active. Scheduled 7:00 AM–10:15 PM reminders will fire on time.',
      url: custom?.url ?? '/settings#notifications',
    });

    const results = await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth_secret,
              },
            },
            payload,
            { TTL: 86400, urgency: 'high' }
          );
          return { id: sub.id, ok: true as const };
        } catch (err) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : undefined;
          const message = err instanceof Error ? err.message : String(err);

          if (statusCode === 404 || statusCode === 410) {
            await auth.supabase
              .from('push_subscriptions')
              .delete()
              .eq('id', sub.id)
              .eq('user_id', auth.user.id);
          }
          return { id: sub.id, ok: false as const, statusCode, message };
        }
      })
    );

    let sent = 0;
    let cleaned = 0;
    const errors: string[] = [];

    for (const r of results) {
      if (r.status === 'fulfilled') {
        if (r.value.ok) {
          sent += 1;
        } else {
          if (r.value.statusCode === 404 || r.value.statusCode === 410) {
            cleaned += 1;
          }
          errors.push(
            r.value.statusCode
              ? `HTTP ${r.value.statusCode}: ${r.value.message}`
              : r.value.message
          );
        }
      } else {
        errors.push(String(r.reason));
      }
    }

    if (sent === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            cleaned > 0
              ? 'Stored push subscription expired and was removed. Re-enable PWA Push on this device.'
              : `Push dispatch failed: ${errors[0] ?? 'Unknown error'}`,
          sent,
          failed: subs.length,
          cleaned,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      sent,
      failed: subs.length - sent,
      cleaned,
      message: `Test notification sent to ${sent} active device(s).`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Test push failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
