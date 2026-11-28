/** Pure logic for the Roles workbench: classification, filtering, grouping and text cleanup. */

export type RoleJob = {
  id: string;
  title: string;
  company: string;
  ats: string;
  location: string | null;
  remote: boolean | null;
  employmentType: string | null;
  department: string | null;
  postedAt: string | null;
  postedText: string | null;
  postedDaysAgo: number | null;
  url: string;
  description: string | null;
};

export type MarkStatus = "saved" | "applied" | "hidden";
export type Marks = Record<string, MarkStatus>;

export type RoleTypeId = "research" | "robotics" | "intern" | "software" | "hardware" | "other";
export type RoleType = { id: RoleTypeId; name: string; short: string; color: string; pattern: RegExp };

export const ROLE_TYPES: RoleType[] = [
  { id: "research", name: "Research & ML", short: "Research", color: "#0d7d78", pattern: /research|scientist|machine learning|\bml\b|\bai\b|perception|vision|policy|foundation model|reinforcement|learning|embodied|world model/i },
  { id: "robotics", name: "Robotics & autonomy", short: "Robotics", color: "#3b6fb6", pattern: /robot|autonom|controls?\b|motion|planning|manipulat|slam|locali[sz]ation|navigation|kinematic|humanoid/i },
  { id: "intern", name: "Internships & PhD", short: "Intern", color: "#8a4fb8", pattern: /intern|ph\.?d|co-?op|student|new grad|university|fellow/i },
  { id: "software", name: "Software", short: "Software", color: "#5a6b78", pattern: /software|engineer|developer|infrastructure|platform|backend|frontend|full.?stack|devops|sre\b|data/i },
  { id: "hardware", name: "Hardware", short: "Hardware", color: "#a0652a", pattern: /mechanical|electrical|hardware|firmware|actuator|pcb|test engineer|manufactur|mechatronic/i },
  { id: "other", name: "Operations & business", short: "Ops", color: "#8b969e", pattern: /.*/ },
];

export const DEFAULT_ROLE_TYPES: RoleTypeId[] = ["research", "robotics", "intern"];
export const NEW_WITHIN_DAYS = 3;

const typeById = new Map(ROLE_TYPES.map((type) => [type.id, type]));
export const roleType = (id: RoleTypeId): RoleType => typeById.get(id) ?? ROLE_TYPES[ROLE_TYPES.length - 1];

/** Internships win over every other category; otherwise the first matching category in ROLE_TYPES order. */
export function classifyRole(job: Pick<RoleJob, "title" | "department">): RoleTypeId {
  const text = `${job.title} ${job.department ?? ""}`;
  if (roleType("intern").pattern.test(text)) return "intern";
  for (const type of ROLE_TYPES) if (type.pattern.test(text)) return type.id;
  return "other";
}

export type Workplace = "any" | "remote" | "onsite";
export type StatusView = "active" | "new" | MarkStatus;

export type RoleFilters = {
  query: string;
  maxAge: number;
  workplace: Workplace;
  status: StatusView;
  types: RoleTypeId[];
  companies: string[];
};

export const DEFAULT_ROLE_FILTERS: RoleFilters = { query: "", maxAge: 7, workplace: "any", status: "active", types: DEFAULT_ROLE_TYPES, companies: [] };

export type FilterFacet = "age" | "workplace" | "status" | "types" | "companies";

/** A job is "new" when it was posted recently and you haven't triaged it yet. */
export function isNewRole(job: Pick<RoleJob, "id" | "postedDaysAgo">, marks: Marks): boolean {
  return job.postedDaysAgo !== null && job.postedDaysAgo <= NEW_WITHIN_DAYS && !marks[job.id];
}

/**
 * Applies every rail filter. `skip` leaves one facet out so the rail can show
 * how many roles each option of that facet would return.
 */
export function matchesRoleFilters(job: RoleJob, filters: RoleFilters, marks: Marks, skip?: FilterFacet): boolean {
  if (skip !== "age" && (job.postedDaysAgo ?? Number.POSITIVE_INFINITY) > filters.maxAge) return false;
  if (skip !== "workplace") {
    if (filters.workplace === "remote" && !job.remote) return false;
    if (filters.workplace === "onsite" && job.remote) return false;
  }
  const words = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const haystack = `${job.title} ${job.company} ${job.location ?? ""} ${job.department ?? ""}`.toLowerCase();
    if (!words.every((word) => haystack.includes(word))) return false;
  }
  if (skip !== "status") {
    const mark = marks[job.id];
    if (filters.status === "active" && mark === "hidden") return false;
    if (filters.status === "new" && !isNewRole(job, marks)) return false;
    if ((filters.status === "saved" || filters.status === "applied" || filters.status === "hidden") && mark !== filters.status) return false;
  }
  if (skip !== "types" && filters.types.length && !filters.types.includes(classifyRole(job))) return false;
  if (skip !== "companies" && filters.companies.length && !filters.companies.includes(job.company)) return false;
  return true;
}

export function countBy<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/** Newest first, then company and title so the order is stable between renders. */
export function sortRoles<T extends Pick<RoleJob, "postedDaysAgo" | "company" | "title">>(jobs: T[]): T[] {
  return [...jobs].sort((a, b) =>
    (a.postedDaysAgo ?? Number.POSITIVE_INFINITY) - (b.postedDaysAgo ?? Number.POSITIVE_INFINITY)
    || a.company.localeCompare(b.company)
    || a.title.localeCompare(b.title));
}

export function postedLabel(days: number | null): string {
  if (days === null) return "Date not listed";
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

export type GroupBy = "day" | "company";
export type RoleGroup<T> = { key: string; label: string; jobs: T[] };

/** Groups already-sorted jobs. Day groups keep date order; company groups put the largest first. */
export function groupRoles<T extends Pick<RoleJob, "postedDaysAgo" | "company">>(jobs: T[], by: GroupBy): RoleGroup<T>[] {
  const groups = new Map<string, RoleGroup<T>>();
  for (const job of jobs) {
    const key = by === "day" ? String(job.postedDaysAgo ?? "unknown") : job.company;
    const label = by === "day" ? postedLabel(job.postedDaysAgo) : job.company;
    if (!groups.has(key)) groups.set(key, { key, label, jobs: [] });
    groups.get(key)!.jobs.push(job);
  }
  const list = [...groups.values()];
  if (by === "company") list.sort((a, b) => b.jobs.length - a.jobs.length || a.label.localeCompare(b.label));
  return list;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/**
 * Turns an ATS description (often HTML, sometimes entity-escaped HTML) into
 * plain-text paragraphs. The result is rendered as text, never as markup.
 */
export function descriptionParagraphs(raw: string | null | undefined, maxChars = 6000): string[] {
  if (!raw) return [];
  let text = raw;
  // Some ATSs double-escape their HTML; decode once so the tags below can be found.
  if (/&lt;\/?[a-z]/i.test(text)) text = decodeEntities(text);
  text = text
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section)>|<br\s*\/?>/gi, "\n")
    .replace(/<\/?(span|a|b|strong|em|i|u)\b[^>]*>/gi, "")
    .replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  const paragraphs = text
    .split(/\n+/)
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .filter((line) => line && line !== "•");
  const out: string[] = [];
  let used = 0;
  for (const paragraph of paragraphs) {
    if (used + paragraph.length > maxChars) {
      const room = maxChars - used;
      if (room > 40) out.push(`${paragraph.slice(0, room).trimEnd()}…`);
      break;
    }
    out.push(paragraph);
    used += paragraph.length;
  }
  return out;
}

export function shortLocation(location: string | null): string {
  if (!location) return "Location not listed";
  return location.replace(/,\s*United States( of America)?/g, "").replace(/\s*\(on-?site\)/i, "").trim() || location;
}

export function initials(name: string): string {
  return name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "?";
}

/** Stable hue per company so its monogram keeps the same color everywhere. */
export function companyHue(name: string): number {
  let hue = 0;
  for (const char of name) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return hue;
}

/** Next/previous id for keyboard navigation; starts at the first row when nothing is selected. */
export function stepSelection(ids: string[], current: string | null, delta: 1 | -1): string | null {
  if (!ids.length) return null;
  const index = current ? ids.indexOf(current) : -1;
  if (index === -1) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, index + delta))];
}
