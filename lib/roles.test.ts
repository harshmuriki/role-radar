import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_FILTERS,
  classifyRole,
  descriptionParagraphs,
  groupRoles,
  initials,
  isNewRole,
  matchesRoleFilters,
  postedLabel,
  shortLocation,
  sortRoles,
  stepSelection,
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
  const filters = { ...DEFAULT_ROLE_FILTERS, types: [] };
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
