-- Per-account triage marks (saved / applied / hidden) for Role Radar jobs.
-- Keyed by the stable job id, so marks survive re-scans. Each account can
-- read and write only its own marks, and only while allowlisted.

create table if not exists public.role_radar_job_marks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  job_id text not null,
  status text not null check (status in ('saved', 'applied', 'hidden')),
  updated_at timestamptz not null default now(),
  primary key (user_id, job_id)
);

alter table public.role_radar_job_marks enable row level security;
grant select, insert, update, delete on public.role_radar_job_marks to authenticated;
revoke all on public.role_radar_job_marks from anon;

drop policy if exists "Allowed users manage own job marks" on public.role_radar_job_marks;
create policy "Allowed users manage own job marks"
  on public.role_radar_job_marks for all to authenticated
  using ((select auth.uid()) = user_id and public.role_radar_access_allowed())
  with check ((select auth.uid()) = user_id and public.role_radar_access_allowed());
