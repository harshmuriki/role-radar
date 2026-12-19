import asyncio
import unittest

import generate_jobs

URL = "https://acme.wd1.myworkdayjobs.com/Acme"


class FakeResponse:
    def __init__(self, status, payload=None, headers=None):
        self.status_code, self._payload, self.headers = status, payload or {}, headers or {}

    def json(self):
        return self._payload


class FakeClient:
    def __init__(self, responses):
        self.responses, self.bodies = list(responses), []

    async def post(self, api, json, headers):
        self.bodies.append(json)
        return self.responses.pop(0)


def scraper(**kwargs):
    return generate_jobs.scraper_for(URL, "Acme", False, **kwargs)


class GentleWorkdayTests(unittest.TestCase):
    def setUp(self):
        self._spacing = generate_jobs.WORKDAY_REQUEST_SPACING_SECONDS
        generate_jobs.WORKDAY_REQUEST_SPACING_SECONDS = 0

    def tearDown(self):
        generate_jobs.WORKDAY_REQUEST_SPACING_SECONDS = self._spacing

    def request(self, s, client, offset=0, facets=None):
        return asyncio.run(s._request(client, "https://api", None, applied_facets=facets or {}, offset=offset))

    def test_sends_search_text_and_preset_facets(self):
        s = scraper(search_text=" intern ", workday_facets={"workerSubType": ["intern-id"]})
        client = FakeClient([FakeResponse(200, {"total": 1, "jobPostings": []})])
        self.request(s, client, facets={"jobFamilyGroup": ["eng"]})
        self.assertEqual(client.bodies[0]["searchText"], "intern")
        self.assertEqual(client.bodies[0]["appliedFacets"], {"workerSubType": ["intern-id"], "jobFamilyGroup": ["eng"]})

    def test_max_results_stops_paging_without_a_request(self):
        s = scraper(workday_max_results=200)
        client = FakeClient([])
        self.assertEqual(self.request(s, client, offset=200), {"total": 0, "jobPostings": []})
        self.assertEqual(client.bodies, [])

    def test_reports_cloudflare_challenge_after_retries(self):
        s = scraper()
        challenge = FakeResponse(429, headers={"cf-mitigated": "challenge"})
        client = FakeClient([challenge] * 3)
        original_sleep = asyncio.sleep

        async def no_sleep(_):
            await original_sleep(0)

        generate_jobs.asyncio.sleep = no_sleep
        try:
            with self.assertRaisesRegex(Exception, "Cloudflare challenge"):
                self.request(s, client)
        finally:
            generate_jobs.asyncio.sleep = original_sleep


if __name__ == "__main__":
    unittest.main()
