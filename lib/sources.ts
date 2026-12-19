export type RoleFilters = {
  title?: string[];
  exclude_any?: string[];
  location?: string[];
  remote?: boolean;
  /** Worker-only keys the form does not edit; they must survive a save. */
  role?: string[];
  allow_undated?: boolean;
  search_text?: string;
  workday_facets?: Record<string, string[]>;
  workday_max_results?: number;
};

export type Company = {
  id: string;
  name: string;
  careers_url: string;
  ats_type: string | null;
  ats_slug: string | null;
  posted_within_days: number;
  role_filters: RoleFilters | null;
};

export type CompanyTestRow = {
  company_id: string;
  status: "queued" | "passed" | "failed";
  fetched_count: number | null;
  error: string | null;
  requested_at: string;
  tested_at: string | null;
};

export type SourceJob = { company: string; ats: string; title: string; location: string | null };

export type SourceHealth = "passed" | "failed" | "queued" | "untested";

export type SourceRow = {
  company: Company;
  include: string[];
  exclude: string[];
  locations: string[];
  workplace: "Remote" | "On-site" | "Any";
  matches: number;
  ats: { label: string; override: boolean } | null;
  health: SourceHealth;
  lastTest: CompanyTestRow | null;
};

export type SourceSummary = { total: number; zeroMatch: number; failing: number; topKeywords: { keyword: string; count: number }[] };

export type SourceView = "all" | "zero" | "failing";

const companyKey = (name: string) => name.trim().toLowerCase();
const clean = (items?: string[] | null) => (items ?? []).map((item) => item.trim()).filter(Boolean);

/** Most recent test per company (by requested time), so the table reflects the latest health check. */
export function latestTestByCompany(tests: CompanyTestRow[]): Map<string, CompanyTestRow> {
  const latest = new Map<string, CompanyTestRow>();
  for (const test of tests) {
    const current = latest.get(test.company_id);
    if (!current || Date.parse(test.requested_at) > Date.parse(current.requested_at)) latest.set(test.company_id, test);
  }
  return latest;
}

export function buildSourceRows(companies: Company[], jobs: SourceJob[], tests: CompanyTestRow[]): SourceRow[] {
  const matches = new Map<string, number>();
  const detectedAts = new Map<string, string>();
  for (const job of jobs) {
    const key = companyKey(job.company);
    matches.set(key, (matches.get(key) ?? 0) + 1);
    if (job.ats && !detectedAts.has(key)) detectedAts.set(key, job.ats);
  }
  const latest = latestTestByCompany(tests);
  return companies.map((company) => {
    const filters = company.role_filters ?? {};
    const key = companyKey(company.name);
    const lastTest = latest.get(company.id) ?? null;
    const detected = detectedAts.get(key);
    return {
      company,
      include: clean(filters.title),
      exclude: clean(filters.exclude_any),
      locations: clean(filters.location),
      workplace: filters.remote === true ? "Remote" : filters.remote === false ? "On-site" : "Any",
      matches: matches.get(key) ?? 0,
      ats: company.ats_type ? { label: company.ats_type, override: true } : detected ? { label: detected, override: false } : null,
      health: lastTest ? lastTest.status : "untested",
      lastTest,
    };
  });
}

export function summarizeSources(rows: SourceRow[], topN = 5): SourceSummary {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const keyword of new Set(row.include.map((item) => item.toLowerCase()))) counts.set(keyword, (counts.get(keyword) ?? 0) + 1);
  }
  const topKeywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, topN)
    .map(([keyword, count]) => ({ keyword, count }));
  return {
    total: rows.length,
    zeroMatch: rows.filter((row) => row.matches === 0).length,
    failing: rows.filter((row) => row.health === "failed").length,
    topKeywords,
  };
}

export function filterSourceRows(rows: SourceRow[], query: string, view: SourceView): SourceRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (view === "zero" && row.matches !== 0) return false;
    if (view === "failing" && row.health !== "failed") return false;
    if (!needle) return true;
    const haystack = [row.company.name, row.company.careers_url, row.ats?.label ?? "", ...row.include, ...row.exclude, ...row.locations].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
}

export type JobFilter = { kind: "company" | "keyword" | "location"; value: string };

/** Applies a Sources-tab drill-down (company, title keyword, or location keyword) to the jobs list. */
export function jobMatchesFilter(job: SourceJob, filter: JobFilter | null): boolean {
  if (!filter) return true;
  const value = filter.value.trim().toLowerCase();
  if (filter.kind === "company") return companyKey(job.company) === value;
  if (filter.kind === "keyword") return job.title.toLowerCase().includes(value);
  return (job.location ?? "").toLowerCase().includes(value);
}

export function relativeTime(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "never";
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
