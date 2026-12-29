import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const LedgerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('budget_settings'),
    patch: z.object({
      target_monthly_budget: z.number().min(0).max(1000000).optional(),
      hard_max_budget: z.number().min(0).max(1000000).optional(),
      gym_monthly_fee: z.number().min(0).max(100000).optional(),
      gym_fee_cap: z.number().min(0).max(100000).optional(),
    }),
  }),
  z.object({
    type: z.literal('budget_item_upsert'),
    item: z.object({
      id: z.string().uuid().optional(),
      name: z.string().min(1).max(120),
      unit: z.string().min(1).max(30),
      qty_per_month: z.number().min(0).max(10000),
      unit_price: z.number().min(0).max(100000),
      notes: z.string().max(240).nullable().optional(),
      sort_order: z.number().int().min(0).max(500).optional(),
      is_active: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('budget_item_delete'),
    itemId: z.string().uuid(),
  }),
  z.object({
    type: z.literal('gear_toggle'),
    gearId: z.string().uuid(),
  }),
]);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = LedgerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid ledger payload' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const data = parsed.data;

    if (data.type === 'budget_settings') {
      const { data: savedSettings, error: settingsErr } = await supabase
        .from('budget_settings')
        .upsert(
          { user_id: user.id, ...data.patch, updated_at: new Date().toISOString() },
          { onConflict: 'user_id' }
        )
        .select('*')
        .maybeSingle();
      if (settingsErr) throw settingsErr;
      return NextResponse.json({ ok: true, data: savedSettings });
    } else if (data.type === 'budget_item_upsert') {
      if (data.item.id) {
        const { data: updatedRows, error: updateErr } = await supabase
          .from('budget_items')
          .update({
            name: data.item.name,
            unit: data.item.unit,
            qty_per_month: data.item.qty_per_month,
            unit_price: data.item.unit_price,
            notes: data.item.notes ?? null,
            ...(data.item.sort_order !== undefined ? { sort_order: data.item.sort_order } : {}),
            ...(data.item.is_active !== undefined ? { is_active: data.item.is_active } : {}),
          })
          .eq('id', data.item.id)
          .eq('user_id', user.id)
          .select('*');
        if (updateErr) throw updateErr;
        if (updatedRows && updatedRows.length > 0) {
          return NextResponse.json({ ok: true, data: updatedRows[0] });
        }
        const { data: insertedWithId, error: insIdErr } = await supabase
          .from('budget_items')
          .insert({ ...data.item, user_id: user.id })
          .select('*')
          .single();
        if (insIdErr) throw insIdErr;
        return NextResponse.json({ ok: true, data: insertedWithId });
      } else {
        const { data: insertedItem, error: insErr } = await supabase
          .from('budget_items')
          .insert({ ...data.item, user_id: user.id })
          .select('*')
          .single();
        if (insErr) throw insErr;
        return NextResponse.json({ ok: true, data: insertedItem });
      }
    } else if (data.type === 'budget_item_delete') {
      const { error: delErr } = await supabase
        .from('budget_items')
        .delete()
        .eq('id', data.itemId)
        .eq('user_id', user.id);
      if (delErr) throw delErr;
    } else if (data.type === 'gear_toggle') {
      const { data: existing, error: fetchErr } = await supabase
        .from('gear_checklist_items')
        .select('already_have')
        .eq('id', data.gearId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (fetchErr) throw fetchErr;
      if (existing) {
        const { error: toggleErr } = await supabase
          .from('gear_checklist_items')
          .update({ already_have: !existing.already_have })
          .eq('id', data.gearId)
          .eq('user_id', user.id);
        if (toggleErr) throw toggleErr;
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ledger update failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
