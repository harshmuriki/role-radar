import { describe, expect, it } from "vitest";
import {
  locationRegions,
  DEFAULT_ROLE_FILTERS,
  classifyRole,
  descriptionParagraphs,
  groupRoles,
  matchLabel,
  sortByMatch,
  initials,
  isNewRole,
  matchesRoleFilters,
  postedLabel,
  shortLocation,
  sortRoles,
  stepSelection,
  currentDaysAgo,
  type RoleJob,
} from "./roles";

const job = (overrides: Partial<RoleJob>): RoleJob => ({
  id: "1", title: "Research Scientist, Manipulation", company: "Acme Robotics", ats: "greenhouse",
  location: "Boston, MA", remote: false, employmentType: null, department: "R&D",
  postedAt: null, postedText: null, postedDaysAgo: 2, url: "https://example.com/1", description: null, ...overrides,
});

describe("classifyRole", () => {
  it("puts internships ahead of every other category", () => {
    expect(classifyRole({ title: "Robotics Software Engineering Intern", department: null })).toBe("intern");
    expect(classifyRole({ title: "PhD Research Fellow", department: null })).toBe("intern");
  });
  it("uses the first matching category", () => {
    expect(classifyRole({ title: "Senior Research Scientist", department: null })).toBe("research");
    expect(classifyRole({ title: "Motion Planning Engineer", department: null })).toBe("robotics");
    expect(classifyRole({ title: "Backend Engineer", department: null })).toBe("software");
    expect(classifyRole({ title: "Mechanical Design Lead", department: null })).toBe("hardware");
    expect(classifyRole({ title: "Warehouse Supervisor", department: "Operations" })).toBe("other");
  });
  it("looks at the department too", () => {
    expect(classifyRole({ title: "Lead", department: "Perception" })).toBe("research");
  });
});

describe("matchesRoleFilters", () => {
  const filters = { ...DEFAULT_ROLE_FILTERS, types: [], maxAge: 7 };
  it("filters by posting age and treats unknown dates as too old", () => {
    expect(matchesRoleFilters(job({ postedDaysAgo: 7 }), filters, {})).toBe(true);
    expect(matchesRoleFilters(job({ postedDaysAgo: 8 }), filters, {})).toBe(false);
    expect(matchesRoleFilters(job({ postedDaysAgo: null }), filters, {})).toBe(false);
  });
  it("filters by workplace", () => {
    expect(matchesRoleFilters(job({ remote: true }), { ...filters, workplace: "onsite" }, {})).toBe(false);
    expect(matchesRoleFilters(job({ remote: null }), { ...filters, workplace: "remote" }, {})).toBe(false);
  });
  it("requires every search word somewhere in the role", () => {
    expect(matchesRoleFilters(job({}), { ...filters, query: "acme boston" }, {})).toBe(true);
    expect(matchesRoleFilters(job({}), { ...filters, query: "acme seattle" }, {})).toBe(false);
  });
  it("hides hidden roles from Active and shows only the chosen mark otherwise", () => {
    expect(matchesRoleFilters(job({}), filters, { "1": "hidden" })).toBe(false);
    expect(matchesRoleFilters(job({}), { ...filters, status: "hidden" }, { "1": "hidden" })).toBe(true);
    expect(matchesRoleFilters(job({}), { ...filters, status: "saved" }, {})).toBe(false);
    expect(matchesRoleFilters(job({}), { ...filters, status: "new" }, { "1": "saved" })).toBe(false);
  });
  it("filters by role type and company, and can skip one facet for counts", () => {
    const warehouse = job({ title: "Warehouse Lead", department: "Ops" });
    expect(matchesRoleFilters(warehouse, { ...filters, types: ["research"] }, {})).toBe(false);
    expect(matchesRoleFilters(warehouse, { ...filters, types: ["research"] }, {}, "types")).toBe(true);
    expect(matchesRoleFilters(job({}), { ...filters, companies: ["Other Co"] }, {})).toBe(false);
  });
  it("filters by AI fit, treating missing ratings as unrated", () => {
    const fitFilters = { ...filters, fits: ["yes" as const, "unrated" as const] };
    expect(matchesRoleFilters(job({ fit: "yes" }), fitFilters, {})).toBe(true);
    expect(matchesRoleFilters(job({ fit: null }), fitFilters, {})).toBe(true);
    expect(matchesRoleFilters(job({ fit: "no" }), fitFilters, {})).toBe(false);
    expect(matchesRoleFilters(job({ fit: "no" }), { ...filters, fits: [] }, {})).toBe(true);
  });
  it("filters by location region and can skip it for counts", () => {
    const zurich = job({ location: "Zurich, Switzerland" });
    expect(matchesRoleFilters(zurich, { ...filters, locations: ["United States"] }, {})).toBe(false);
    expect(matchesRoleFilters(zurich, { ...filters, locations: ["Switzerland", "California"] }, {})).toBe(true);
    expect(matchesRoleFilters(zurich, { ...filters, locations: ["United States"] }, {}, "locations")).toBe(true);
  });
});

describe("locationRegions", () => {
  it("maps US state codes and names to the state plus United States", () => {
    expect(locationRegions("Foster City, CA")).toEqual(["United States", "California"]);
    expect(locationRegions("San Mateo, California, United States")).toEqual(["United States", "California"]);
    expect(locationRegions("Columbus, Ohio")).toEqual(["United States", "Ohio"]);
  });
  it("splits multi-location strings and ignores parentheses", () => {
    expect(locationRegions("Pensacola, FL or Houston, TX").sort()).toEqual(["Florida", "Texas", "United States"]);
    expect(locationRegions("Boston (Somerville); Zurich, Switzerland").sort()).toEqual(["Massachusetts", "Switzerland", "United States"]);
  });
  it("knows common bare city names and remote roles", () => {
    expect(locationRegions("San Francisco Bay Area")).toEqual(["United States", "California"]);
    expect(locationRegions("Singapore Office")).toEqual(["Singapore"]);
    expect(locationRegions("Remote - US", false)).toEqual(["Remote", "United States"]);
    expect(locationRegions(null, true)).toEqual(["Remote"]);
  });
  it("does not read 'Cambridge, MA' as the UK", () => {
    expect(locationRegions("Cambridge, MA")).toEqual(["United States", "Massachusetts"]);
  });
});

describe("isNewRole", () => {
  it("is recent and untriaged", () => {
    expect(isNewRole(job({ postedDaysAgo: 3 }), {})).toBe(true);
    expect(isNewRole(job({ postedDaysAgo: 4 }), {})).toBe(false);
    expect(isNewRole(job({ postedDaysAgo: 0 }), { "1": "applied" })).toBe(false);
  });
});

describe("sorting and grouping", () => {
  const jobs = sortRoles([
    job({ id: "a", company: "Zed", postedDaysAgo: 1 }),
    job({ id: "b", company: "Acme", postedDaysAgo: 4 }),
    job({ id: "c", company: "Acme", postedDaysAgo: 1 }),
    job({ id: "d", company: "Acme", postedDaysAgo: null }),
  ]);
  it("sorts newest first with unknown dates last", () => {
    expect(jobs.map((j) => j.id)).toEqual(["c", "a", "b", "d"]);
  });
  it("groups by day in date order", () => {
    expect(groupRoles(jobs, "day").map((g) => [g.label, g.jobs.length])).toEqual([["Yesterday", 2], ["4 days ago", 1], ["Date not listed", 1]]);
  });
  it("groups by company with the largest first", () => {
    expect(groupRoles(jobs, "company").map((g) => [g.label, g.jobs.length])).toEqual([["Acme", 3], ["Zed", 1]]);
  });
  it("labels posting age", () => {
    expect([postedLabel(0), postedLabel(1), postedLabel(5), postedLabel(null)]).toEqual(["Today", "Yesterday", "5 days ago", "Date not listed"]);
  });
});

describe("descriptionParagraphs", () => {
  it("strips tags, keeps paragraph and list structure, and decodes entities", () => {
    const html = "<h2>About</h2><p>Build robots &amp; <b>policies</b>.</p><ul><li>PyTorch</li><li>ROS&nbsp;2</li></ul><script>alert(1)</script>";
    expect(descriptionParagraphs(html)).toEqual(["About", "Build robots & policies.", "• PyTorch", "• ROS 2"]);
  });
  it("handles double-escaped HTML from some ATSs", () => {
    expect(descriptionParagraphs("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;")).toEqual(["Hello & welcome"]);
  });
  it("never returns markup and truncates long text", () => {
    const out = descriptionParagraphs(`<p>${"word ".repeat(400)}</p><p>second</p>`, 200);
    expect(out).toHaveLength(1);
    expect(out[0].endsWith("…")).toBe(true);
    expect(out.join("")).not.toMatch(/[<>]/);
  });
  it("returns nothing for empty input", () => {
    expect(descriptionParagraphs(null)).toEqual([]);
  });
});

describe("small helpers", () => {
  it("shortens US locations", () => {
    expect(shortLocation("San Jose, California, United States")).toBe("San Jose, California");
    expect(shortLocation(null)).toBe("Location not listed");
  });
  it("builds monogram initials", () => {
    expect(initials("Toyota Research Institute")).toBe("TR");
    expect(initials("1X Technologies")).toBe("1T");
  });
  it("steps through the list without wrapping", () => {
    expect(stepSelection(["a", "b"], null, 1)).toBe("a");
    expect(stepSelection(["a", "b"], "a", 1)).toBe("b");
    expect(stepSelection(["a", "b"], "b", 1)).toBe("b");
    expect(stepSelection(["a", "b"], "a", -1)).toBe("a");
    expect(stepSelection([], "a", 1)).toBeNull();
  });
});

describe("match ranking", () => {
  const ranked = (id: string, extra: Partial<RoleJob>) => job({ id, title: `Role ${id}`, ...extra });
  const jobs = [
    ranked("filtered", { relevanceStage: "embedding_filtered", embeddingScore: -0.1, rankScore: -1.1 }),
    ranked("weak", { relevanceStage: "ranked", judgeScore: 1, rankScore: 11.02 }),
    ranked("top", { relevanceStage: "ranked", judgeScore: 4, rankScore: 14.05 }),
    ranked("unjudged", { relevanceStage: "ranked", judgeScore: null, rankScore: 5.01 }),
    ranked("top2", { relevanceStage: "ranked", judgeScore: 4, rankScore: 14.09 }),
  ];

  it("sorts best match first and the embedding-filtered roles last", () => {
    expect(sortByMatch(jobs).map((j) => j.id)).toEqual(["top2", "top", "weak", "unjudged", "filtered"]);
  });

  it("groups by grade with the filtered roles in the bottom group", () => {
    expect(groupRoles(sortByMatch(jobs), "match").map((g) => [g.key, g.jobs.length])).toEqual([["4", 2], ["1", 1], ["unjudged", 1], ["filtered", 1]]);
  });

  it("labels grades and filtered roles", () => {
    expect(matchLabel({ relevanceStage: "ranked", judgeScore: 3 })).toBe("3/4");
    expect(matchLabel({ relevanceStage: "embedding_filtered", judgeScore: null })).toBe("Filtered");
    expect(matchLabel({ relevanceStage: null, judgeScore: null })).toBeNull();
  });

  it("shows undated roles only at the widest posting window", () => {
    const filters = { ...DEFAULT_ROLE_FILTERS, types: [] };
    expect(matchesRoleFilters(job({ postedDaysAgo: null }), { ...filters, maxAge: 90 }, {})).toBe(true);
    expect(matchesRoleFilters(job({ postedDaysAgo: null }), { ...filters, maxAge: 30 }, {})).toBe(false);
  });
});

describe("bug fixes", () => {
  it("continues from the triaged row's position instead of jumping to the top", () => {
    // "b" was at index 1 and just got hidden.
    expect(stepSelection(["a", "c", "d"], "b", 1, 1)).toBe("c");
    expect(stepSelection(["a", "c", "d"], "b", -1, 1)).toBe("a");
    expect(stepSelection(["a"], "b", 1, 5)).toBe("a");
    expect(stepSelection(["a", "c"], "b", 1)).toBe("a");
  });
  it("puts all of today's roles in one day group", () => {
    const groups = groupRoles([job({ id: "1", postedDaysAgo: 0 }), job({ id: "2", postedDaysAgo: -1 })], "day");
    expect(groups).toHaveLength(1);
    expect(groups[0].jobs).toHaveLength(2);
  });
});

describe("currentDaysAgo", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  it("counts from the posting date as of now", () => {
    expect(currentDaysAgo("2026-12-16T09:00:00Z", 0, "2026-12-16T10:00:00Z", now)).toBe(3);
  });
  it("ages a dateless stored value by the time since the scan", () => {
    expect(currentDaysAgo(null, 2, "2026-12-17T12:00:00Z", now)).toBe(4);
  });
  it("keeps undated roles undated", () => {
    expect(currentDaysAgo(null, null, "2026-12-17T12:00:00Z", now)).toBeNull();
  });
});
