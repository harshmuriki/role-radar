"""Rate matched jobs against an account's profile with a cheap OpenAI model.

Keyword filters decide what is scraped and stored; this adds a yes/no "fit" and a
one-line reason so the dashboard can show only roles that really match (for
example research internships rather than every internship). Each job is rated
once: ratings are reused while the job id and title stay the same.

Configured per worker through environment variables:
  OPENAI_API_KEY          enables the check; without it every job stays unrated
  OPENAI_FIT_MODEL        model name (default below)
  ROLE_RADAR_FIT_PROFILE  plain-language description of what counts as a fit
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any, Callable

DEFAULT_MODEL = "gpt-4o-mini"
DEFAULT_PROFILE = (
    "A robotics PhD student looking for summer 2027 research internships. A fit is an internship, co-op or "
    "student researcher role doing research or research engineering in robot learning, vision-language(-action) "
    "models, memory and retrieval for robot policies, task and motion planning, manipulation, perception, "
    "world models, reinforcement or imitation learning, or applied machine learning research. Not a fit: "
    "full-time roles, and internships in operations, business, product or industrial design, manufacturing, "
    "IT, security, sales, or general software engineering with no research or ML component."
)
DESCRIPTION_CHARS = 2500
CHAT_URL = "https://api.openai.com/v1/chat/completions"

SCHEMA = {
    "name": "job_fit",
    "strict": True,
    "schema": {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "fit": {"type": "string", "enum": ["yes", "no"]},
            "reason": {"type": "string", "description": "One short sentence, under 20 words."},
        },
        "required": ["fit", "reason"],
    },
}

Rating = dict[str, Any]  # {"fit": "yes"|"no", "reason": str}
Asker = Callable[[dict[str, Any]], Rating]


def job_prompt(job: dict[str, Any]) -> str:
    description = (job.get("description") or "").strip()[:DESCRIPTION_CHARS]
    return "\n".join([
        f"Title: {job.get('title')}",
        f"Company: {job.get('company')}",
        f"Team: {job.get('department') or 'not listed'}",
        f"Location: {job.get('location') or 'not listed'}",
        f"Employment type: {job.get('employmentType') or 'not listed'}",
        "Description:",
        description or "(no description in the listing)",
    ])


def openai_asker(api_key: str, model: str, profile: str, timeout: float = 30.0) -> Asker:
    def ask(job: dict[str, Any]) -> Rating:
        body = {
            "model": model,
            "temperature": 0,
            "messages": [
                {"role": "system", "content": f"You screen job postings for one person. Their profile:\n{profile}\n\nAnswer whether this posting is a fit."},
                {"role": "user", "content": job_prompt(job)},
            ],
            "response_format": {"type": "json_schema", "json_schema": SCHEMA},
        }
        request = urllib.request.Request(
            CHAT_URL,
            data=json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.load(response)
        rating = json.loads(payload["choices"][0]["message"]["content"])
        if rating.get("fit") not in ("yes", "no"):
            raise ValueError(f"Unexpected rating: {rating}")
        return {"fit": rating["fit"], "reason": str(rating.get("reason", ""))[:300]}

    return ask


def rate_jobs(
    jobs: list[dict[str, Any]],
    previous: dict[str, dict[str, Any]],
    ask: Asker | None,
    workers: int = 6,
) -> tuple[int, int, int]:
    """Fill job["fit"], job["fitReason"], job["fitCheckedAt"] in place.

    `previous` maps job id -> stored row ({"title", "fit", "fit_reason", "fit_checked_at"}).
    Returns (reused, newly_rated, failed).
    """
    to_ask: list[dict[str, Any]] = []
    reused = 0
    for job in jobs:
        old = previous.get(job["id"])
        if old and old.get("fit") in ("yes", "no") and old.get("title") == job["title"]:
            job.update(fit=old["fit"], fitReason=old.get("fit_reason"), fitCheckedAt=old.get("fit_checked_at"))
            reused += 1
        else:
            job.update(fit=None, fitReason=None, fitCheckedAt=None)
            to_ask.append(job)
    if not ask or not to_ask:
        return reused, 0, 0

    def one(job: dict[str, Any]) -> bool:
        try:
            rating = ask(job)
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, json.JSONDecodeError) as exc:
            print(f"  Fit check failed for {job['title']!r}: {exc}", flush=True)
            return False
        job.update(fit=rating["fit"], fitReason=rating["reason"], fitCheckedAt=datetime.now(UTC).isoformat())
        return True

    with ThreadPoolExecutor(workers) as pool:
        results = list(pool.map(one, to_ask))
    rated = sum(results)
    return reused, rated, len(results) - rated


def asker_from_env() -> Asker | None:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        return None
    return openai_asker(api_key, os.getenv("OPENAI_FIT_MODEL", DEFAULT_MODEL), os.getenv("ROLE_RADAR_FIT_PROFILE", DEFAULT_PROFILE))
