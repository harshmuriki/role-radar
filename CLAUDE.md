# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Frontend (Next.js 15, React 19, static export):

```bash
npm run dev            # local dev server
npm run build          # static export to out/ (next.config.ts sets output: "export")
npm run lint
npm test               # vitest run (lib/*.test.ts)
npx vitest run lib/access.test.ts          # single test file
npx vitest run -t "test name substring"    # single test by name
```

The build throws at import time unless `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are set (`lib/supabase.ts`).

Python worker (conda env `role-radar`, see `environment.yml` / `requirements.txt`):

```bash
python -m unittest discover tests                                       # all Python tests (run from repo root)
python -m unittest tests.test_scan_requests                             # one module
python generate_jobs.py                                                  # full scrape + publish for one account
python generate_jobs.py --skip-upload                                    # write output/jobs.json + output/pipeline.json only
python generate_jobs.py --test-company "<careers-url>" --test-name "Co"  # validate a source; add --test-ats X --test-slug Y for overrides
python worker.py --once                                                  # one poll of the test/scan queues
python send_daily_digest.py --dry-run                                    # Brevo digest without sending or touching state
python grant_access.py someone@example.com                               # allowlist an email (--revoke, --list)
```

Docker worker: `docker-compose.yml` passes env vars through from the invoking shell, so supply them via `docker compose --env-file .env --env-file .env.<name> -p role-radar-<name> up -d --build` or `sigillo run -p <project> --env prod -- docker compose -p role-radar-<name> up -d --build` (how the live `role-radar-harsh` worker is run; its digest cron runs `run_daily_digest.py`). `ROLE_RADAR_STATE_DIR` overrides the digest-state mount. See `LOCAL_WORKER_SETUP.md`.

## Architecture

Two halves that communicate only through Supabase tables — there is no API server.

**Browser (static Next.js export, served by the `roleradar-web` nginx container behind a Cloudflare tunnel at roleradar.harshmuriki.com; deploy with `sigillo run -p 01M20VC8WEVBXZR4BQRZYQ28KA --env prod -- scripts/deploy-web.sh`)** — `app/page.tsx` renders `components/dashboard.tsx`, which talks to Supabase directly with the publishable key:
- Supabase is self-hosted at supabase.harshmuriki.com (Docker containers `supabase-*` on this machine; DB changes via `docker exec supabase-db psql`). Auth is Supabase Auth (email sign-in disabled) with the custom OIDC provider `custom:pocket-id` (Pocket ID). The client uses the PKCE flow. After sign-in the dashboard calls `role_radar_claim_access()`, which pins an unclaimed `role_radar_allowed_emails` entry to that account (`user_id`) and returns access; `role_radar_access_allowed()` (used by RLS) then matches on the pinned `user_id`, because Pocket ID lets users edit their email without verification. Sign-out ends only the Supabase session; the shared Pocket ID session is left alone.
- Reads `role_radar_runs` / `role_radar_jobs` (the newest run with `completed_at`, plus any newer run still publishing); recomputes job ages as of now from `posted_at`; `components/company-manager.tsx` does CRUD on `role_radar_companies`.
- "Run scan now" and the per-company test button don't scrape — they insert rows into `role_radar_scan_requests` / `role_radar_company_tests` with status `queued` and poll for the worker's result. `lib/*.ts` holds the small pure helpers (status/message formatting) that the vitest suite covers.

**Local worker (Python, Docker)** — runs on a user's own machine with `SUPABASE_SECRET_KEY` (never exposed to the browser):
- One worker per account; add one with `scripts/add-worker.sh <name> <email>` (writes `.env.<name>`, allowlists the email, starts Compose project `role-radar-<name>`).
- `worker.py` resolves its account once at startup (retrying until the person has signed in), then polls every `POLL_INTERVAL_SECONDS` (default 3): `process_queued_tests(client, user_id)` then `process_queued_scans(client, user_id, run_scan)`, both in `generate_jobs.py`. Both filter on the worker's own `user_id`; scans are claimed with a conditional `queued → running` update so duplicate workers can't double-run. A scan re-runs `generate_jobs.py` as a subprocess (bounded by `SCAN_TIMEOUT_SECONDS`) with `ROLE_RADAR_USER_ID` set. On startup, `fail_interrupted_scans()` fails that account's scans stuck in `running`.
- `worker.py` serves `GET /health` on `HEALTH_PORT` (8080; used by the Dockerfile `HEALTHCHECK` and `atlas.project.yaml`): 200 when the account is resolved and the last poll is fresh or a scan is running, else 503 with `last_error`.
- `generate_jobs.py` resolves the account via `worker_user_id()` (`ROLE_RADAR_USER_ID`, else looks up `ROLE_RADAR_USER_EMAIL` via the paginated auth admin API). With a secret key it loads companies from Supabase for that user; without one it falls back to `data/companies.json`.
- Scraping uses the `ats-scrapers` package (`get_scraper_for_url`, or `get_scraper(ats_type, slug)` for ATS overrides). `RoleRadarWorkdayScraper` subclasses the Workday adapter only to keep Workday's relative "Posted N days ago" string in `raw`, which `age_in_days()` uses for the posted-within filter.
- Filtering: global filters from `data/filters.json` (or `ROLE_RADAR_FILTERS_FILE`) are merged with each company's `posted_within_days` and `role_filters` (non-empty company values override). See `job_matches()` for supported keys (`title`, `title_all`, `description_all`, `exclude_any`, `remote`, etc.).
- `publish_to_supabase()` inserts a `role_radar_runs` row, upserts jobs on `(user_id, id)` stamped with `last_seen_run_id`, then deletes that user's jobs not seen in this run, and only then sets the run's `completed_at` — so the table always holds exactly the latest scan per user.
- `relevance.py` (called from `generate_jobs.main()` via `rank_by_relevance()`): after the keyword filters, descriptions are fetched only for matched jobs (`scraper.enrich_descriptions`), then each job is embedded (OpenAI `text-embedding-3-small`) and scored as max similarity to the positive anchors minus max similarity to the negative anchors in `data/relevance.json` (or `ROLE_RADAR_RELEVANCE_FILE`). Jobs below `embedding_min_score` get `relevance_stage = 'embedding_filtered'` and are kept but not judged. The rest are graded 0-4 by an LLM judge (`judge_model`, default `gpt-6-luna`; env `OPENAI_JUDGE_MODEL`), cached per job by `relevance_key` (a hash of posting text, profile, rubric and model). `rank_score` orders the dashboard's "Best match" view, and `fit`/`fit_reason` are derived from the grade (fit = yes at 3+). Needs `OPENAI_API_KEY`; without it jobs stay unscored and the scan still publishes. `exclude_any` matches title and team only, not descriptions. Per-company `role_filters.allow_undated: true` keeps jobs from boards that publish no posting date (Google, Gem, Rippling). Workday boards are scraped one request at a time; per-company `search_text`, `workday_facets` and `workday_max_results` narrow the crawl for tenants behind Cloudflare (NVIDIA, Boston Dynamics). The dashboard's company form merges into `role_filters`, so it preserves keys it doesn't show.
- `send_daily_digest.py` emails new filtered jobs via Brevo, de-duplicating against a JSON state file (`EMAIL_STATE_FILE`, persisted in the `.role-radar-state/` volume).

**Database (`supabase/migrations/`)** — multi-tenancy is enforced by RLS: policies require `(select auth.uid()) = user_id and public.role_radar_access_allowed()`. The schema went back and forth between shared and private workspaces; the latest migrations restore private per-user workspaces, which is the intended model. Several Python tests (`tests/test_shared_workspace.py`, `tests/test_company_url_uniqueness_migration.py`) assert on literal strings in migration SQL and in `generate_jobs.py` source, so renaming policies or reformatting those queries will break them.

## Knowledge graph (from AGENTS.md)

`graphify-out/` holds a code knowledge graph. For codebase questions, prefer `graphify query "<question>"`, `graphify path "<A>" "<B>"`, or `graphify explain "<concept>"` before raw grepping; use `graphify-out/wiki/index.md` (if present) for broad navigation and `graphify-out/GRAPH_REPORT.md` only for broad architecture review. Dirty `graphify-out/` files are expected. After modifying code, run `graphify update .`.
