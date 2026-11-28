import unittest
import urllib.error

from fit_check import job_prompt, rate_jobs


def job(i, title="Research Intern, Robot Learning"):
    return {"id": str(i), "title": title, "company": "Acme", "department": "Research", "location": "Boston, MA",
            "employmentType": "Intern", "description": "<p>Work on VLA policies.</p>"}


class RateJobsTests(unittest.TestCase):
    def test_reuses_ratings_for_unchanged_jobs_and_asks_for_new_ones(self):
        asked = []
        def ask(j):
            asked.append(j["id"])
            return {"fit": "no", "reason": "Operations role."}
        jobs = [job(1), job(2)]
        previous = {"1": {"title": jobs[0]["title"], "fit": "yes", "fit_reason": "Robot learning research.", "fit_checked_at": "t0"}}
        self.assertEqual(rate_jobs(jobs, previous, ask), (1, 1, 0))
        self.assertEqual(asked, ["2"])
        self.assertEqual((jobs[0]["fit"], jobs[0]["fitReason"]), ("yes", "Robot learning research."))
        self.assertEqual((jobs[1]["fit"], jobs[1]["fitReason"]), ("no", "Operations role."))
        self.assertIsNotNone(jobs[1]["fitCheckedAt"])

    def test_re_rates_when_the_title_changes(self):
        asked = []
        jobs = [job(1, title="Operations Intern")]
        previous = {"1": {"title": "Research Intern", "fit": "yes", "fit_reason": "x", "fit_checked_at": "t0"}}
        rate_jobs(jobs, previous, lambda j: asked.append(j["id"]) or {"fit": "no", "reason": "Ops."})
        self.assertEqual(asked, ["1"])
        self.assertEqual(jobs[0]["fit"], "no")

    def test_without_an_api_key_jobs_stay_unrated(self):
        jobs = [job(1)]
        self.assertEqual(rate_jobs(jobs, {}, None), (0, 0, 0))
        self.assertIsNone(jobs[0]["fit"])

    def test_a_failed_call_leaves_the_job_unrated_without_failing_the_scan(self):
        def boom(_):
            raise urllib.error.URLError("timeout")
        jobs = [job(1)]
        self.assertEqual(rate_jobs(jobs, {}, boom), (0, 0, 1))
        self.assertIsNone(jobs[0]["fit"])

    def test_prompt_includes_key_fields_and_truncates_description(self):
        j = job(1); j["description"] = "x" * 10_000
        prompt = job_prompt(j)
        self.assertIn("Title: Research Intern, Robot Learning", prompt)
        self.assertIn("Company: Acme", prompt)
        self.assertLess(len(prompt), 3000)


if __name__ == "__main__":
    unittest.main()
