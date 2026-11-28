import unittest

from generate_jobs import fail_interrupted_scans, process_queued_scans, process_queued_tests


class FakeQuery:
    """Records filters and updates; `claimable` controls what a conditional update returns."""

    def __init__(self, rows, log, claimable=True):
        self.rows = rows
        self.log = log
        self.claimable = claimable
        self.filters = []
        self.payload = None

    def _clone(self):
        query = FakeQuery(self.rows, self.log, self.claimable)
        query.filters = list(self.filters)
        query.payload = self.payload
        return query

    def select(self, *_args):
        return self._clone()

    def order(self, *_args, **_kwargs):
        return self

    def update(self, payload):
        query = self._clone()
        query.payload = payload
        return query

    def eq(self, column, value):
        self.filters.append((column, value))
        return self

    def execute(self):
        if self.payload is None:
            self.log.append(("select", self.filters))
            data = [row for row in self.rows if all(row.get(c, v) == v for c, v in self.filters)]
        else:
            self.log.append(("update", self.payload, self.filters))
            data = [{"id": "x"}] if self.claimable else []
        return type("Response", (), {"data": data})()


class FakeClient:
    def __init__(self, rows, claimable=True):
        self.log = []
        self.query = FakeQuery(rows, self.log, claimable)

    def table(self, name):
        if name in ("role_radar_scan_requests", "role_radar_company_tests"):
            return self.query
        raise AssertionError(f"Unexpected table: {name}")


ROWS = [
    {"id": "mine", "user_id": "user-1", "status": "queued"},
    {"id": "theirs", "user_id": "user-2", "status": "queued"},
]


class ProcessQueuedScansTests(unittest.TestCase):
    def test_runs_only_this_accounts_scans(self):
        client = FakeClient(ROWS)
        calls = []

        ran = process_queued_scans(client, "user-1", calls.append)

        self.assertEqual((ran, calls), (1, ["user-1"]))
        select = client.log[0]
        self.assertIn(("user_id", "user-1"), select[1])
        updates = [entry for entry in client.log if entry[0] == "update"]
        self.assertEqual(updates[0][1]["status"], "running")
        self.assertIn(("status", "queued"), updates[0][2])
        self.assertEqual(updates[-1][1]["status"], "completed")
        self.assertIn("completed_at", updates[-1][1])

    def test_skips_a_scan_another_worker_already_claimed(self):
        client = FakeClient(ROWS, claimable=False)
        calls = []

        ran = process_queued_scans(client, "user-1", calls.append)

        self.assertEqual((ran, calls), (0, []))

    def test_records_scan_failures(self):
        client = FakeClient(ROWS)

        def boom(_user_id):
            raise RuntimeError("scraper exploded")

        process_queued_scans(client, "user-1", boom)

        final = client.log[-1][1]
        self.assertEqual(final["status"], "failed")
        self.assertEqual(final["error"], "scraper exploded")

    def test_interrupted_scans_are_failed_for_this_account_only(self):
        client = FakeClient([])

        fail_interrupted_scans(client, "user-1")

        _, payload, filters = client.log[0]
        self.assertEqual(payload["status"], "failed")
        self.assertIn(("user_id", "user-1"), filters)
        self.assertIn(("status", "running"), filters)


class ProcessQueuedTestsTests(unittest.TestCase):
    def test_only_reads_this_accounts_tests(self):
        client = FakeClient([])

        process_queued_tests(client, "user-1")

        self.assertIn(("user_id", "user-1"), client.log[0][1])


if __name__ == "__main__":
    unittest.main()
