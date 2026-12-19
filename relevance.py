"""Rank keyword-matched jobs by how well they fit one account's profile.

Pipeline (runs after the keyword filters in generate_jobs.py, so only a few
hundred candidates reach it):

1. Embedding pre-filter. Each posting (title, team and a boilerplate-stripped
   description) is embedded and compared with "want" and "don't want" anchor
   texts. ``embedding_score = max(sim to wanted) - max(sim to unwanted)``. Jobs
   below ``embedding_min_score`` are marked ``embedding_filtered``: they are kept
   and shown at the bottom of the dashboard, but not sent to the LLM.
2. LLM judge. Every remaining job is graded 0-4 against a written rubric with a
   one-line reason. Grades are cached per job by a hash of the posting text,
   profile and model, so each job is judged once unless it changes.
3. Ranking. ``rank_score`` orders the dashboard: judged jobs by grade (embedding
   score breaks ties), then jobs the judge could not grade, then the jobs the
   embedding step removed.

Configuration lives in data/relevance.json (or ROLE_RADAR_RELEVANCE_FILE).
OPENAI_API_KEY enables the pipeline; OPENAI_JUDGE_MODEL / OPENAI_EMBEDDING_MODEL
/ ROLE_RADAR_FIT_PROFILE override the file. Without a key every job stays
unscored and the scan still publishes.
"""

from __future__ import annotations

import hashlib
import html
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).parent
DEFAULT_CONFIG_PATH = ROOT / "data" / "relevance.json"
OPENAI_URL = "https://api.openai.com/v1"
DESCRIPTION_CHARS = 3000
EMBED_BATCH = 64
GOOD_FIT_SCORE = 3  # judge grade at or above which a job counts as fit = "yes"

# Paragraphs that describe the company or legal boilerplate rather than the role.
BOILERPLATE = re.compile(
    r"equal (employment )?opportunity|eeo\b|affirmative action|regardless of (race|age|sex)|"
    r"reasonable accommodation|e-verify|pay (range|transparency)|salary range|base salary|compensation (range|package)|"
    r"benefits include|we offer|our benefits|401\(?k\)?|health insurance|paid time off|parental leave|"
    r"privacy (notice|policy)|applicant privacy|background check|export control|itar\b|"
    r"about (us|the company)|who we are|our mission|recruiting agencies|unsolicited resumes",
    re.I,
)

JUDGE_SCHEMA = {
    "name": "job_relevance",
    "strict": True,
    "schema": {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "reason": {"type": "string", "description": "One sentence, under 25 words, about the day-to-day work."},
            "score": {"type": "integer", "enum": [0, 1, 2, 3, 4]},
        },
        "required": ["reason", "score"],
    },
}

RUBRIC = """Grade how well this posting fits the person, judging the actual day-to-day work, not the company's domain
(an embedded-software internship at a robotics company is still embedded software).
4 = exactly what they want: a research or research-engineering internship in their core areas.
3 = strong fit: an internship with substantial ML / robot-learning / perception work, or research in a closely related area.
2 = maybe: some ML or robotics-algorithm work, but mostly engineering, or the description is too vague to tell.
1 = weak: an internship in unrelated engineering (embedded, firmware, test automation, middleware, developer tooling,
    infrastructure, web, mechanical, process, defense software) with little or no ML.
0 = not a fit: not an internship or student role, or business, operations, sales or design work."""

Embedder = Callable[[list[str]], list[list[float]]]
Judge = Callable[[str], dict[str, Any]]


def load_config(path: str | os.PathLike[str] | None = None) -> dict[str, Any]:
    config_path = Path(path or os.getenv("ROLE_RADAR_RELEVANCE_FILE") or DEFAULT_CONFIG_PATH)
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config["profile"] = os.getenv("ROLE_RADAR_FIT_PROFILE") or config["profile"]
    config["judge_model"] = os.getenv("OPENAI_JUDGE_MODEL") or os.getenv("OPENAI_FIT_MODEL") or config["judge_model"]
    config["embedding_model"] = os.getenv("OPENAI_EMBEDDING_MODEL") or config["embedding_model"]
    return config


def clean_description(raw: str | None) -> str:
    """Plain text of a posting description without HTML or boilerplate paragraphs."""
    if not raw:
        return ""
    text = html.unescape(raw) if re.search(r"&lt;/?[a-z]", raw, re.I) else raw
    text = re.sub(r"<(script|style)[^>]*>[\s\S]*?</\1>", " ", text, flags=re.I)
    text = re.sub(r"</(p|div|h[1-6]|li|ul|ol|tr|section)>|<br\s*/?>|<li[^>]*>", "\n", text, flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    paragraphs = [re.sub(r"\s+", " ", line).strip() for line in text.split("\n")]
    kept = [line for line in paragraphs if line and not BOILERPLATE.search(line)]
    return "\n".join(kept)


def posting_text(job: dict[str, Any]) -> str:
    description = clean_description(job.get("description"))[:DESCRIPTION_CHARS]
    return "\n".join([
        f"Title: {job.get('title')}",
        f"Company: {job.get('company')}",
        f"Team: {job.get('department') or 'not listed'}",
        f"Location: {job.get('location') or 'not listed'}",
        "Description:",
        description or "(no description in the listing)",
    ])


def relevance_key(text: str, config: dict[str, Any]) -> str:
    """Changes whenever the posting, profile, rubric or judge model changes, forcing a re-grade."""
    material = "\x1f".join([config["judge_model"], config["profile"], RUBRIC, str(config.get("version", 1)), text])
    return hashlib.sha256(material.encode()).hexdigest()


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norm if norm else 0.0


def embedding_scores(texts: list[str], config: dict[str, Any], embed: Embedder) -> list[float]:
    positives, negatives = config["positive_anchors"], config["negative_anchors"]
    anchor_vectors = embed(positives + negatives)
    pos_vectors, neg_vectors = anchor_vectors[: len(positives)], anchor_vectors[len(positives):]
    scores: list[float] = []
    for start in range(0, len(texts), EMBED_BATCH):
        for vector in embed(texts[start:start + EMBED_BATCH]):
            best_pos = max(cosine(vector, anchor) for anchor in pos_vectors)
            best_neg = max((cosine(vector, anchor) for anchor in neg_vectors), default=0.0)
            scores.append(round(best_pos - best_neg, 4))
    return scores


def rank_score(job: dict[str, Any]) -> float:
    """Single sortable number: judged jobs 10..14, unjudged 5, embedding-filtered below 0."""
    embedding = job.get("embeddingScore") or 0.0
    if job.get("relevanceStage") == "embedding_filtered":
        return round(-1 + embedding, 4)
    if job.get("judgeScore") is None:
        return round(5 + embedding, 4)
    return round(10 + job["judgeScore"] + embedding, 4)


def rank_jobs(
    jobs: list[dict[str, Any]],
    previous: dict[str, dict[str, Any]],
    config: dict[str, Any],
    embed: Embedder | None,
    judge: Judge | None,
    workers: int = 6,
) -> dict[str, int]:
    """Fill relevance fields on each job in place and sort ``jobs`` best first.

    ``previous`` maps job id -> stored row with relevance_key / judge_* columns, so
    unchanged jobs reuse their earlier grade instead of calling the LLM again.
    """
    stats = {"filtered": 0, "judged": 0, "reused": 0, "failed": 0, "unscored": 0}
    texts = [posting_text(job) for job in jobs]
    for job, text in zip(jobs, texts):
        job.update(relevanceKey=relevance_key(text, config), relevanceStage="ranked", embeddingScore=None,
                   judgeScore=None, judgeReason=None, judgeModel=None, judgedAt=None)

    if embed and jobs:
        try:
            for job, score in zip(jobs, embedding_scores(texts, config, embed)):
                job["embeddingScore"] = score
                if score < float(config["embedding_min_score"]):
                    job["relevanceStage"] = "embedding_filtered"
                    stats["filtered"] += 1
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError) as exc:
            print(f"  Embedding step failed, sending every job to the judge: {exc}", flush=True)

    to_judge: list[tuple[dict[str, Any], str]] = []
    for job, text in zip(jobs, texts):
        if job["relevanceStage"] == "embedding_filtered":
            continue
        old = previous.get(job["id"]) or {}
        if old.get("relevance_key") == job["relevanceKey"] and old.get("judge_score") is not None:
            job.update(judgeScore=old["judge_score"], judgeReason=old.get("judge_reason"),
                       judgeModel=old.get("judge_model"), judgedAt=old.get("judged_at"))
            stats["reused"] += 1
        elif judge:
            to_judge.append((job, text))
        else:
            stats["unscored"] += 1

    def one(item: tuple[dict[str, Any], str]) -> bool:
        job, text = item
        try:
            verdict = judge(text)  # type: ignore[misc]
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, json.JSONDecodeError) as exc:
            print(f"  Judge failed for {job['title']!r}: {exc}", flush=True)
            return False
        job.update(judgeScore=verdict["score"], judgeReason=verdict["reason"], judgeModel=config["judge_model"],
                   judgedAt=datetime.now(UTC).isoformat())
        return True

    if to_judge:
        with ThreadPoolExecutor(workers) as pool:
            results = list(pool.map(one, to_judge))
        stats["judged"] = sum(results)
        stats["failed"] = len(results) - stats["judged"]

    for job in jobs:
        job["rankScore"] = rank_score(job)
        # Keep the older yes/no fit columns meaningful for the dashboard filter and the digest.
        if job["relevanceStage"] == "embedding_filtered":
            job.update(fit="no", fitReason="Removed by the embedding pre-filter.", fitCheckedAt=None)
        elif job["judgeScore"] is not None:
            job.update(fit="yes" if job["judgeScore"] >= GOOD_FIT_SCORE else "no", fitReason=job["judgeReason"],
                       fitCheckedAt=job["judgedAt"])
        else:
            job.update(fit=None, fitReason=None, fitCheckedAt=None)
    jobs.sort(key=lambda job: (-job["rankScore"], job["postedDaysAgo"] if job["postedDaysAgo"] is not None else 9999, job["title"]))
    return stats


def _post_json(path: str, api_key: str, body: dict[str, Any], timeout: float = 60.0, attempts: int = 4) -> dict[str, Any]:
    request = urllib.request.Request(
        f"{OPENAI_URL}{path}",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            retryable = exc.code == 429 or exc.code >= 500
            if not retryable or attempt == attempts:
                detail = exc.read().decode(errors="replace")[:300]
                raise ValueError(f"OpenAI {path} returned {exc.code}: {detail}") from exc
        except (urllib.error.URLError, TimeoutError):
            if attempt == attempts:
                raise
        time.sleep(2 ** attempt)
    raise AssertionError("unreachable")


def openai_embedder(api_key: str, model: str) -> Embedder:
    def embed(texts: list[str]) -> list[list[float]]:
        payload = _post_json("/embeddings", api_key, {"model": model, "input": texts})
        return [item["embedding"] for item in sorted(payload["data"], key=lambda item: item["index"])]
    return embed


def openai_judge(api_key: str, model: str, profile: str) -> Judge:
    system = f"You screen internship postings for one person.\n\nTheir profile:\n{profile}\n\n{RUBRIC}"

    def judge(text: str) -> dict[str, Any]:
        payload = _post_json("/chat/completions", api_key, {
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": text}],
            "response_format": {"type": "json_schema", "json_schema": JUDGE_SCHEMA},
        })
        verdict = json.loads(payload["choices"][0]["message"]["content"])
        if verdict.get("score") not in (0, 1, 2, 3, 4):
            raise ValueError(f"Unexpected verdict: {verdict}")
        return {"score": int(verdict["score"]), "reason": str(verdict.get("reason", ""))[:300]}
    return judge


def clients_from_env(config: dict[str, Any]) -> tuple[Embedder | None, Judge | None]:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        return None, None
    return openai_embedder(api_key, config["embedding_model"]), openai_judge(api_key, config["judge_model"], config["profile"])
