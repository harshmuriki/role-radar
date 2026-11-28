import time
import unittest

from worker import WorkerState


class WorkerHealthTests(unittest.TestCase):
    def test_unhealthy_until_the_account_is_resolved(self):
        state = WorkerState("a@example.com", stale_after=30)
        state.last_ok = time.time()
        self.assertFalse(state.snapshot()[0])

    def test_healthy_after_a_recent_poll(self):
        state = WorkerState("a@example.com", stale_after=30)
        state.user_id = "user-1"
        state.last_ok = time.time()
        self.assertTrue(state.snapshot()[0])

    def test_stale_polls_are_unhealthy_but_a_running_scan_is_not(self):
        state = WorkerState("a@example.com", stale_after=30)
        state.user_id = "user-1"
        state.last_ok = time.time() - 120
        self.assertFalse(state.snapshot()[0])
        state.busy_since = time.time() - 600
        self.assertTrue(state.snapshot()[0])


if __name__ == "__main__":
    unittest.main()
