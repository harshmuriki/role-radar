-- Rows inserted from the dashboard omit user_id and rely on a default of
-- auth.uid(). The self-hosted database was missing that default on companies
-- and source tests, so inserts arrived with a null owner and failed RLS
-- ("new row violates row-level security policy").
alter table public.role_radar_companies alter column user_id set default auth.uid();
-- One legacy company row has no owner, so companies.user_id stays nullable; RLS hides ownerless rows.
alter table public.role_radar_company_tests alter column user_id set default auth.uid();
alter table public.role_radar_company_tests alter column user_id set not null;

-- Remove leftover single-tenant policies. They let anyone in role_radar_admins
-- read or change every account's rows, and one scan-request policy skipped the
-- allowlist check. The "Allowed users ... own ..." policies remain the only ones.
drop policy if exists "Role Radar admins can read runs" on public.role_radar_runs;
drop policy if exists "Role Radar admins can read jobs" on public.role_radar_jobs;
drop policy if exists "Role Radar admins can read companies" on public.role_radar_companies;
drop policy if exists "Role Radar admins can add companies" on public.role_radar_companies;
drop policy if exists "Role Radar admins can update companies" on public.role_radar_companies;
drop policy if exists "Role Radar admins can delete companies" on public.role_radar_companies;
drop policy if exists "Admins can read source tests" on public.role_radar_company_tests;
drop policy if exists "Admins can request source tests" on public.role_radar_company_tests;
drop policy if exists "Users manage own scan requests" on public.role_radar_scan_requests;
