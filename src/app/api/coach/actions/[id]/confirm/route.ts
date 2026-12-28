import { NextResponse } from 'next/server';
import { z } from 'zod';
import { applyCoachServerMutation } from '@/lib/gemini/tools';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const ConfirmSchema = z.object({
  tool_name: z.string().min(1),
  title: z.string().min(1),
  args: z.record(z.unknown()),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid action payload' }, { status: 400 });
    }
    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }
    const { user, supabase } = auth;
    const { tool_name, title, args } = parsed.data;

    let beforeSnapshot: Record<string, unknown> = {};
    let afterSnapshot: Record<string, unknown> = {};

    const serverMutation = await applyCoachServerMutation(supabase, user.id, tool_name, args);
    if (serverMutation) {
      beforeSnapshot = serverMutation.beforeSnapshot;
      afterSnapshot = serverMutation.afterSnapshot;
    } else if (tool_name === 'auto_regenerate_plan') {
      const { data: latest } = await supabase
        .from('athlete_biometrics_log')
        .select('*')
        .eq('user_id', user.id)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const { data: prevItems } = await supabase
        .from('budget_items')
        .select('*')
        .eq('user_id', user.id);
      beforeSnapshot = { biometrics: latest, budgetItems: prevItems ?? [] };
      if (latest) {
        const nextKcal = Number(args.daily_calorie_target ?? latest.daily_calorie_target);
        const nextPro = Number(args.daily_protein_target_g ?? latest.daily_protein_target_g);
        const nextRate = Number(args.weekly_rate_kg ?? latest.weekly_rate_kg);
        const { data: updatedBio } = await supabase
          .from('athlete_biometrics_log')
          .update({
            daily_calorie_target: nextKcal,
            daily_protein_target_g: nextPro,
            weekly_rate_kg: nextRate,
          })
          .eq('id', latest.id)
          .eq('user_id', user.id)
          .select('*')
          .single();
        if (Array.isArray(args.updatedBudgetItems)) {
          for (const bi of args.updatedBudgetItems as Array<{ id?: string; qty_per_month?: number }>) {
            if (bi.id && typeof bi.qty_per_month === 'number') {
              await supabase
                .from('budget_items')
                .update({ qty_per_month: bi.qty_per_month })
                .eq('id', bi.id)
                .eq('user_id', user.id);
            }
          }
        }
        afterSnapshot = { biometrics: updatedBio };
      }
    }

    const { data: audit } = await supabase
      .from('ai_action_audit_log')
      .insert({
        user_id: user.id,
        tool_name,
        execution_mode: 'confirm_first',
        summary: title,
        payload_args: args,
        before_snapshot: beforeSnapshot,
        after_snapshot: afterSnapshot,
      })
      .select('*')
      .single();

    return NextResponse.json({ ok: true, data: audit });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Action confirmation failed';
    const status = /validation/i.test(msg) ? 400 : 500;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
