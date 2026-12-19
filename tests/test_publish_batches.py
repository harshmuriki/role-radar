import os
import unittest
from unittest.mock import patch

import generate_jobs


class Recorder:
    def __init__(self):
        self.upserts = []
        self.ops = []

    def table(self, name):
        return Query(self, name)


class Query:
    def __init__(self, rec, name):
        self.rec, self.name, self.op = rec, name, None

    def insert(self, payload):
        self.op = "insert"
        return self

    def upsert(self, rows, on_conflict=None):
        self.rec.upserts.append(len(rows))
        return self

    def delete(self):
        self.rec.ops.append((self.name, "delete"))
        return self

    def update(self, payload):
        self.rec.ops.append((self.name, "update", sorted(payload)))
        return self

    def select(self, *_):
        return self

    def eq(self, *_):
        return self

    def neq(self, *_):
        return self

    def execute(self):
        return type("R", (), {"data": [{"id": "run-1"}]})()


def fake_job(i):
    return {"id": str(i), "title": "t", "company": "c", "ats": "a", "location": None, "remote": None, "employmentType": None,
            "department": None, "postedAt": None, "postedText": None, "postedDaysAgo": 1, "url": "u", "requisitionId": None, "description": "d"}


class PublishBatchTests(unittest.TestCase):
    @patch.dict(os.environ, {"SUPABASE_SECRET_KEY": "k", "ROLE_RADAR_USER_ID": "user-1"})
    @patch("generate_jobs.create_client")
    def test_upserts_jobs_in_batches(self, create_client):
        rec = Recorder()
        create_client.return_value = rec
        generate_jobs.publish_to_supabase([fake_job(i) for i in range(176)], source_count=1, fetched_count=176)
        self.assertEqual(rec.upserts, [20] * 8 + [16])
        # The run is marked complete last, after every job is published and stale ones removed.
        self.assertEqual(rec.ops[-1], ("role_radar_runs", "update", ["completed_at"]))



class RetryTests(unittest.TestCase):
    @patch("generate_jobs.time.sleep")
    def test_retries_dropped_connections_then_succeeds(self, _sleep):
        import httpx
        calls = []
        def flaky():
            calls.append(1)
            if len(calls) < 3:
                raise httpx.ReadError("bad record mac")
            return "ok"
        self.assertEqual(generate_jobs.with_retries(flaky), "ok")
        self.assertEqual(len(calls), 3)

    @patch("generate_jobs.time.sleep")
    def test_gives_up_after_the_last_attempt(self, _sleep):
        import httpx
        def broken():
            raise httpx.ReadError("down")
        with self.assertRaises(httpx.ReadError):
            generate_jobs.with_retries(broken)


if __name__ == "__main__":
    unittest.main()
