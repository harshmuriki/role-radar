-- Relevance ranking written by the worker (relevance.py): an embedding
-- pre-filter score, an LLM judge grade (0-4) with a reason, and a combined
-- rank_score the dashboard sorts by. relevance_stage is 'ranked' for jobs that
-- passed the embedding step and 'embedding_filtered' for jobs it removed
-- (kept so the dashboard can list them at the bottom). Null means not scored.
alter table public.role_radar_jobs add column if not exists relevance_stage text check (relevance_stage in ('ranked', 'embedding_filtered'));
alter table public.role_radar_jobs add column if not exists relevance_key text;
alter table public.role_radar_jobs add column if not exists embedding_score real;
alter table public.role_radar_jobs add column if not exists judge_score smallint check (judge_score between 0 and 4);
alter table public.role_radar_jobs add column if not exists judge_reason text;
alter table public.role_radar_jobs add column if not exists judge_model text;
alter table public.role_radar_jobs add column if not exists judged_at timestamptz;
alter table public.role_radar_jobs add column if not exists rank_score real;
