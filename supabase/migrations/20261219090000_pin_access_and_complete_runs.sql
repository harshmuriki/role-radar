-- 1. Pin each allowlisted email to the Supabase account that first claims it.
-- Pocket ID lets users edit their own email without verification, so the email claim
-- alone would let anyone with a Pocket ID account take over an allowlisted address.
alter table public.role_radar_allowed_emails
  add column if not exists user_id uuid unique references auth.users (id) on delete set null;

update public.role_radar_allowed_emails a
set user_id = u.id
from auth.users u
where a.user_id is null and lower(u.email) = a.email;

create or replace function public.role_radar_access_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.role_radar_allowed_emails
    where user_id = auth.uid()
       or (user_id is null and email = lower(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;

-- Called by the dashboard at sign-in: claims an unclaimed allowlist entry for this account.
create or replace function public.role_radar_claim_access()
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  if not exists (select 1 from public.role_radar_allowed_emails where user_id = auth.uid()) then
    update public.role_radar_allowed_emails
    set user_id = auth.uid()
    where user_id is null and email = lower(coalesce(auth.jwt() ->> 'email', ''));
  end if;
  return public.role_radar_access_allowed();
end;
$$;

revoke all on function public.role_radar_access_allowed() from public, anon;
revoke all on function public.role_radar_claim_access() from public, anon;
grant execute on function public.role_radar_access_allowed() to authenticated;
grant execute on function public.role_radar_claim_access() to authenticated;

-- 2. Mark runs complete only after every job is upserted, so the dashboard never
-- treats a half-published scan as the latest one.
alter table public.role_radar_runs add column if not exists completed_at timestamptz;
update public.role_radar_runs set completed_at = generated_at where completed_at is null;
