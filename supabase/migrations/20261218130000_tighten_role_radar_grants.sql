-- Source tests may only target the requesting user's own companies; otherwise a
-- user could queue a test against another account's company id and read back its
-- sample jobs.
drop policy if exists "Allowed users manage own tests" on public.role_radar_company_tests;
create policy "Allowed users manage own tests" on public.role_radar_company_tests
  for all to authenticated
  using ((select auth.uid()) = user_id and public.role_radar_access_allowed())
  with check (
    (select auth.uid()) = user_id
    and public.role_radar_access_allowed()
    and exists (
      select 1 from public.role_radar_companies c
      where c.id = company_id and c.user_id = (select auth.uid())
    )
  );

-- Supabase's default privileges grant anon/authenticated everything, including
-- TRUNCATE (which ignores RLS). Nothing reaches these tables signed out, and signed-in
-- access only needs the verbs RLS policies cover.
do $$
declare t text;
begin
  foreach t in array array[
    'role_radar_admins', 'role_radar_allowed_emails', 'role_radar_companies',
    'role_radar_company_tests', 'role_radar_job_marks', 'role_radar_jobs',
    'role_radar_runs', 'role_radar_scan_requests'
  ] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
  end loop;
end $$;

revoke execute on function public.role_radar_access_allowed() from anon, public;
grant execute on function public.role_radar_access_allowed() to authenticated;
