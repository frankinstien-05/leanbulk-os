-- ============================================================
-- 003_storage_and_cron.sql — Private Meal Photos Bucket & pg_cron
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'meal-photos',
  'meal-photos',
  false,
  524288, -- 512 KB max
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 524288,
  allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

drop policy if exists "Users access only own folder in meal-photos" on storage.objects;
create policy "Users access only own folder in meal-photos"
on storage.objects for all
using (
  bucket_id = 'meal-photos'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'meal-photos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Schedule 15-minute Web Push Reminder dispatcher & Supabase free-tier keep-alive
-- Note: Replace <PROJECT_REF> and <CRON_SECRET> when applying in Supabase SQL Editor if pg_cron + pg_net are enabled.
-- select cron.schedule(
--   'leanbulk-dispatch-reminders',
--   '*/15 * * * *',
--   $$
--     select net.http_post(
--       url := 'https://<PROJECT_REF>.supabase.co/functions/v1/dispatch-reminders',
--       headers := jsonb_build_object('Authorization', 'Bearer <SUPABASE_SERVICE_ROLE_KEY>'),
--       body := '{}'::jsonb
--     );
--   $$
-- );
-- select cron.schedule('leanbulk-keepalive', '0 3 * * *', $$ select count(*) from public.allowed_users; $$);
