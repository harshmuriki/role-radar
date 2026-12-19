"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, LoaderCircle, Radar, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { fitOf, type FitView, locationRegions,
  DEFAULT_ROLE_FILTERS,
  ROLE_TYPES,
  classifyRole,
  companyHue,
  countBy,
  descriptionParagraphs,
  groupRoles,
  initials,
  matchLabel,
  sortByMatch,
  isNewRole,
  matchesRoleFilters,
  postedLabel,
  roleType,
  shortLocation,
  sortRoles,
  stepSelection,
  type GroupBy,
  type MarkStatus,
  type Marks,
  type RoleFilters,
  type RoleJob,
  type StatusView,
  type Workplace,
} from "@/lib/roles";
import { jobMatchesFilter, type JobFilter } from "@/lib/sources";

type Props = {
  jobs: RoleJob[];
  loading: boolean;
  marks: Marks;
  onMark: (jobId: string, status: MarkStatus) => void;
  syncError: string;
  drill: JobFilter | null;
  onClearDrill: () => void;
  onRefresh: () => void;
};

const AGES: { value: number; label: string }[] = [{ value: 7, label: "7d" }, { value: 30, label: "30d" }, { value: 60, label: "60d" }, { value: 90, label: "90d" }];
const WORKPLACES: { value: Workplace; label: string }[] = [{ value: "any", label: "Any" }, { value: "remote", label: "Remote" }, { value: "onsite", label: "On-site" }];
const STATUSES: { value: StatusView; label: string }[] = [
  { value: "active", label: "Active" }, { value: "new", label: "New (≤3 days)" }, { value: "saved", label: "Saved" }, { value: "applied", label: "Applied" }, { value: "hidden", label: "Hidden" },
];
const FITS: { value: FitView; label: string }[] = [{ value: "yes", label: "Good fit" }, { value: "no", label: "Not a fit" }, { value: "unrated", label: "Not rated yet" }];
const GROUPS: { value: GroupBy; label: string }[] = [{ value: "match", label: "Best match" }, { value: "day", label: "By day" }, { value: "company", label: "By company" }];
const PREFS_KEY = "role-radar:roles-view";
// Bumped when defaults change in a way saved preferences should pick up (v2: rank by match, show every fit).
const PREFS_VERSION = 2;

type Prefs = { filters: RoleFilters; groupBy: GroupBy; version?: number };

function loadPrefs(): Prefs {
  const fallback: Prefs = { filters: DEFAULT_ROLE_FILTERS, groupBy: "match" };
  try {
    const stored = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
    if (!stored) return fallback;
    const filters = { ...DEFAULT_ROLE_FILTERS, ...stored.filters, query: "" };
    if (!Array.isArray(filters.types)) filters.types = DEFAULT_ROLE_FILTERS.types;
    if (!Array.isArray(filters.companies)) filters.companies = [];
    if (!STATUSES.some(({ value }) => value === filters.status)) filters.status = DEFAULT_ROLE_FILTERS.status;
    // Older saved preferences used 1/3/7/14-day windows; snap them onto the current choices.
    if (!AGES.some((age) => age.value === filters.maxAge)) filters.maxAge = DEFAULT_ROLE_FILTERS.maxAge;
    if (!Array.isArray(filters.locations)) filters.locations = [];
    if (!Array.isArray(filters.fits) || stored.version !== PREFS_VERSION) filters.fits = DEFAULT_ROLE_FILTERS.fits;
    if (stored.version !== PREFS_VERSION) return { filters, groupBy: "match" };
    return { filters, groupBy: stored.groupBy === "company" || stored.groupBy === "day" ? stored.groupBy : "match" };
  } catch {
    return fallback;
  }
}

const DRILL_LABEL: Record<JobFilter["kind"], string> = { company: "Company", keyword: "Title contains", location: "Location contains" };

export function RolesWorkbench({ jobs, loading, marks, onMark, syncError, drill, onClearDrill, onRefresh }: Props) {
  const [filters, setFilters] = useState<RoleFilters>(DEFAULT_ROLE_FILTERS);
  const [groupBy, setGroupBy] = useState<GroupBy>("match");
  const [companyQuery, setCompanyQuery] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const prefs = loadPrefs();
    setFilters(prefs.filters);
    setGroupBy(prefs.groupBy);
    setPrefsReady(true);
  }, []);

  useEffect(() => {
    // Drill-down overrides are temporary: never persist them over the user's saved filters.
    if (!prefsReady || drill) return;
    try { window.localStorage.setItem(PREFS_KEY, JSON.stringify({ filters: { ...filters, query: "" }, groupBy, version: PREFS_VERSION })); } catch { /* preferences are a convenience */ }
  }, [filters, groupBy, prefsReady, drill]);

  // A drill-down from the Sources tab should show every matching role, so clear rail filters that could hide them.
  // Clearing the drill restores the saved filters.
  const hadDrill = useRef(false);
  useEffect(() => {
    if (drill) setFilters((current) => ({ ...current, query: "", types: [], companies: [], locations: [], fits: [], status: "active", maxAge: 90 }));
    else if (hadDrill.current) setFilters(loadPrefs().filters);
    hadDrill.current = Boolean(drill);
  }, [drill]);

  const update = (patch: Partial<RoleFilters>) => setFilters((current) => ({ ...current, ...patch }));
  const toggleIn = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

  const scoped = useMemo(() => jobs.filter((job) => jobMatchesFilter(job, drill)), [jobs, drill]);
  const visible = useMemo(() => {
    const kept = scoped.filter((job) => matchesRoleFilters(job, filters, marks));
    return groupBy === "match" ? sortByMatch(kept) : sortRoles(kept);
  }, [scoped, filters, marks, groupBy]);
  const groups = useMemo(() => groupRoles(visible, groupBy), [visible, groupBy]);
  const orderedIds = useMemo(() => groups.flatMap((group) => group.jobs.map((job) => job.id)), [groups]);
  const selected = useMemo(() => jobs.find((job) => job.id === selectedId) ?? null, [jobs, selectedId]);

  const statusCounts = useMemo(() => {
    const base = scoped.filter((job) => matchesRoleFilters(job, filters, marks, "status"));
    return Object.fromEntries(STATUSES.map(({ value }) => [value, base.filter((job) => matchesRoleFilters(job, { ...filters, status: value }, marks)).length])) as Record<StatusView, number>;
  }, [scoped, filters, marks]);
  const fitCounts = useMemo(() => countBy(scoped.filter((job) => matchesRoleFilters(job, filters, marks, "fits")), (job) => fitOf(job)), [scoped, filters, marks]);
  const typeCounts = useMemo(() => countBy(scoped.filter((job) => matchesRoleFilters(job, filters, marks, "types")), (job) => classifyRole(job)), [scoped, filters, marks]);
  const companyCounts = useMemo(() => countBy(scoped.filter((job) => matchesRoleFilters(job, filters, marks, "companies")), (job) => job.company), [scoped, filters, marks]);
  const companyNames = useMemo(() => {
    const needle = companyQuery.trim().toLowerCase();
    return [...new Set(jobs.map((job) => job.company))]
      .filter((name) => name.toLowerCase().includes(needle))
      .sort((a, b) => Number(filters.companies.includes(b)) - Number(filters.companies.includes(a)) || (companyCounts.get(b) ?? 0) - (companyCounts.get(a) ?? 0) || a.localeCompare(b));
  }, [jobs, companyQuery, companyCounts, filters.companies]);
  const locationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const job of scoped.filter((item) => matchesRoleFilters(item, filters, marks, "locations"))) {
      for (const region of locationRegions(job.location, job.remote)) counts.set(region, (counts.get(region) ?? 0) + 1);
    }
    return counts;
  }, [scoped, filters, marks]);
  const locationNames = useMemo(() => {
    const needle = locationQuery.trim().toLowerCase();
    const all = new Set<string>(filters.locations);
    for (const job of jobs) for (const region of locationRegions(job.location, job.remote)) all.add(region);
    return [...all]
      .filter((name) => name.toLowerCase().includes(needle))
      .sort((a, b) => Number(filters.locations.includes(b)) - Number(filters.locations.includes(a)) || (locationCounts.get(b) ?? 0) - (locationCounts.get(a) ?? 0) || a.localeCompare(b));
  }, [jobs, locationQuery, locationCounts, filters.locations]);

  const lastIndex = useRef(-1);
  useEffect(() => {
    const index = selectedId ? orderedIds.indexOf(selectedId) : -1;
    if (index !== -1) lastIndex.current = index;
  }, [orderedIds, selectedId]);

  // Keep a role selected on wide screens so the detail pane is never empty when roles exist.
  useEffect(() => {
    if (selectedId && orderedIds.includes(selectedId)) return;
    if (selectedId && selected && marks[selectedId]) return; // just triaged out of view: keep showing it
    setSelectedId(orderedIds[0] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderedIds]);

  function select(id: string | null, scroll = false) {
    setSelectedId(id);
    if (!id) return;
    setDetailOpen(true);
    if (scroll) listRef.current?.querySelector<HTMLElement>(`[data-role-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  }

  const keyState = useRef({ orderedIds, selectedId, selected, onMark });
  keyState.current = { orderedIds, selectedId, selected, onMark };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable='true']")) {
        if (event.key === "Escape") (target as HTMLElement).blur();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const { orderedIds: ids, selectedId: current, selected: job, onMark: mark } = keyState.current;
      if (event.key === "j" || event.key === "ArrowDown") { event.preventDefault(); select(stepSelection(ids, current, 1, lastIndex.current), true); }
      else if (event.key === "k" || event.key === "ArrowUp") { event.preventDefault(); select(stepSelection(ids, current, -1, lastIndex.current), true); }
      else if (job && event.key === "s") mark(job.id, "saved");
      else if (job && event.key === "a") mark(job.id, "applied");
      else if (job && event.key === "h") mark(job.id, "hidden");
      else if (job && event.key === "o") document.getElementById("open-posting")?.click();
      else if (event.key === "/") { event.preventDefault(); setRailOpen(true); searchRef.current?.focus(); }
      else if (event.key === "Escape") { setDetailOpen(false); setRailOpen(false); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const typesActive = filters.types.length > 0 && filters.types.length < ROLE_TYPES.length;
  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (drill) activeChips.push({ key: "drill", label: `${DRILL_LABEL[drill.kind]}: ${drill.value}`, clear: onClearDrill });
  if (typesActive) activeChips.push({ key: "types", label: `Type: ${filters.types.map((id) => roleType(id).name).join(", ")}`, clear: () => update({ types: [] }) });
  const fitsActive = filters.fits.length > 0 && filters.fits.length < FITS.length;
  if (fitsActive) activeChips.push({ key: "fits", label: `Fit: ${filters.fits.map((f) => FITS.find((x) => x.value === f)?.label).join(", ")}`, clear: () => update({ fits: [] }) });
  for (const region of filters.locations) activeChips.push({ key: `loc-${region}`, label: `Location: ${region}`, clear: () => update({ locations: filters.locations.filter((r) => r !== region) }) });
  for (const company of filters.companies) activeChips.push({ key: `co-${company}`, label: `Company: ${company}`, clear: () => update({ companies: filters.companies.filter((c) => c !== company) }) });
  if (filters.query) activeChips.push({ key: "q", label: `Search: ${filters.query}`, clear: () => update({ query: "" }) });

  return (
    <div className="bench">
      <aside className={railOpen ? "rail open" : "rail"} aria-label="Filters">
        <div className="rail-head"><span>Filters</span><button className="ghost-icon" onClick={() => setRailOpen(false)} aria-label="Close filters"><X size={16} /></button></div>
        <label className="search rail-search"><Search size={15} /><input id="roles-search" ref={searchRef} value={filters.query} onChange={(event) => update({ query: event.target.value })} placeholder="Title, company, location" aria-label="Search roles" /></label>

        <section><h3>Posted within</h3><Segmented items={AGES} value={filters.maxAge} onChange={(maxAge) => update({ maxAge })} label="Posted within" /></section>
        <section><h3>Workplace</h3><Segmented items={WORKPLACES} value={filters.workplace} onChange={(workplace) => update({ workplace })} label="Workplace" /></section>

        <section>
          <h3>Status</h3>
          <div className="opts" role="radiogroup" aria-label="Status">
            {STATUSES.map(({ value, label }) => (
              <button key={value} className="opt" role="radio" aria-checked={filters.status === value} onClick={() => update({ status: value })}>
                <span className="box round" /><span className="lbl">{label}</span><span className="ct">{statusCounts[value]}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Research fit <button className="linkish" onClick={() => update({ fits: [] })}>All</button></h3>
          <div className="opts">
            {FITS.map(({ value, label }) => (
              <button key={value} className="opt" aria-pressed={filters.fits.includes(value)} onClick={() => update({ fits: toggleIn(filters.fits, value) })}>
                <span className="box" /><span className={`swatch fit-${value}`} /><span className="lbl">{label}</span><span className="ct">{fitCounts.get(value) ?? 0}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Role type <button className="linkish" onClick={() => update({ types: [] })}>All</button></h3>
          <div className="opts">
            {ROLE_TYPES.map((type) => (
              <button key={type.id} className="opt" aria-pressed={filters.types.includes(type.id)} onClick={() => update({ types: toggleIn(filters.types, type.id) })}>
                <span className="box" /><span className="swatch" style={{ background: type.color }} /><span className="lbl">{type.name}</span><span className="ct">{typeCounts.get(type.id) ?? 0}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Location {filters.locations.length > 0 && <button className="linkish" onClick={() => update({ locations: [] })}>Clear</button>}</h3>
          <label className="search rail-search"><input value={locationQuery} onChange={(event) => setLocationQuery(event.target.value)} placeholder="Filter locations" aria-label="Filter locations" /></label>
          <div className="opts company-opts">
            {locationNames.length ? locationNames.map((name) => (
              <button key={name} className="opt" aria-pressed={filters.locations.includes(name)} onClick={() => update({ locations: toggleIn(filters.locations, name) })}>
                <span className="box" /><span className="lbl">{name}</span><span className="ct">{locationCounts.get(name) ?? 0}</span>
              </button>
            )) : <p className="muted">No locations match.</p>}
          </div>
        </section>

        <section>
          <h3>Companies {filters.companies.length > 0 && <button className="linkish" onClick={() => update({ companies: [] })}>Clear</button>}</h3>
          <label className="search rail-search"><input value={companyQuery} onChange={(event) => setCompanyQuery(event.target.value)} placeholder="Filter companies" aria-label="Filter companies" /></label>
          <div className="opts company-opts">
            {companyNames.length ? companyNames.map((name) => (
              <button key={name} className="opt" aria-pressed={filters.companies.includes(name)} onClick={() => update({ companies: toggleIn(filters.companies, name) })}>
                <span className="box" /><span className="lbl">{name}</span><span className="ct">{companyCounts.get(name) ?? 0}</span>
              </button>
            )) : <p className="muted">No companies match.</p>}
          </div>
        </section>
      </aside>
      {railOpen && <button className="scrim" aria-label="Close filters" onClick={() => setRailOpen(false)} />}

      <section className="role-list" ref={listRef} aria-label="Roles">
        <div className="list-head">
          <button className="filters-button" onClick={() => setRailOpen(true)}><SlidersHorizontal size={14} />Filters</button>
          <div className="list-title">
            <h1>{loading ? "Loading roles…" : `${visible.length} ${visible.length === 1 ? "role" : "roles"}`}</h1>
            {!loading && <p>from {new Set(visible.map((job) => job.company)).size} companies · {jobs.length} in your latest scan</p>}
          </div>
          <div className="list-actions">
            <Segmented items={GROUPS} value={groupBy} onChange={setGroupBy} label="Group roles" />
            <button className="ghost-icon bordered" onClick={onRefresh} disabled={loading} aria-label="Reload roles"><RefreshCw size={15} className={loading ? "spin" : ""} /></button>
          </div>
          {activeChips.length > 0 && (
            <div className="active-chips">
              {activeChips.map((chip) => <button key={chip.key} className="filter-chip" onClick={chip.clear}>{chip.label}<X size={12} /></button>)}
            </div>
          )}
          {syncError && <p className="sync-note" role="status">{syncError}</p>}
        </div>

        {loading ? (
          <div className="empty-state"><LoaderCircle className="spin" /><p>Loading your latest scan…</p></div>
        ) : !jobs.length ? (
          <div className="empty-state"><Radar size={30} /><h3>No roles in your latest scan</h3><p>Run a scan, or widen the posting window on your sources.</p></div>
        ) : !visible.length ? (
          <div className="empty-state"><Search size={30} /><h3>No roles match these filters</h3><p>Widen the posting window or add more role types.</p></div>
        ) : groups.map((group) => (
          <section className="role-group" key={group.key}>
            <h2>{group.label} <em>{group.jobs.length}</em></h2>
            {group.jobs.map((job) => (
              <RoleRow key={job.id} job={job} mark={marks[job.id]} isNew={isNewRole(job, marks)} selected={job.id === selectedId} showAge={groupBy !== "day"} onSelect={() => select(job.id)} />
            ))}
          </section>
        ))}
      </section>

      <aside className={detailOpen ? "detail open" : "detail"} aria-label="Role details">
        {selected ? <RoleDetail job={selected} mark={marks[selected.id]} onMark={onMark} onBack={() => setDetailOpen(false)} /> : (
          <div className="empty-state"><h3>Pick a role</h3><p>Click a role, or press <kbd>j</kbd> and <kbd>k</kbd> to move through the list.</p></div>
        )}
      </aside>
    </div>
  );
}

function Segmented<T extends string | number>({ items, value, onChange, label }: { items: { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {items.map((item) => <button key={String(item.value)} aria-pressed={item.value === value} onClick={() => onChange(item.value)}>{item.label}</button>)}
    </div>
  );
}

function Monogram({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`monogram ${size}`} style={{ background: `hsl(${companyHue(name)} 38% 38%)` }} aria-hidden="true">{initials(name)}</span>;
}

function TypePill({ job, full = false }: { job: RoleJob; full?: boolean }) {
  const type = roleType(classifyRole(job));
  return <span className="pill type" style={{ boxShadow: `inset 3px 0 0 ${type.color}` }}>{full ? type.name : type.short}</span>;
}

function RoleRow({ job, mark, isNew, selected, showAge, onSelect }: { job: RoleJob; mark?: MarkStatus; isNew: boolean; selected: boolean; showAge: boolean; onSelect: () => void }) {
  return (
    <button className={mark === "hidden" ? "role-row is-hidden" : "role-row"} data-role-id={job.id} aria-current={selected} onClick={onSelect}>
      <span className={isNew ? "new-dot" : "new-dot off"} title={isNew ? "New" : undefined} />
      <Monogram name={job.company} />
      <span className="role-main">
        <span className="role-title">{job.title}</span>
        <span className="role-meta"><b>{job.company}</b> · {shortLocation(job.location)}{job.department ? ` · ${job.department}` : ""}</span>
      </span>
      <span className="role-side">
        <MatchPill job={job} />
        {mark === "saved" && <span className="pill saved">Saved</span>}
        {mark === "applied" && <span className="pill applied">Applied</span>}
        {job.remote && <span className="pill remote">Remote</span>}
        <TypePill job={job} />
        {showAge && <span className="age">{postedLabel(job.postedDaysAgo)}</span>}
      </span>
    </button>
  );
}

function MatchPill({ job, fallbackToFit = false }: { job: RoleJob; fallbackToFit?: boolean }) {
  const label = matchLabel(job);
  if (label) {
    const good = (job.judgeScore ?? -1) >= 3;
    return <span className={good ? "pill fit" : "pill nofit"} title={job.judgeReason ?? undefined}>{label}</span>;
  }
  if (fallbackToFit && job.fit) return <span className={job.fit === "yes" ? "pill fit" : "pill nofit"}>{job.fit === "yes" ? "Good fit" : "Not a fit"}</span>;
  return null;
}

function RoleDetail({ job, mark, onMark, onBack }: { job: RoleJob; mark?: MarkStatus; onMark: (jobId: string, status: MarkStatus) => void; onBack: () => void }) {
  const paragraphs = useMemo(() => descriptionParagraphs(job.description), [job.description]);
  return (
    <div className="detail-inner">
      <button className="back-button" onClick={onBack}><ArrowLeft size={15} />Back to roles</button>
      <div className="detail-company"><Monogram name={job.company} size="lg" /><span><b>{job.company}</b><br />{postedLabel(job.postedDaysAgo)}</span></div>
      <h2>{job.title}</h2>
      <div className="detail-actions">
        <a id="open-posting" className="action primary" href={/^https?:\/\//i.test(job.url) ? job.url : undefined} target="_blank" rel="noreferrer">Open posting<ArrowUpRight size={15} /></a>
        <button className="action" aria-pressed={mark === "saved"} onClick={() => onMark(job.id, "saved")}>{mark === "saved" ? "Saved" : "Save"}<kbd>s</kbd></button>
        <button className="action" aria-pressed={mark === "applied"} onClick={() => onMark(job.id, "applied")}>{mark === "applied" ? "Applied" : "Mark applied"}<kbd>a</kbd></button>
        <button className="action" aria-pressed={mark === "hidden"} onClick={() => onMark(job.id, "hidden")}>{mark === "hidden" ? "Hidden" : "Hide"}<kbd>h</kbd></button>
      </div>
      <dl className="facts">
        <dt>Location</dt><dd>{job.location || "Not listed"}{job.remote && <span className="pill remote">Remote</span>}</dd>
        {job.department && <><dt>Team</dt><dd>{job.department}</dd></>}
        {job.employmentType && <><dt>Type</dt><dd>{job.employmentType}</dd></>}
        {(job.relevanceStage || job.fit) && <><dt>Match</dt><dd><MatchPill job={job} fallbackToFit />{(job.judgeReason ?? job.fitReason) && <span className="fit-reason">{job.judgeReason ?? job.fitReason}</span>}{typeof job.embeddingScore === "number" && <span className="fit-reason">Embedding score {job.embeddingScore.toFixed(3)}{job.relevanceStage === "embedding_filtered" ? " (below the filter threshold, so the LLM didn't grade it)" : ""}</span>}</dd></>}
        <dt>Role type</dt><dd><TypePill job={job} full /></dd>
        <dt>Source</dt><dd>{job.ats}</dd>
      </dl>
      <p className="detail-label">From the posting</p>
      <div className="description">
        {paragraphs.length ? paragraphs.map((paragraph, index) => <p key={index} className={paragraph.startsWith("• ") ? "bullet" : undefined}>{paragraph}</p>) : <p className="muted">This listing didn&apos;t include a description. Open the posting to read it.</p>}
      </div>
      <div className="key-hints"><span><kbd>j</kbd>/<kbd>k</kbd> next / previous</span><span><kbd>o</kbd> open posting</span><span><kbd>/</kbd> search</span></div>
    </div>
  );
}
