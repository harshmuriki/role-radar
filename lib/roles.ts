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
  /** AI relevance check from the worker: "yes", "no", or null when not rated. */
  fit?: "yes" | "no" | null;
  fitReason?: string | null;
  /** Relevance ranking from the worker (relevance.py). Null when the scan had no OpenAI key. */
  relevanceStage?: "ranked" | "embedding_filtered" | null;
  embeddingScore?: number | null;
  judgeScore?: number | null;
  judgeReason?: string | null;
  rankScore?: number | null;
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
  locations: string[];
  fits: FitView[];
};

export type FitView = "yes" | "no" | "unrated";
export const fitOf = (job: Pick<RoleJob, "fit">): FitView => (job.fit === "yes" || job.fit === "no" ? job.fit : "unrated");

// Every fit is shown by default: the "Best match" grouping already puts weak and removed roles at the bottom.
export const DEFAULT_ROLE_FILTERS: RoleFilters = { query: "", maxAge: 90, workplace: "any", status: "active", types: DEFAULT_ROLE_TYPES, companies: [], locations: [], fits: [] };
export const MAX_AGE_DAYS = 90;

export type FilterFacet = "age" | "workplace" | "status" | "types" | "companies" | "locations" | "fits";

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const STATE_NAMES = new Set(Object.values(US_STATES));
// Cities that ATS boards often list without a state or country.
const CITY_REGIONS: Record<string, [country: string, state?: string]> = {
  "san francisco": ["United States", "California"], "south san francisco": ["United States", "California"], "bay area": ["United States", "California"],
  "mountain view": ["United States", "California"], "palo alto": ["United States", "California"], "menlo park": ["United States", "California"],
  "san jose": ["United States", "California"], "sunnyvale": ["United States", "California"], "san mateo": ["United States", "California"],
  "redwood city": ["United States", "California"], "foster city": ["United States", "California"], "los angeles": ["United States", "California"],
  "san diego": ["United States", "California"], "costa mesa": ["United States", "California"], "san carlos": ["United States", "California"],
  "boston": ["United States", "Massachusetts"], "cambridge, ma": ["United States", "Massachusetts"], "somerville": ["United States", "Massachusetts"],
  "waltham": ["United States", "Massachusetts"], "new york": ["United States", "New York"], "nyc": ["United States", "New York"],
  "seattle": ["United States", "Washington"], "bellevue": ["United States", "Washington"], "pittsburgh": ["United States", "Pennsylvania"],
  "austin": ["United States", "Texas"], "houston": ["United States", "Texas"], "dallas": ["United States", "Texas"], "atlanta": ["United States", "Georgia"],
  "denver": ["United States", "Colorado"], "boulder": ["United States", "Colorado"], "chicago": ["United States", "Illinois"], "ann arbor": ["United States", "Michigan"],
  "detroit": ["United States", "Michigan"], "phoenix": ["United States", "Arizona"], "washington, dc": ["United States", "District of Columbia"],
  "london": ["United Kingdom"], "cambridge, uk": ["United Kingdom"], "oxford": ["United Kingdom"], "zurich": ["Switzerland"], "zürich": ["Switzerland"],
  "munich": ["Germany"], "berlin": ["Germany"], "paris": ["France"], "toronto": ["Canada"], "montreal": ["Canada"], "vancouver": ["Canada"],
  "tokyo": ["Japan"], "seoul": ["South Korea"], "singapore": ["Singapore"], "tel aviv": ["Israel"], "barcelona": ["Spain"], "amsterdam": ["Netherlands"],
  "bangalore": ["India"], "bengaluru": ["India"],
};
const COUNTRIES: Record<string, string> = {
  "united states": "United States", "usa": "United States", "u.s.": "United States", "us": "United States", "united kingdom": "United Kingdom",
  "uk": "United Kingdom", "england": "United Kingdom", "canada": "Canada", "switzerland": "Switzerland", "germany": "Germany", "france": "France",
  "spain": "Spain", "italy": "Italy", "netherlands": "Netherlands", "poland": "Poland", "israel": "Israel", "india": "India", "japan": "Japan",
  "china": "China", "south korea": "South Korea", "korea": "South Korea", "taiwan": "Taiwan", "singapore": "Singapore", "australia": "Australia",
  "mexico": "Mexico", "ireland": "Ireland", "sweden": "Sweden", "denmark": "Denmark", "austria": "Austria", "belgium": "Belgium", "portugal": "Portugal",
};

/**
 * Turns a free-text ATS location ("Boston (Somerville); San Carlos, CA", "Zurich, Switzerland")
 * into filterable regions: each place's country, its US state when known, and "Remote".
 */
export function locationRegions(location: string | null | undefined, remote?: boolean | null): string[] {
  const regions = new Set<string>();
  if (remote || /\bremote\b/i.test(location ?? "")) regions.add("Remote");
  for (const raw of (location ?? "").split(/;|\||\s\/\s|\s+or\s+|\n/i)) {
    const place = raw.replace(/\(.*?\)/g, " ").replace(/\b(remote|hybrid|on-?site)\b/gi, " ").replace(/\s+/g, " ").trim();
    if (!place) continue;
    const lower = place.toLowerCase();
    const parts = place.split(",").map((part) => part.replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "")).filter(Boolean);
    let country: string | undefined;
    let state: string | undefined;
    for (const part of parts) {
      const upper = part.toUpperCase();
      if (US_STATES[upper] && part.length === 2) { state = US_STATES[upper]; country = "United States"; }
      else if (STATE_NAMES.has(part)) { state = part; country = "United States"; }
      else if (COUNTRIES[part.toLowerCase()]) country = country ?? COUNTRIES[part.toLowerCase()];
    }
    if (!country) {
      const city = Object.keys(CITY_REGIONS).find((name) => lower.includes(name));
      if (city) [country, state] = CITY_REGIONS[city];
    }
    if (country) regions.add(country);
    if (state) regions.add(state);
  }
  return [...regions];
}

/** A job is "new" when it was posted recently and you haven't triaged it yet. */
export function isNewRole(job: Pick<RoleJob, "id" | "postedDaysAgo">, marks: Marks): boolean {
  return job.postedDaysAgo !== null && job.postedDaysAgo <= NEW_WITHIN_DAYS && !marks[job.id];
}

/**
 * Applies every rail filter. `skip` leaves one facet out so the rail can show
 * how many roles each option of that facet would return.
 */
export function matchesRoleFilters(job: RoleJob, filters: RoleFilters, marks: Marks, skip?: FilterFacet): boolean {
  // Some boards never publish a date; those roles only show at the widest window.
  if (skip !== "age" && (job.postedDaysAgo ?? (filters.maxAge >= MAX_AGE_DAYS ? 0 : Number.POSITIVE_INFINITY)) > filters.maxAge) return false;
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
  if (skip !== "fits" && filters.fits.length && !filters.fits.includes(fitOf(job))) return false;
  if (skip !== "locations" && filters.locations.length) {
    const regions = locationRegions(job.location, job.remote);
    if (!filters.locations.some((region) => regions.includes(region))) return false;
  }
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

export type GroupBy = "match" | "day" | "company";

/** Best match first: the worker's rank_score (judge grade, then embedding score); unscored roles by date. */
export function sortByMatch<T extends Pick<RoleJob, "rankScore" | "postedDaysAgo" | "company" | "title">>(jobs: T[]): T[] {
  const score = (job: T) => job.rankScore ?? 5;
  return [...jobs].sort((a, b) =>
    score(b) - score(a)
    || (a.postedDaysAgo ?? Number.POSITIVE_INFINITY) - (b.postedDaysAgo ?? Number.POSITIVE_INFINITY)
    || a.company.localeCompare(b.company)
    || a.title.localeCompare(b.title));
}

export const MATCH_BUCKETS: { key: string; label: string }[] = [
  { key: "4", label: "Top match · 4/4" },
  { key: "3", label: "Strong · 3/4" },
  { key: "2", label: "Maybe · 2/4" },
  { key: "1", label: "Weak · 1/4" },
  { key: "0", label: "Not a fit · 0/4" },
  { key: "unjudged", label: "Not graded yet" },
  { key: "filtered", label: "Removed by the embedding filter" },
];

export function matchBucket(job: Pick<RoleJob, "relevanceStage" | "judgeScore">): string {
  if (job.relevanceStage === "embedding_filtered") return "filtered";
  return job.judgeScore === null || job.judgeScore === undefined ? "unjudged" : String(job.judgeScore);
}

export function matchLabel(job: Pick<RoleJob, "relevanceStage" | "judgeScore">): string | null {
  if (job.relevanceStage === "embedding_filtered") return "Filtered";
  return job.judgeScore === null || job.judgeScore === undefined ? null : `${job.judgeScore}/4`;
}
export type RoleGroup<T> = { key: string; label: string; jobs: T[] };

/** Groups already-sorted jobs. Day groups keep date order; company groups put the largest first. */
export function groupRoles<T extends Pick<RoleJob, "postedDaysAgo" | "company" | "relevanceStage" | "judgeScore">>(jobs: T[], by: GroupBy): RoleGroup<T>[] {
  if (by === "match") {
    return MATCH_BUCKETS
      .map(({ key, label }) => ({ key, label, jobs: jobs.filter((job) => matchBucket(job) === key) }))
      .filter((group) => group.jobs.length > 0);
  }
  const groups = new Map<string, RoleGroup<T>>();
  for (const job of jobs) {
    const key = by === "day" ? (job.postedDaysAgo == null ? "unknown" : String(Math.max(0, job.postedDaysAgo))) : job.company;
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

/**
 * Next/previous id for keyboard navigation; starts at the first row when nothing is selected.
 * `lastIndex` is where `current` last sat, so stepping after it leaves the list (e.g. hidden)
 * continues from that spot instead of jumping back to the top.
 */
export function stepSelection(ids: string[], current: string | null, delta: 1 | -1, lastIndex = -1): string | null {
  if (!ids.length) return null;
  const index = current ? ids.indexOf(current) : -1;
  if (index === -1 && current && lastIndex >= 0) return ids[Math.min(ids.length - 1, Math.max(0, delta === 1 ? lastIndex : lastIndex - 1))];
  if (index === -1) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, index + delta))];
}

const DAY_MS = 86_400_000;

/**
 * Age in days as of `now`, not as of the scan: the stored value goes stale when the
 * worker hasn't run for a while. Uses the posting date when there is one, otherwise
 * ages the stored value by the time since the scan.
 */
export function currentDaysAgo(postedAt: string | null, storedDaysAgo: number | null, scannedAt: string | null, now = Date.now()): number | null {
  const posted = postedAt ? Date.parse(postedAt) : Number.NaN;
  if (!Number.isNaN(posted)) return Math.max(0, Math.floor((now - posted) / DAY_MS));
  if (storedDaysAgo == null) return null;
  const scanned = scannedAt ? Date.parse(scannedAt) : Number.NaN;
  const sinceScan = Number.isNaN(scanned) ? 0 : Math.max(0, Math.floor((now - scanned) / DAY_MS));
  return Math.max(0, storedDaysAgo) + sinceScan;
}
