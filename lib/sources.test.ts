import { describe, expect, it } from "vitest";
import {
  buildSourceRows,
  filterSourceRows,
  jobMatchesFilter,
  latestTestByCompany,
  relativeTime,
  summarizeSources,
  type Company,
  type CompanyTestRow,
  type SourceJob,
} from "./sources";

const company = (overrides: Partial<Company>): Company => ({
  id: "c1",
  name: "Acme",
  careers_url: "https://jobs.acme.com",
  ats_type: null,
  ats_slug: null,
  posted_within_days: 7,
  role_filters: null,
  ...overrides,
});

const test = (overrides: Partial<CompanyTestRow>): CompanyTestRow => ({
  company_id: "c1",
  status: "passed",
  fetched_count: 10,
  error: null,
  requested_at: "2026-11-01T00:00:00Z",
  tested_at: "2026-11-01T00:00:05Z",
  ...overrides,
});

const jobs: SourceJob[] = [
  { company: "Acme", ats: "greenhouse", title: "Robotics Engineer", location: "Atlanta, GA" },
  { company: " acme ", ats: "greenhouse", title: "ML Researcher", location: "Remote" },
  { company: "Globex", ats: "lever", title: "Robotics Intern", location: "Boston" },
];

describe("latestTestByCompany", () => {
  it("keeps the most recently requested test per company", () => {
    const latest = latestTestByCompany([
      test({ status: "failed", requested_at: "2026-11-02T00:00:00Z" }),
      test({ status: "passed", requested_at: "2026-11-01T00:00:00Z" }),
      test({ company_id: "c2", status: "queued" }),
    ]);
    expect(latest.get("c1")?.status).toBe("failed");
    expect(latest.get("c2")?.status).toBe("queued");
  });
});

describe("buildSourceRows", () => {
  it("counts matches case-insensitively and uses the detected ATS when there is no override", () => {
    const [row] = buildSourceRows([company({ role_filters: { title: ["robotics", " "], remote: true } })], jobs, []);
    expect(row.matches).toBe(2);
    expect(row.ats).toEqual({ label: "greenhouse", override: false });
    expect(row.include).toEqual(["robotics"]);
    expect(row.workplace).toBe("Remote");
    expect(row.health).toBe("untested");
  });

  it("prefers the configured ATS override and reports the latest test", () => {
    const [row] = buildSourceRows([company({ ats_type: "workday", role_filters: { remote: false } })], [], [test({ status: "failed", error: "boom" })]);
    expect(row.ats).toEqual({ label: "workday", override: true });
    expect(row.workplace).toBe("On-site");
    expect(row.matches).toBe(0);
    expect(row.health).toBe("failed");
    expect(row.lastTest?.error).toBe("boom");
  });
});

describe("summarizeSources and filterSourceRows", () => {
  const rows = buildSourceRows(
    [
      company({ id: "c1", name: "Acme", role_filters: { title: ["Robotics", "ML"] } }),
      company({ id: "c2", name: "Globex", role_filters: { title: ["robotics"] } }),
      company({ id: "c3", name: "Initech", role_filters: { title: ["Planning"], location: ["Atlanta"] } }),
    ],
    jobs,
    [test({ company_id: "c3", status: "failed" })],
  );

  it("summarizes totals, zero-match and failing sources, and top keywords", () => {
    expect(summarizeSources(rows)).toEqual({
      total: 3,
      zeroMatch: 1,
      failing: 1,
      topKeywords: [
        { keyword: "robotics", count: 2 },
        { keyword: "ml", count: 1 },
        { keyword: "planning", count: 1 },
      ],
    });
  });

  it("filters by view and free-text search across names, URLs and keywords", () => {
    expect(filterSourceRows(rows, "", "zero").map((row) => row.company.name)).toEqual(["Initech"]);
    expect(filterSourceRows(rows, "", "failing").map((row) => row.company.name)).toEqual(["Initech"]);
    expect(filterSourceRows(rows, "atlanta", "all").map((row) => row.company.name)).toEqual(["Initech"]);
    expect(filterSourceRows(rows, "ROBOTICS", "all")).toHaveLength(2);
  });
});

describe("jobMatchesFilter", () => {
  it("drills down by company, title keyword, or location keyword", () => {
    expect(jobs.filter((job) => jobMatchesFilter(job, { kind: "company", value: "Acme" }))).toHaveLength(2);
    expect(jobs.filter((job) => jobMatchesFilter(job, { kind: "keyword", value: "robotics" }))).toHaveLength(2);
    expect(jobs.filter((job) => jobMatchesFilter(job, { kind: "location", value: "remote" }))).toHaveLength(1);
    expect(jobs.filter((job) => jobMatchesFilter(job, null))).toHaveLength(3);
  });
});

describe("relativeTime", () => {
  const now = Date.parse("2026-11-27T12:00:00Z");
  it("formats recent timestamps compactly", () => {
    expect(relativeTime(null, now)).toBe("never");
    expect(relativeTime("2026-11-27T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-11-27T11:15:00Z", now)).toBe("45m ago");
    expect(relativeTime("2026-11-27T07:00:00Z", now)).toBe("5h ago");
    expect(relativeTime("2026-11-24T12:00:00Z", now)).toBe("3d ago");
  });
});
