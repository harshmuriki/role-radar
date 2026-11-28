# Role Radar

Role Radar is a static dashboard for jobs generated locally with `ats-scrapers` and stored in Supabase. Add company career URLs to a JSON file, run one Python command on your laptop, and the frontend displays only roles matching your filters from the last N days.

## Architecture

- **Static Next.js frontend**: the exported dashboard is served by nginx behind a Cloudflare tunnel at `roleradar.harshmuriki.com` and reads the current job data directly from Supabase with a publishable key.
- **Local Python generator**: `generate_jobs.py` uses `ats-scrapers` to discover the ATS from each company career URL, scrape and normalize the listings, apply your filters, and publish the result to Supabase.
- **Workday dates**: a minimal `ats-scrapers` subclass retains Workday relative posting dates so last-N filtering stays accurate.

## Run locally

```bash
conda activate role-radar
pip install -r requirements.txt
export SUPABASE_SECRET_KEY="your-sb-secret-key"
python generate_jobs.py
npm install
npm run build
```

Edit `data/filters.json` to define what relevant means to you. The generator writes its local JSON snapshots and publishes the latest matching jobs to Supabase. The secret key is local-only and must never be committed.

## Add company careers sites

Sign into the dashboard, use **Add careers site**, and enter the company name plus its careers-page URL. The next local `generate_jobs.py` run reads that list from Supabase and uses `ats-scrapers` to detect and scrape supported ATS pages directly (including Workday, Greenhouse, Lever, Ashby, Workable, iCIMS, and more).

For a custom-domain careers page that cannot be detected from its URL, expand **ATS override** and add the platform name and company slug. Unsupported sites are reported clearly in the local run output instead of being silently ignored.

Before adding a source, validate it without changing data or publishing jobs:

```bash
python generate_jobs.py --test-company "https://boards.greenhouse.io/company" --test-name "Company"
```

The command prints the detected ATS, the fetched job count, and a small role sample. For a custom-domain override, add `--test-ats greenhouse --test-slug company`.

## Private access

The dashboard authenticates through Supabase Auth using the dedicated Pocket ID custom OIDC provider `custom:pocket-id`. Configure the provider in self-hosted Supabase Auth and register its callback URL (`https://<supabase-domain>/auth/v1/callback`) in the dedicated Pocket ID client. Allow the frontend origin in Supabase Auth's redirect allow list.

`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are baked into the static build. Keep `SUPABASE_SECRET_KEY` server-side for the local worker and access-management script; never expose it to browser code.

Only emails in `role_radar_allowed_emails` can use Role Radar, and row-level security keeps each account scoped to its own data. Add an approved user from your local environment with:

```bash
export SUPABASE_SECRET_KEY="your-sb-secret-key"
conda run -n role-radar python grant_access.py your-email@example.com
```

## Deploy

The dashboard is a static export served by the `roleradar-web` nginx container (`~/docker-apps/role-radar-web`), exposed through the `roleradar-cloudflared` Cloudflare tunnel. Build and publish the current commit with:

```bash
sigillo run -p 01M20VC8WEVBXZR4BQRZYQ28KA --env prod -- scripts/deploy-web.sh
```

The script builds in a Node 22 container, backs up the current site folder, and replaces it. It prints a one-line rollback command.

## Conda environment

The local environment is named `role-radar`. Recreate it on another machine with `conda env create -f environment.yml`.

For the always-on Docker worker setup on another account or computer, see [LOCAL_WORKER_SETUP.md](LOCAL_WORKER_SETUP.md).
