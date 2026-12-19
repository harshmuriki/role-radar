# Run a Role Radar local worker

Use this guide on each account's computer. One Docker worker serves one signed-in Role Radar account and never exposes the computer to the internet.

## 1. Get the code

```bash
git clone https://github.com/harshmuriki/role-radar.git
cd role-radar
```

Install and open Docker Desktop before continuing.

## 2. Create local secrets

```bash
cp .env.example .env
```

Edit `.env` and set these values:

```bash
SUPABASE_SECRET_KEY=sb_secret_your_project_secret
ROLE_RADAR_USER_EMAIL=the-email-used-to-sign-in@example.com
```

Never commit `.env`. The secret key stays only on this computer.

## 3. Start the always-on worker

```bash
docker compose --env-file .env -p role-radar up -d --build
```

The worker polls Supabase every three seconds. Clicking **Run scan now** in the dashboard triggers an immediate full scrape and publish for this account. The test-tube button next to a company similarly runs an immediate source test. This worker performs both operations and writes the results back.

## 4. Check or stop it

```bash
docker compose -p role-radar ps
docker compose -p role-radar logs -f
docker compose -p role-radar down
```

## How secrets reach the container

`docker-compose.yml` passes variables through from the environment of the
`docker compose` command. Supply them either with layered env files
(`docker compose --env-file .env --env-file .env.<name> ...`, later files win)
or with sigillo (`sigillo run -p <project> --env prod -- docker compose ...`).
Set `ROLE_RADAR_STATE_DIR` to reuse an existing digest-state folder.

## Add another account

Every account gets its own worker container. A worker only claims tests and
scans owned by its account, so workers never see or run another person's work.

1. Pick a short name (lowercase letters, digits, dashes) and the email the person will sign in with.
2. From the repository root, with the shared `.env` already in place, run:

   ```bash
   scripts/add-worker.sh alice alice@example.com
   ```

   This writes `.env.alice` (account email, digest recipient, its own digest
   state file), adds the email to `role_radar_allowed_emails`, and starts the
   Compose project `role-radar-alice`.
3. Ask the person to sign in to the dashboard once with Pocket ID. Until then
   the worker waits and reports the reason on its health endpoint.

Manage access directly with `grant_access.py`:

```bash
docker compose -p role-radar run --rm role-radar-worker python grant_access.py --list
docker compose -p role-radar run --rm role-radar-worker python grant_access.py alice@example.com --revoke
```

To remove an account's worker: `docker compose -p role-radar-alice down`, then delete `.env.alice`.

## Worker health

Each worker serves `GET /health` on port 8080 inside its container (not
published to the host). It returns 200 with JSON status when the account is
resolved and the last poll succeeded, and 503 with `last_error` otherwise.
Docker's `HEALTHCHECK` uses it, so `docker compose -p role-radar-alice ps`
shows `healthy` or `unhealthy`. Tunables (set in `.env` or `.env.<name>`):
`POLL_INTERVAL_SECONDS` (3), `SCAN_TIMEOUT_SECONDS` (1800), `MAX_BACKOFF_SECONDS` (60), `HEALTH_PORT` (8080).

If a worker restarts during a scan, it marks that scan as failed on startup so
the dashboard stops waiting for it.

## AI fit check (optional)

After keyword filtering, the worker can ask a cheap OpenAI model whether each
matched job fits the account (for example "summer research internship"), and
the dashboard's **Research fit** filter shows only good fits by default. Each job
is rated once and the rating is reused on later scans while its title is unchanged.

Set in the account's environment (sigillo or `.env.<name>`):

- `OPENAI_API_KEY`: turns the check on. Without it jobs stay "Not rated yet".
- `OPENAI_FIT_MODEL`: model name (default `gpt-4o-mini`).
- `ROLE_RADAR_FIT_PROFILE`: plain-language description of a good fit. The default
  describes robotics/ML research internships for summer 2027 (see `fit_check.py`).

## Run a full scan manually

The worker handles test requests. To publish the latest jobs for this account, run:

```bash
docker compose -p role-radar exec role-radar-worker python generate_jobs.py
```

Each worker is scoped to `ROLE_RADAR_USER_EMAIL`, so accounts cannot process or view one another's company sources, tests, scans, or jobs.

## 5. Configure and schedule the daily email

Add these server-only values to `.env`. `EMAIL_FROM` must be a verified sender in Brevo:

```bash
BREVO_API_KEY=xkeysib-your-brevo-api-key
EMAIL_TO=your-recipient@example.com
EMAIL_FROM=verified-sender@yourdomain.com
EMAIL_FROM_NAME=Role Radar
EMAIL_TIMEZONE=America/Los_Angeles
EMAIL_STATE_FILE=/var/lib/role-radar/email-state.json
```

For the two private accounts, use one environment file per worker so each
person receives only their own filtered roles:

| Worker | `ROLE_RADAR_USER_EMAIL` | `EMAIL_TO` | `EMAIL_STATE_FILE` |
| --- | --- | --- | --- |
| Harsh | `harshsuhith@gmail.com` | `harshsuhith@gmail.com` | `/var/lib/role-radar/harsh-email-state.json` |
| Arshiya | `arshiya.chhabra3@gmail.com` | `arshiya.chhabra3@gmail.com` | `/var/lib/role-radar/arshiya-email-state.json` |

Copy `.env.example` to `.env`, then create `.env.harsh` and `.env.arshiya`
with the account-specific values. The profile files are ignored by Git and
inherit the shared Supabase settings from `.env`. Set `EMAIL_FROM` in both to
the same sender address verified in Brevo. Start them as separate Compose projects:

```bash
docker compose --env-file .env --env-file .env.harsh -p role-radar-harsh up -d --build
docker compose --env-file .env --env-file .env.arshiya -p role-radar-arshiya up -d --build
```

Test without sending or changing delivery state:

```bash
docker compose -p role-radar run --rm role-radar-worker python send_daily_digest.py --dry-run
```

Send a real one-time test digest containing all currently filtered jobs:

```bash
docker compose -p role-radar run --rm role-radar-worker python send_daily_digest.py --all
```

Run it daily from the server's crontab (this example sends at 8:00 AM server time):

```cron
0 8 * * * cd /opt/role-radar && docker compose --env-file .env --env-file .env.harsh -p role-radar-harsh run --rm role-radar-worker python send_daily_digest.py >> /var/log/role-radar-harsh-digest.log 2>&1
0 8 * * * cd /opt/role-radar && docker compose --env-file .env --env-file .env.arshiya -p role-radar-arshiya run --rm role-radar-worker python send_daily_digest.py >> /var/log/role-radar-arshiya-digest.log 2>&1
```

By default, each job is included only once. The Compose volume keeps delivery state on the server at `.role-radar-state/`. Remove that directory only if you intentionally want to rebuild the sent-job history.
