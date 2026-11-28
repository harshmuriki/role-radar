"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, CircleAlert, CircleCheck, CircleDashed, Clock, LoaderCircle, Pencil, Search, TestTube2, Trash2 } from "lucide-react";
import type { CompaniesState } from "@/components/use-companies";
import {
  buildSourceRows,
  filterSourceRows,
  relativeTime,
  summarizeSources,
  type Company,
  type JobFilter,
  type SourceJob,
  type SourceRow,
  type SourceView,
} from "@/lib/sources";

type Props = {
  state: CompaniesState;
  jobs: SourceJob[];
  onFilterJobs: (filter: JobFilter) => void;
  onEdit: (company: Company) => void;
};

const VIEWS: { value: SourceView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "zero", label: "No matches" },
  { value: "failing", label: "Failing" },
];

export function SourcesTable({ state, jobs, onFilterJobs, onEdit }: Props) {
  const { companies, tests, busy, error, notice, runTest, removeCompany } = state;
  const [query, setQuery] = useState("");
  const [view, setView] = useState<SourceView>("all");

  const rows = useMemo(() => buildSourceRows(companies, jobs, tests), [companies, jobs, tests]);
  const summary = useMemo(() => summarizeSources(rows), [rows]);
  const visible = useMemo(() => filterSourceRows(rows, query, view), [rows, query, view]);

  return (
    <>
      <div className="sources-summary" aria-label="Sources summary">
        <SummaryItem label="Sources" value={summary.total} />
        <SummaryItem label="No matches" value={summary.zeroMatch} tone={summary.zeroMatch ? "warn" : undefined} onClick={() => setView("zero")} />
        <SummaryItem label="Failing tests" value={summary.failing} tone={summary.failing ? "bad" : undefined} onClick={() => setView("failing")} />
        <div className="summary-keywords">
          <span>Top keywords</span>
          <div>
            {summary.topKeywords.length
              ? summary.topKeywords.map(({ keyword, count }) => (
                  <button key={keyword} className="chip chip-include" onClick={() => onFilterJobs({ kind: "keyword", value: keyword })} title={`Show roles with “${keyword}” in the title`}>
                    {keyword}<em>{count}</em>
                  </button>
                ))
              : <span className="muted">None yet</span>}
          </div>
        </div>
      </div>

      <div className="sources-toolbar">
        <label className="search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search sources, URLs, keywords" aria-label="Search sources" /></label>
        <div className="segmented" role="group" aria-label="Filter sources">
          {VIEWS.map((option) => (
            <button key={option.value} className={view === option.value ? "active" : ""} aria-pressed={view === option.value} onClick={() => setView(option.value)}>{option.label}</button>
          ))}
        </div>
      </div>

      {error && <p className="company-error sources-message" role="alert">{error}</p>}
      {notice && !error && <p className="company-notice sources-message" role="status">{notice}</p>}

      {visible.length ? (
        <div className="table-wrap">
          <table className="sources-table">
            <thead>
              <tr><th>Company</th><th>ATS</th><th>Include</th><th>Exclude</th><th>Location</th><th>Window</th><th>Matches</th><th>Health</th><th aria-label="Actions" /></tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <SourceRowView key={row.company.id} row={row} busy={busy} onFilterJobs={onFilterJobs} onEdit={onEdit} onTest={() => void runTest(row.company)} onRemove={() => { if (window.confirm(`Stop tracking ${row.company.name}?`)) void removeCompany(row.company.id); }} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          <Search size={30} />
          <h3>{rows.length ? "No sources match" : "No sources yet"}</h3>
          <p>{rows.length ? "Try another search or switch back to All." : "Add a careers site from the panel on the left."}</p>
        </div>
      )}
    </>
  );
}

function SourceRowView({ row, busy, onFilterJobs, onEdit, onTest, onRemove }: {
  row: SourceRow;
  busy: boolean;
  onFilterJobs: (filter: JobFilter) => void;
  onEdit: (company: Company) => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const { company } = row;
  return (
    <tr>
      <td>
        <a className="job-title" href={company.careers_url} target="_blank" rel="noreferrer">{company.name}<ArrowUpRight size={13} className="inline-icon" /></a>
        <span className="job-meta source-url" title={company.careers_url}>{hostOf(company.careers_url)}</span>
      </td>
      <td>
        {row.ats ? <span className={row.ats.override ? "ats-tag override" : "ats-tag"} title={row.ats.override ? `Override: ${row.ats.label}${company.ats_slug ? ` / ${company.ats_slug}` : ""}` : "Detected from the last scan"}>{row.ats.label}{row.ats.override && <em>override</em>}</span> : <span className="muted">Auto</span>}
      </td>
      <td><Chips items={row.include} empty="All roles" kind="include" onClick={(value) => onFilterJobs({ kind: "keyword", value })} /></td>
      <td><Chips items={row.exclude} empty="—" kind="exclude" /></td>
      <td>
        <Chips items={row.locations} empty="Anywhere" kind="location" onClick={(value) => onFilterJobs({ kind: "location", value })} />
        {row.workplace !== "Any" && <span className="remote-tag">{row.workplace}</span>}
      </td>
      <td><span className="window-cell"><Clock size={13} />{company.posted_within_days}d</span></td>
      <td>
        <button className={row.matches ? "match-count" : "match-count zero"} onClick={() => onFilterJobs({ kind: "company", value: company.name })} disabled={!row.matches} title={row.matches ? `Show ${company.name} roles` : "No roles matched in the last scan"}>{row.matches}</button>
      </td>
      <td><Health row={row} /></td>
      <td>
        <div className="company-actions">
          <button className="edit-company" aria-label={`Test ${company.name}`} title="Test source" onClick={onTest} disabled={busy}>{busy ? <LoaderCircle size={14} className="spin" /> : <TestTube2 size={14} />}</button>
          <button className="edit-company" aria-label={`Edit ${company.name}`} title="Edit filters" onClick={() => onEdit(company)} disabled={busy}><Pencil size={14} /></button>
          <button className="delete-company" aria-label={`Remove ${company.name}`} title="Remove source" onClick={onRemove} disabled={busy}><Trash2 size={14} /></button>
        </div>
      </td>
    </tr>
  );
}

function Chips({ items, empty, kind, onClick }: { items: string[]; empty: string; kind: "include" | "exclude" | "location"; onClick?: (value: string) => void }) {
  if (!items.length) return <span className="muted">{empty}</span>;
  return (
    <div className="chips">
      {items.map((item) => onClick
        ? <button key={item} className={`chip chip-${kind}`} onClick={() => onClick(item)} title={kind === "location" ? `Show roles in “${item}”` : `Show roles with “${item}” in the title`}>{item}</button>
        : <span key={item} className={`chip chip-${kind}`}>{item}</span>)}
    </div>
  );
}

function Health({ row }: { row: SourceRow }) {
  const test = row.lastTest;
  if (row.health === "untested" || !test) return <span className="health untested"><CircleDashed size={14} />Not tested</span>;
  if (row.health === "queued") return <span className="health queued"><LoaderCircle size={14} className="spin" />Testing…</span>;
  const when = relativeTime(test.tested_at ?? test.requested_at);
  if (row.health === "failed") return <span className="health failed" title={test.error ?? undefined}><CircleAlert size={14} />Failed<small>{when}</small></span>;
  return <span className="health passed"><CircleCheck size={14} />{test.fetched_count ?? 0} jobs<small>{when}</small></span>;
}

function SummaryItem({ label, value, tone, onClick }: { label: string; value: number; tone?: "warn" | "bad"; onClick?: () => void }) {
  const body = <><span>{label}</span><strong>{value}</strong></>;
  return onClick
    ? <button className={`summary-item ${tone ?? ""}`} onClick={onClick}>{body}</button>
    : <div className="summary-item">{body}</div>;
}

function hostOf(url: string) {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; }
}
