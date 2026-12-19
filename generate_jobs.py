"""Generate static job data from company career URLs with ats-scrapers.

Run this locally on a schedule. It reads data/companies.json and data/filters.json,
then writes local snapshots to output/jobs.json and output/pipeline.json (never served).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from ats_scrapers import get_scraper_for_url
from ats_scrapers.models import Job
from ats_scrapers.scrapers import get_scraper
from ats_scrapers.scrapers import workday as upstream_workday
from ats_scrapers.scrapers.workday import WorkdayScraper
from supabase import Client, create_client

import relevance

ROOT = Path(__file__).parent
DEFAULT_COMPANIES = ROOT / "data" / "companies.json"
DEFAULT_FILTERS = ROOT / "data" / "filters.json"
DEFAULT_OUTPUT = ROOT / "output" / "jobs.json"
DEFAULT_PIPELINE = ROOT / "output" / "pipeline.json"
DEFAULT_SUPABASE_URL = "https://supabase.harshmuriki.com"
UPSERT_BATCH_SIZE = 20
LOCALE_PATH = re.compile(r"^(https://[^/]+\.myworkdayjobs\.com)/(?:[a-z]{2}(?:-[A-Z]{2})?)/([^/?#]+)", re.I)
WORKDAY_URL = re.compile(r"^https://[^.]+\.wd\d+\.myworkdayjobs\.com/", re.I)
WORKDAY_CONCURRENCY = 1
WORKDAY_REQUEST_SPACING_SECONDS = 1.0
POSTED_DAYS = re.compile(r"posted\s+(\d+)\+?\s+days?\s+ago", re.I)


class RoleRadarWorkdayScraper(WorkdayScraper):
    """Keep the Workday relative posting date exposed by ats-scrapers' listing API.

    The upstream adapter deliberately leaves `posted_at` empty because Workday
    supplies a relative string. Storing that string in `raw` lets this app apply
    an accurate last-N-days filter while still using the upstream adapter to
    fetch and normalize every job.
    """

    # Workday tenants sit behind Cloudflare, which challenges (HTTP 429) clients that
    # burst requests. Upstream pages through every posting with 10 requests in flight;
    # this subclass keeps at most WORKDAY_CONCURRENCY in flight, spaced apart, and can
    # narrow the listing with Workday's own search box (role_filters.search_text) or
    # its filter facets (role_filters.workday_facets, e.g. {"workerSubType": ["<id>"]}).
    # role_filters.workday_max_results stops paging at that many results: some tenants
    # (NVIDIA) challenge every request past offset 200, whatever the pacing.
    search_text: str = ""
    base_facets: dict[str, list[str]] = {}
    max_results: int | None = None

    def _gentle_semaphore(self) -> asyncio.Semaphore:
        if getattr(self, "_gentle_sem", None) is None:
            self._gentle_sem = asyncio.Semaphore(WORKDAY_CONCURRENCY)
        return self._gentle_sem

    async def _request(self, client, api, sem, *, applied_facets, offset):  # type: ignore[override]
        if self.max_results is not None and offset >= self.max_results:
            return {"total": 0, "jobPostings": []}
        body = {"appliedFacets": {**self.base_facets, **applied_facets}, "limit": upstream_workday.PAGE_LIMIT, "offset": offset, "searchText": self.search_text}
        last_error: object = None
        for attempt in range(upstream_workday.MAX_RETRIES):
            self._check_deadline()
            async with self._gentle_semaphore():
                try:
                    response = await client.post(api, json=body, headers={"Content-Type": "application/json"})
                except httpx.HTTPError as exc:
                    response, last_error = None, exc
                await asyncio.sleep(WORKDAY_REQUEST_SPACING_SECONDS)
            if response is None:
                await asyncio.sleep(2 ** attempt)
                continue
            if response.status_code == 404:
                raise upstream_workday.CompanyNotFoundError(f"Workday site not found: {self.company_slug}")
            if response.status_code == 200:
                return response.json()
            if response.status_code in {403, 429, 502, 503, 504}:
                last_error = f"HTTP {response.status_code}" + (" (Cloudflare challenge)" if response.headers.get("cf-mitigated") else "")
                await asyncio.sleep(min(upstream_workday.MAX_RETRY_DELAY, 3 * 2 ** attempt))
                continue
            raise upstream_workday.ScraperError(f"Workday returned {response.status_code} for {self.company_slug} (offset={offset})")
        raise upstream_workday.ScraperError(f"Workday gave up after {upstream_workday.MAX_RETRIES} tries at offset={offset}: {last_error}")

    def get_description(self, job: Job) -> str | None:
        time.sleep(WORKDAY_REQUEST_SPACING_SECONDS)  # one detail request per job: keep them spaced too
        return super().get_description(job)

    def _parse_job(self, item: dict[str, Any], base_url: str, company: str) -> Job:
        job = super()._parse_job(item, base_url, company)
        raw = dict(job.raw or {})
        raw["role_radar_posted_on"] = item.get("postedOn") or ""
        return job.model_copy(update={"raw": raw})


def load_local_env() -> None:
    """Load this project's ignored local .env file without another dependency."""
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        key, separator, value = line.partition("=")
        if separator and key and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def normalize_url(url: str) -> str:
    match = LOCALE_PATH.match(url.rstrip("/"))
    return f"{match.group(1)}/{match.group(2)}" if match else url.rstrip("/")


def as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [part.strip() for part in str(value).split(",") if part.strip()]


def contains_any(value: object, keywords: list[str]) -> bool:
    text = str(value or "").lower()
    return not keywords or any(keyword.lower() in text for keyword in keywords)


def contains_all(value: object, keywords: list[str]) -> bool:
    text = str(value or "").lower()
    return not keywords or all(keyword.lower() in text for keyword in keywords)


def relative_days(value: object) -> int | None:
    text = str(value or "")
    if re.search(r"posted\s+today", text, re.I):
        return 0
    if re.search(r"posted\s+yesterday", text, re.I):
        return 1
    match = POSTED_DAYS.search(text)
    if not match:
        return None
    return int(match.group(1)) + (1 if "+" in text else 0)


def age_in_days(job: Job) -> int | None:
    if job.posted_at:
        posted = job.posted_at if job.posted_at.tzinfo else job.posted_at.replace(tzinfo=UTC)
        return max(0, (datetime.now(UTC) - posted).days)
    return relative_days((job.raw or {}).get("role_radar_posted_on"))


def job_matches(job: Job, filters: dict[str, Any]) -> bool:
    title = job.title or ""
    description = job.description or ""
    department = job.department or ""
    if not contains_any(title, as_list(filters.get("title"))):
        return False
    if not contains_all(title, as_list(filters.get("title_all"))):
        return False
    if not contains_any(job.location, as_list(filters.get("location"))):
        return False
    if not contains_any(job.company, as_list(filters.get("company"))):
        return False
    role = as_list(filters.get("role") or filters.get("department"))
    if role and not contains_any(f"{department} {title}", role):
        return False
    if not contains_any(job.employment_type, as_list(filters.get("employment_type"))):
        return False
    if not contains_any(job.requisition_id, as_list(filters.get("requisition_id"))):
        return False
    if not contains_any(description, as_list(filters.get("description"))):
        return False
    if not contains_all(description, as_list(filters.get("description_all"))):
        return False
    # Exclusions apply to the title and team only: job descriptions are full of
    # boilerplate ("international", "legal", "hardware") that would drop real matches.
    excluded = as_list(filters.get("exclude_any"))
    if excluded and contains_any(f"{title} {department}", excluded):
        return False
    if filters.get("remote") is True and job.is_remote is not True:
        return False
    if filters.get("remote") is False and job.is_remote is True:
        return False
    if filters.get("posted_within_days") is not None:
        days = age_in_days(job)
        # Some boards (Google, Gem, Rippling) never publish a posting date;
        # allow_undated lets those sources through instead of dropping everything.
        if days is None and filters.get("allow_undated") is True:
            return True
        if days is None or days > int(filters["posted_within_days"]):
            return False
    return True


def load_companies(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data if isinstance(data, list) else data.get("links", data.get("companies", []))
    companies: list[dict[str, Any]] = []
    for row in rows:
        if isinstance(row, str):
            companies.append({"name": "", "url": row, "posted_within_days": None})
        elif isinstance(row, dict) and row.get("url"):
            companies.append({
                "name": str(row.get("name") or ""),
                "url": str(row["url"]),
                "posted_within_days": row.get("posted_within_days"),
                "ats_type": row.get("ats_type"),
                "ats_slug": row.get("ats_slug"),
            })
    if not companies:
        raise ValueError(f"No company links found in {path}")
    return companies


def load_supabase_companies() -> list[dict[str, Any]]:
    """Read the editable company list from Supabase using the local secret key."""
    secret_key = os.getenv("SUPABASE_SECRET_KEY")
    if not secret_key:
        return []
    client: Client = create_client(os.getenv("SUPABASE_URL", DEFAULT_SUPABASE_URL), secret_key)
    user_id = worker_user_id(client)
    response = (
        client.table("role_radar_companies")
        .select("name, careers_url, ats_type, ats_slug, posted_within_days, role_filters")
        .eq("active", True)
        .eq("user_id", user_id)
        .order("created_at")
        .execute()
    )
    return [
        {
            "name": row["name"],
            "url": row["careers_url"],
            "ats_type": row.get("ats_type"),
            "ats_slug": row.get("ats_slug"),
            "posted_within_days": row.get("posted_within_days"),
            "role_filters": row.get("role_filters") or {},
        }
        for row in response.data
    ]


def worker_user_id(client: Client) -> str:
    explicit_user_id = os.getenv("ROLE_RADAR_USER_ID")
    if explicit_user_id:
        return explicit_user_id
    email = os.getenv("ROLE_RADAR_USER_EMAIL")
    if not email:
        raise RuntimeError("ROLE_RADAR_USER_EMAIL is required for a local worker.")
    user = find_auth_user(client, email)
    if not user:
        raise RuntimeError(f"No Supabase user found for {email}. Sign in to the dashboard once with that email first.")
    return str(user.id)


def find_auth_user(client: Client, email: str) -> Any | None:
    """Look up a Supabase Auth user by email, paging through every account."""
    page = 1
    while True:
        response = client.auth.admin.list_users(page=page, per_page=200)
        users = response.users if hasattr(response, "users") else response
        match = next((item for item in users if item.email and item.email.lower() == email.lower()), None)
        if match or len(users) < 200:
            return match
        page += 1


def scraper_for(
    url: str,
    company_name: str,
    needs_description: bool,
    ats_type: str | None = None,
    ats_slug: str | None = None,
    search_text: str | None = None,
    workday_facets: dict[str, list[str]] | None = None,
    workday_max_results: int | None = None,
):
    normalized = normalize_url(url)
    options = {"include_descriptions": needs_description}
    if ats_type and ats_slug:
        return get_scraper(ats_type.strip().lower(), ats_slug, **options)
    if WORKDAY_URL.match(normalized):
        scraper = RoleRadarWorkdayScraper.from_url(normalized, **options)
        scraper.search_text = (search_text or "").strip()
        scraper.base_facets = dict(workday_facets or {})
        scraper.max_results = int(workday_max_results) if workday_max_results else None
        return scraper
    return get_scraper_for_url(normalized, **options)


def serialise_job(job: Job, company_name: str) -> dict[str, Any]:
    raw = job.raw or {}
    return {
        "id": str(job.global_id or job.url),
        "title": str(job.title or "Untitled"),
        "company": company_name or str(job.company or ""),
        "ats": str(job.ats_type),
        "location": str(job.location) if job.location else None,
        "remote": job.is_remote,
        "employmentType": job.employment_type or job.commitment,
        "department": job.department or job.team,
        "postedAt": job.posted_at.isoformat() if job.posted_at else None,
        "postedText": raw.get("role_radar_posted_on") or None,
        "postedDaysAgo": age_in_days(job),
        "url": str(job.apply_url or job.url),
        "requisitionId": str(job.requisition_id) if job.requisition_id else None,
        "description": job.description,
    }


def with_retries(call: Any, attempts: int = 3, delay: float = 2.0) -> Any:
    """Retry a Supabase call on dropped connections (seen as TLS read errors through the tunnel)."""
    for attempt in range(1, attempts + 1):
        try:
            return call()
        except httpx.TransportError as exc:
            if attempt == attempts:
                raise
            print(f"  Supabase connection error ({exc}); retrying {attempt}/{attempts - 1}", flush=True)
            time.sleep(delay * attempt)


def previous_relevance() -> dict[str, dict[str, Any]]:
    """Stored grades for this account's jobs, so unchanged postings aren't re-judged."""
    if not os.getenv("SUPABASE_SECRET_KEY"):
        return {}
    client = supabase_admin_client()
    user_id = worker_user_id(client)
    rows = with_retries(lambda: client.table("role_radar_jobs").select(
        "id, relevance_key, judge_score, judge_reason, judge_model, judged_at").eq("user_id", user_id).execute()).data
    return {row["id"]: row for row in rows}


def rank_by_relevance(jobs: list[dict[str, Any]]) -> None:
    """Embedding pre-filter + LLM judge; sorts ``jobs`` best first. Never fails the scan."""
    config = relevance.load_config()
    embed, judge = relevance.clients_from_env(config)
    try:
        previous = previous_relevance()
    except Exception as exc:  # a missing column or network blip shouldn't block the scan
        print(f"Could not load earlier grades ({exc}); grading from scratch.", flush=True)
        previous = {}
    stats = relevance.rank_jobs(jobs, previous, config, embed, judge)
    if embed or judge:
        print(
            f"Relevance: {stats['filtered']} removed by embeddings, {stats['judged']} judged by {config['judge_model']}, "
            f"{stats['reused']} reused, {stats['failed']} failed.",
            flush=True,
        )
    else:
        print(f"Relevance ranking off (no OPENAI_API_KEY); reused {stats['reused']} earlier grades.", flush=True)


def publish_to_supabase(
    jobs: list[dict[str, Any]], *, source_count: int, fetched_count: int
) -> None:
    """Publish one complete scan; only the latest run is visible to the dashboard."""
    secret_key = os.getenv("SUPABASE_SECRET_KEY")
    if not secret_key:
        raise RuntimeError(
            "SUPABASE_SECRET_KEY is required to publish jobs. "
            "Add it to your local environment; never commit it or expose it to the browser."
        )
    client: Client = create_client(os.getenv("SUPABASE_URL", DEFAULT_SUPABASE_URL), secret_key)
    user_id = worker_user_id(client)
    run = (
        client.table("role_radar_runs")
        .insert(
            {
                "source_count": source_count,
                "fetched_count": fetched_count,
                "matched_count": len(jobs),
                "user_id": user_id,
            }
        )
        .execute()
    )
    run_id = run.data[0]["id"]
    rows = [
        {
            "id": job["id"],
            "last_seen_run_id": run_id,
            "user_id": user_id,
            "title": job["title"],
            "company": job["company"],
            "ats": job["ats"],
            "location": job["location"],
            "remote": job["remote"],
            "employment_type": job["employmentType"],
            "department": job["department"],
            "posted_at": job["postedAt"],
            "posted_text": job["postedText"],
            "posted_days_ago": job["postedDaysAgo"],
            "url": job["url"],
            "requisition_id": job["requisitionId"],
            "description": job["description"],
            "fit": job.get("fit"),
            "fit_reason": job.get("fitReason"),
            "fit_checked_at": job.get("fitCheckedAt"),
            "relevance_stage": job.get("relevanceStage"),
            "relevance_key": job.get("relevanceKey"),
            "embedding_score": job.get("embeddingScore"),
            "judge_score": job.get("judgeScore"),
            "judge_reason": job.get("judgeReason"),
            "judge_model": job.get("judgeModel"),
            "judged_at": job.get("judgedAt"),
            "rank_score": job.get("rankScore"),
            "updated_at": datetime.now(UTC).isoformat(),
        }
        for job in jobs
    ]
    # Upload in batches: one request with every job and its full description can
    # exceed the reverse proxy's body limit (HTTP 413) in front of Supabase.
    for start in range(0, len(rows), UPSERT_BATCH_SIZE):
        batch = rows[start:start + UPSERT_BATCH_SIZE]
        with_retries(lambda: client.table("role_radar_jobs").upsert(batch, on_conflict="user_id,id").execute())
    (
        client.table("role_radar_jobs")
        .delete()
        .eq("user_id", user_id)
        .neq("last_seen_run_id", run_id)
        .execute()
    )
    # Only now is the run whole; the dashboard ignores runs without completed_at.
    client.table("role_radar_runs").update({"completed_at": datetime.now(UTC).isoformat()}).eq("id", run_id).execute()
    print(f"Published scan {run_id} to Supabase.")


def supabase_admin_client() -> Client:
    secret_key = os.getenv("SUPABASE_SECRET_KEY")
    if not secret_key:
        raise RuntimeError("SUPABASE_SECRET_KEY is required for a local worker.")
    return create_client(os.getenv("SUPABASE_URL", DEFAULT_SUPABASE_URL), secret_key)


def process_queued_tests(client: Client, user_id: str) -> int:
    """Run source tests queued by this worker's account only. Returns how many ran."""
    tests = (
        client.table("role_radar_company_tests")
        .select("id, user_id, company_id, role_radar_companies(user_id, name, careers_url, ats_type, ats_slug, role_filters)")
        .eq("status", "queued")
        .eq("user_id", user_id)
        .execute()
        .data
    )
    for test in tests:
        source = test["role_radar_companies"]
        if not source or source.get("user_id") != user_id:
            # Only test companies the requester owns; never leak another account's board.
            client.table("role_radar_company_tests").update({"status": "failed", "error": "Company not found.", "tested_at": datetime.now(UTC).isoformat()}).eq("id", test["id"]).eq("user_id", user_id).execute()
            continue
        try:
            rf = source.get("role_filters") or {}
            jobs = scraper_for(
                source["careers_url"], source["name"], False, source.get("ats_type"), source.get("ats_slug"),
                search_text=rf.get("search_text"), workday_facets=rf.get("workday_facets"), workday_max_results=rf.get("workday_max_results"),
            ).fetch()
            sample = [{"title": job.title, "location": job.location} for job in jobs[:5]]
            client.table("role_radar_company_tests").update({"status": "passed", "fetched_count": len(jobs), "sample_jobs": sample, "tested_at": datetime.now(UTC).isoformat()}).eq("id", test["id"]).eq("user_id", user_id).execute()
            print(f"Test passed for {source['name']}: {len(jobs)} jobs", flush=True)
        except Exception as exc:
            client.table("role_radar_company_tests").update({"status": "failed", "error": str(exc), "tested_at": datetime.now(UTC).isoformat()}).eq("id", test["id"]).eq("user_id", user_id).execute()
            print(f"Test failed for {source['name']}: {exc}", flush=True)
    return len(tests)


def claim_scan_request(client: Client, user_id: str, request_id: str) -> bool:
    """Atomically move one queued request to running; False if another worker already took it."""
    claimed = (
        client.table("role_radar_scan_requests")
        .update({"status": "running", "started_at": datetime.now(UTC).isoformat(), "error": None})
        .eq("id", request_id)
        .eq("user_id", user_id)
        .eq("status", "queued")
        .execute()
        .data
    )
    return bool(claimed)


def fail_interrupted_scans(client: Client, user_id: str) -> None:
    """Scans left 'running' by a previous worker process can never finish; report them as failed."""
    client.table("role_radar_scan_requests").update(
        {"status": "failed", "error": "The worker restarted before this scan finished. Run it again.", "completed_at": datetime.now(UTC).isoformat()}
    ).eq("user_id", user_id).eq("status", "running").execute()


def process_queued_scans(client: Client, user_id: str, run_scan: Any) -> int:
    """Run scans queued by this worker's account only. Returns how many ran."""
    requests = (
        client.table("role_radar_scan_requests")
        .select("id, user_id")
        .eq("status", "queued")
        .eq("user_id", user_id)
        .order("requested_at")
        .execute()
        .data
    )
    ran = 0
    for request in requests:
        request_id = request["id"]
        if not claim_scan_request(client, user_id, request_id):
            continue
        ran += 1
        try:
            run_scan(user_id)
            client.table("role_radar_scan_requests").update({"status": "completed", "completed_at": datetime.now(UTC).isoformat()}).eq("id", request_id).execute()
            print(f"Completed dashboard-requested scan {request_id}", flush=True)
        except Exception as exc:
            client.table("role_radar_scan_requests").update({"status": "failed", "error": str(exc), "completed_at": datetime.now(UTC).isoformat()}).eq("id", request_id).execute()
            print(f"Dashboard-requested scan {request_id} failed: {exc}", flush=True)
    return ran


def main() -> None:
    load_local_env()
    parser = argparse.ArgumentParser(description="Generate and publish Role Radar jobs with ats-scrapers.")
    parser.add_argument("--companies", type=Path, default=DEFAULT_COMPANIES)
    parser.add_argument("--filters", type=Path, default=DEFAULT_FILTERS)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--pipeline-output", type=Path, default=DEFAULT_PIPELINE)
    parser.add_argument("--skip-upload", action="store_true", help="Create local JSON snapshots without publishing to Supabase.")
    parser.add_argument("--test-company", help="Fetch one careers URL and print a sample without writing or publishing anything.")
    parser.add_argument("--test-name", default="Test company", help="Display name used with --test-company.")
    parser.add_argument("--test-ats", help="Optional ats-scrapers platform override for --test-company.")
    parser.add_argument("--test-slug", help="Optional company slug for --test-ats.")
    parser.add_argument("--test-limit", type=int, default=8, help="Maximum sample roles to show during a company test.")
    args = parser.parse_args()

    if args.test_company:
        if bool(args.test_ats) != bool(args.test_slug):
            parser.error("--test-ats and --test-slug must be provided together.")
        print(f"Testing {args.test_name}: {args.test_company}")
        try:
            jobs = scraper_for(args.test_company, args.test_name, False, args.test_ats, args.test_slug).fetch()
        except Exception as exc:
            print(f"TEST FAILED: {exc}")
            raise SystemExit(1) from exc
        print(f"TEST PASSED: detected {jobs[0].ats_type if jobs else 'ATS'} and fetched {len(jobs)} jobs.")
        for job in jobs[:max(0, args.test_limit)]:
            print(f"- {job.title or 'Untitled'} | {job.location or 'Location not listed'}")
        return

    companies_config = json.loads(args.companies.read_text(encoding="utf-8"))
    companies = load_supabase_companies() if os.getenv("SUPABASE_SECRET_KEY") else load_companies(args.companies)
    filters_path = Path(os.getenv("ROLE_RADAR_FILTERS_FILE", str(args.filters)))
    filters = json.loads(filters_path.read_text(encoding="utf-8"))
    if filters.get("posted_within_days") is None and isinstance(companies_config, dict):
        filters["posted_within_days"] = companies_config.get("posted_within_days", 7)
    needs_description = bool(as_list(filters.get("description")) or as_list(filters.get("description_all")))
    all_jobs: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []
    fetched = 0

    for index, company in enumerate(companies, start=1):
        name, url = company["name"].strip(), company["url"].strip()
        print(f"[{index}/{len(companies)}] {name or url}")
        try:
            scraper = scraper_for(
                url,
                name,
                needs_description,
                company.get("ats_type"),
                company.get("ats_slug"),
                (company.get("role_filters") or {}).get("search_text"),
                (company.get("role_filters") or {}).get("workday_facets"),
                (company.get("role_filters") or {}).get("workday_max_results"),
            )
            jobs = scraper.fetch()
            fetched += len(jobs)
            company_filters = dict(filters)
            if company.get("posted_within_days") is not None:
                company_filters["posted_within_days"] = company["posted_within_days"]
            for key, value in (company.get("role_filters") or {}).items():
                if value not in (None, [], ""):
                    company_filters[key] = value
            matched = [job for job in jobs if job_matches(job, company_filters)]
            if matched and not needs_description:
                # Descriptions are fetched only for keyword matches: boards like Workday need one
                # request per posting, and the relevance ranking needs the description text.
                try:
                    scraper.enrich_descriptions(matched)
                except Exception as exc:
                    print(f"  Could not fetch descriptions: {exc}")
            matches = [serialise_job(job, name) for job in matched]
            all_jobs.extend(matches)
            print(f"  {len(matches)} relevant / {len(jobs)} fetched")
        except Exception as exc:
            failures.append({"company": name or url, "error": str(exc)})
            print(f"  ERROR: {exc}")

    all_jobs.sort(key=lambda job: (job["postedDaysAgo"] is None, job["postedDaysAgo"] or 9999, job["title"] or ""))
    rank_by_relevance(all_jobs)
    generated_at = datetime.now(UTC).isoformat()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"generatedAt": generated_at, "filters": filters, "fetched": fetched, "jobs": all_jobs, "failures": failures}, indent=2, default=str), encoding="utf-8")
    args.pipeline_output.parent.mkdir(parents=True, exist_ok=True)
    args.pipeline_output.write_text(json.dumps({"generatedAt": generated_at, "companies": companies}, indent=2), encoding="utf-8")
    print(f"Wrote {len(all_jobs)} matching jobs to {args.output}")
    if not args.skip_upload:
        publish_to_supabase(all_jobs, source_count=len(companies), fetched_count=fetched)


if __name__ == "__main__":
    main()
