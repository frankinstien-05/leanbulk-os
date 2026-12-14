import { NextResponse } from 'next/server';
import { z } from 'zod';
import { wrapBackupPqc } from '@/lib/crypto/pqc-envelope';

const ExportSchema = z.object({
  passphrase: z.string().min(8).max(128),
  snapshot: z.record(z.unknown()),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ExportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid export request' },
        { status: 400 }
      );
    }

    const envelope = wrapBackupPqc(parsed.data.snapshot, parsed.data.passphrase);
    return NextResponse.json({ ok: true, data: envelope });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Backup export failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
