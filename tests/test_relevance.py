import unittest

import relevance

CONFIG = {
    "version": 1, "judge_model": "test-model", "embedding_model": "test-embed", "embedding_min_score": 0.0,
    "profile": "Robot learning research intern.",
    "positive_anchors": ["robot learning"], "negative_anchors": ["embedded firmware"],
}
# Two-dimensional toy space: x = robot learning, y = embedded firmware.
VECTORS = {"robot learning": [1.0, 0.0], "embedded firmware": [0.0, 1.0]}


def fake_embed(texts):
    out = []
    for text in texts:
        if text in VECTORS:
            out.append(VECTORS[text])
        elif "Firmware" in text:
            out.append([0.1, 1.0])
        else:
            out.append([1.0, 0.1])
    return out


def job(job_id, title, days=1, description="<p>Train policies.</p>"):
    return {"id": job_id, "title": title, "company": "Acme", "department": "Internships", "location": "Boston",
            "description": description, "postedDaysAgo": days}


class CleanDescriptionTests(unittest.TestCase):
    def test_strips_html_and_boilerplate_paragraphs(self):
        raw = "<p>Train robot policies.</p><p>We are an Equal Opportunity Employer.</p><ul><li>PyTorch</li></ul>"
        self.assertEqual(relevance.clean_description(raw), "Train robot policies.\nPyTorch")

    def test_decodes_escaped_html(self):
        self.assertEqual(relevance.clean_description("&lt;p&gt;Perception&lt;/p&gt;"), "Perception")


class RankJobsTests(unittest.TestCase):
    def test_filters_by_embedding_judges_the_rest_and_sorts_best_first(self):
        jobs = [job("a", "Firmware Intern"), job("b", "Robot Learning Intern"), job("c", "Perception Intern")]
        grades = {"Robot Learning Intern": 4, "Perception Intern": 2}
        judged = []

        def judge(text):
            title = text.splitlines()[0].removeprefix("Title: ")
            judged.append(title)
            return {"score": grades[title], "reason": f"{title} reason"}

        stats = relevance.rank_jobs(jobs, {}, CONFIG, fake_embed, judge, workers=1)
        self.assertEqual([j["id"] for j in jobs], ["b", "c", "a"])
        self.assertEqual(sorted(judged), ["Perception Intern", "Robot Learning Intern"])
        self.assertEqual(jobs[2]["relevanceStage"], "embedding_filtered")
        self.assertEqual((jobs[0]["fit"], jobs[1]["fit"], jobs[2]["fit"]), ("yes", "no", "no"))
        self.assertEqual(stats["filtered"], 1)
        self.assertEqual(stats["judged"], 2)

    def test_reuses_stored_grade_when_posting_is_unchanged(self):
        first = [job("b", "Robot Learning Intern")]
        relevance.rank_jobs(first, {}, CONFIG, fake_embed, lambda text: {"score": 3, "reason": "ok"}, workers=1)
        stored = {"b": {"relevance_key": first[0]["relevanceKey"], "judge_score": 3, "judge_reason": "ok",
                        "judge_model": "test-model", "judged_at": "t0"}}

        def must_not_call(text):
            raise AssertionError("judge called for an unchanged posting")

        second = [job("b", "Robot Learning Intern")]
        stats = relevance.rank_jobs(second, stored, CONFIG, fake_embed, must_not_call, workers=1)
        self.assertEqual((stats["reused"], second[0]["judgeScore"]), (1, 3))

        changed = [job("b", "Robot Learning Intern", description="<p>Now a different role.</p>")]
        regraded = []
        relevance.rank_jobs(changed, stored, CONFIG, fake_embed, lambda text: regraded.append(text) or {"score": 1, "reason": "x"}, workers=1)
        self.assertEqual(len(regraded), 1)

    def test_judge_failure_keeps_job_unscored_between_judged_and_filtered(self):
        jobs = [job("a", "Firmware Intern"), job("b", "Robot Learning Intern"), job("c", "Perception Intern")]

        def judge(text):
            if "Perception" in text:
                raise ValueError("bad output")
            return {"score": 1, "reason": "weak"}

        stats = relevance.rank_jobs(jobs, {}, CONFIG, fake_embed, judge, workers=1)
        self.assertEqual([j["id"] for j in jobs], ["b", "c", "a"])
        self.assertIsNone(jobs[1]["judgeScore"])
        self.assertIsNone(jobs[1]["fit"])
        self.assertEqual(stats["failed"], 1)

    def test_without_api_clients_everything_stays_unscored(self):
        jobs = [job("a", "Firmware Intern", days=5), job("b", "Robot Learning Intern", days=1)]
        stats = relevance.rank_jobs(jobs, {}, CONFIG, None, None)
        self.assertEqual(stats["unscored"], 2)
        self.assertEqual([j["id"] for j in jobs], ["b", "a"])  # falls back to newest first
        self.assertTrue(all(j["relevanceStage"] == "ranked" and j["fit"] is None for j in jobs))


class ConfigTests(unittest.TestCase):
    def test_repo_config_has_anchors_and_models(self):
        config = relevance.load_config()
        self.assertTrue(config["positive_anchors"] and config["negative_anchors"])
        self.assertTrue(config["judge_model"] and config["embedding_model"])


if __name__ == "__main__":
    unittest.main()
