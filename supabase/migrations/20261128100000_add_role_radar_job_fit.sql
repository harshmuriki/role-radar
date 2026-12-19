-- AI relevance check written by the worker: whether a matched job fits the
-- account's profile (e.g. "summer research internship"), with a short reason.
-- Null means not rated (no API key configured, or the check failed).
alter table public.role_radar_jobs add column if not exists fit text check (fit in ('yes', 'no'));
alter table public.role_radar_jobs add column if not exists fit_reason text;
alter table public.role_radar_jobs add column if not exists fit_checked_at timestamptz;
