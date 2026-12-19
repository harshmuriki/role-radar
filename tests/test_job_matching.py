import unittest
from types import SimpleNamespace

from generate_jobs import job_matches


def job(**overrides):
    base = dict(title="PhD Autonomy Engineer Intern", description="", department="Autonomy", location="San Mateo, CA",
                company="Skydio", employment_type=None, requisition_id=None, is_remote=False, raw={}, posted_at=None)
    base.update(overrides)
    return SimpleNamespace(**base)


INTERN_FILTERS = {"title": ["intern", "internship"], "exclude_any": ["international", "legal", "hardware", "marketing"]}


class JobMatchingTests(unittest.TestCase):
    def test_exclusions_ignore_description_boilerplate(self):
        boilerplate = "We are an equal opportunity employer... international applicants... legal right to work... our hardware team."
        self.assertTrue(job_matches(job(description=boilerplate), INTERN_FILTERS))

    def test_exclusions_still_apply_to_title_and_team(self):
        self.assertFalse(job_matches(job(title="Marketing Intern"), INTERN_FILTERS))
        self.assertFalse(job_matches(job(department="Hardware"), INTERN_FILTERS))

    def test_title_keywords_are_required(self):
        self.assertFalse(job_matches(job(title="Senior Autonomy Engineer"), INTERN_FILTERS))


if __name__ == "__main__":
    unittest.main()
