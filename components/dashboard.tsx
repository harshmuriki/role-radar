"use client";

import { LoaderCircle, Radar } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { AppBar, type AppTab } from "@/components/app-bar";
import { CompanyManager, type EditRequest } from "@/components/company-manager";
import { RolesWorkbench } from "@/components/roles-workbench";
import { SourcesTable } from "@/components/sources-table";
import { useCompanies } from "@/components/use-companies";
import { useJobMarks } from "@/components/use-job-marks";
import type { RoleJob } from "@/lib/roles";
import type { Company, JobFilter } from "@/lib/sources";
import { scanStatusMessage, type ScanRequestResult } from "@/lib/scan-request";
import { accessDeniedMessage, pocketIdLogoutUrl } from "@/lib/access";
import { currentDaysAgo } from "@/lib/roles";

type Job = RoleJob;

type Run = {
  id: string;
  generated_at: string;
  source_count: number;
  fetched_count: number;
  matched_count: number;
  completed_at: string | null;
};

const PAGE_SIZE = 1000;

export function Dashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [accessAllowed, setAccessAllowed] = useState<boolean | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [jobsData, setJobsData] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanMessage, setScanMessage] = useState("");
  const [tab, setTab] = useState<AppTab>("roles");
  const [jobFilter, setJobFilter] = useState<JobFilter | null>(null);
  const [editRequest, setEditRequest] = useState<EditRequest>(null);
  const companiesState = useCompanies(Boolean(session && accessAllowed));
  const { marks, toggleMark, syncError } = useJobMarks(session && accessAllowed ? session.user.id : null);

  const loadPipeline = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // Show the newest finished scan. A scan still publishing has some jobs moved to its
      // run already, so include newer unfinished runs too; together they're never partial.
      const { data: recent, error: runError } = await supabase
        .from("role_radar_runs")
        .select("*")
        .order("generated_at", { ascending: false })
        .limit(10);
      if (runError) throw runError;
      const runs = (recent ?? []) as Run[];
      const doneIndex = runs.findIndex((item) => item.completed_at);
      const latest = doneIndex === -1 ? runs[0] ?? null : runs[doneIndex];
      const runIds = doneIndex === -1 ? runs.map((item) => item.id) : runs.slice(0, doneIndex + 1).map((item) => item.id);

      setRun(latest);
      if (!latest) {
        setJobsData([]);
        return;
      }

      // PostgREST caps each response (max-rows 1000), so page through the scan.
      const rows: Record<string, any>[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data: page, error: jobsError } = await supabase
          .from("role_radar_jobs")
          .select("*")
          .in("last_seen_run_id", runIds)
          .order("posted_days_ago", { ascending: true })
          .order("title")
          .order("id")
          .range(from, from + PAGE_SIZE - 1);
        if (jobsError) throw jobsError;
        rows.push(...(page ?? []));
        if (!page || page.length < PAGE_SIZE) break;
      }

      setJobsData(
        rows.map((job) => ({
          id: job.id,
          title: job.title,
          company: job.company,
          ats: job.ats,
          location: job.location,
          remote: job.remote,
          employmentType: job.employment_type,
          department: job.department,
          postedAt: job.posted_at,
          postedText: job.posted_text,
          postedDaysAgo: currentDaysAgo(job.posted_at, job.posted_days_ago, latest.generated_at),
          url: job.url,
          description: job.description,
          fit: job.fit ?? null,
          fitReason: job.fit_reason ?? null,
          relevanceStage: job.relevance_stage ?? null,
          embeddingScore: job.embedding_score ?? null,
          judgeScore: job.judge_score ?? null,
          judgeReason: job.judge_reason ?? null,
          rankScore: job.rank_score ?? null,
        })),
      );
    } catch (loadError) {
      const message = loadError && typeof loadError === "object" && "message" in loadError ? String(loadError.message) : "";
      setError(/permission denied|row-level security|42501/i.test(message) || !message
        ? "Your account is signed in, but it has not been granted Role Radar access yet."
        : `Could not load roles: ${message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Supabase re-emits SIGNED_IN with a new session object on every tab refocus; only
    // re-check access (and reload) when the signed-in user actually changes.
    let checkedUserId: string | null = null;
    async function setSessionAccess(nextSession: Session | null) {
      setSession(nextSession);
      const nextUserId = nextSession?.user.id ?? null;
      if (nextUserId === checkedUserId) return;
      // Signed out or a different account: drop everything from the previous one first.
      checkedUserId = nextUserId;
      setAccessAllowed(null);
      setRun(null);
      setJobsData([]);
      setJobFilter(null);
      setScanMessage("");
      setError("");
      if (!nextUserId) return;
      // Claims this account's allowlist entry on first sign-in, then reports access.
      const { data, error: accessError } = await supabase.rpc("role_radar_claim_access");
      if (checkedUserId !== nextUserId) return; // a newer session change won the race
      if (accessError) {
        checkedUserId = null;
        setError(`Could not check access: ${accessError.message}`);
        return;
      }
      setAccessAllowed(data === true);
    }
    supabase.auth.getSession().then(async ({ data }) => {
      await setSessionAccess(data.session);
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => { void setSessionAccess(nextSession); });
    return () => listener.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  const userRef = useRef(userId);
  userRef.current = userId;
  useEffect(() => {
    if (userId && accessAllowed === true) void loadPipeline();
  }, [accessAllowed, loadPipeline, userId]);

  function showJobsFor(filter: JobFilter) {
    setJobFilter(filter);
    setTab("roles");
  }

  function editCompany(company: Company) {
    setEditRequest({ company, nonce: Date.now() });
  }

  async function signOut() {
    await supabase.auth.signOut();
    // Also end the Pocket ID session (shared by every Pocket ID app). Pocket ID v2 only honours
    // post_logout_redirect_uri with an id_token_hint, which Supabase doesn't expose, so the
    // user ends on Pocket ID's login page.
    window.location.assign(pocketIdLogoutUrl(window.location.origin));
  }

  async function signInWithPocketId() {
    setAuthBusy(true);
    setError("");
    try {
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider: "custom:pocket-id",
        options: { redirectTo: window.location.origin },
      });
      if (authError) setError(authError.message);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Could not sign in with Pocket ID.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function runScanNow() {
    setScanBusy(true);
    setError("");
    setScanMessage("Sending scan request to your local worker…");
    try {
      const { data: request, error: requestError } = await supabase
        .from("role_radar_scan_requests")
        .insert({})
        .select("id")
        .single();
      if (requestError || !request) throw new Error(requestError?.message || "Could not start the scan.");

      // Worker allows a scan up to SCAN_TIMEOUT_SECONDS (30 min); wait a little longer than that.
      const deadline = Date.now() + 35 * 60_000;
      const startedBy = userRef.current;
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
        if (userRef.current !== startedBy) return; // signed out or switched account: stop polling
        const { data: current, error: pollError } = await supabase
          .from("role_radar_scan_requests")
          .select("status, error")
          .eq("id", request.id)
          .single();
        if (pollError) throw new Error(pollError.message);
        const scan = current as ScanRequestResult | null;
        if (scan?.status === "completed") {
          setScanMessage(scanStatusMessage(scan));
          await loadPipeline();
          return;
        }
        if (scan?.status === "failed") throw new Error(scanStatusMessage(scan));
        setScanMessage(scan ? scanStatusMessage(scan) : "Running your scan now…");
      }
      throw new Error("The scan did not finish within 35 minutes. Confirm your local worker is running.");
    } catch (scanError) {
      setScanMessage("");
      setError(scanError instanceof Error ? scanError.message : "Could not run the scan.");
    } finally {
      setScanBusy(false);
    }
  }

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-orb auth-orb-one" />
        <div className="auth-orb auth-orb-two" />
        <section className="auth-card" aria-labelledby="auth-title">
          <div className="brand auth-brand"><span className="brand-mark"><Radar size={19} /></span><span>Role Radar</span></div>
          <div className="auth-copy">
            <p className="eyebrow">Private job intelligence</p>
            <h1 id="auth-title">Welcome back</h1>
            <p>Role Radar is available to approved accounts only.</p>
          </div>
          <div className="auth-form">
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="primary-button" type="button" onClick={() => void signInWithPocketId()} disabled={authBusy}>
              {authBusy ? <><LoaderCircle className="spin" size={16} />Working…</> : "Continue with Pocket ID"}
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (accessAllowed === null) return <main className="auth-page"><LoaderCircle className="spin" /></main>;

  if (!accessAllowed) {
    return <main className="auth-page"><section className="auth-card"><div className="brand auth-brand"><span className="brand-mark"><Radar size={19} /></span><span>Role Radar</span></div><h1>Access restricted</h1><p className="auth-error">{accessDeniedMessage(session.user.email || "This account")}</p><button className="text-button" onClick={() => void signOut()}>Sign out</button></section></main>;
  }

  const scanLabel = scanBusy ? (scanMessage || "Scan in progress…") : scanMessage || (run ? `Updated ${formatDate(run.generated_at)}` : "No scan yet");

  return (
    <main className="app-shell">
      <AppBar
        tab={tab}
        onTab={setTab}
        rolesCount={loading ? null : jobsData.length}
        sourcesCount={companiesState.companies.length}
        scanState={scanBusy ? "busy" : run ? "current" : "idle"}
        scanLabel={scanLabel}
        onScan={() => void runScanNow()}
        email={session.user.email ?? ""}
        onSignOut={() => void signOut()}
      />

      {error && <p className="banner" role="alert">{error}</p>}

      {tab === "roles" ? (
        <RolesWorkbench
          jobs={jobsData}
          loading={loading}
          marks={marks}
          onMark={(jobId, status) => void toggleMark(jobId, status)}
          syncError={syncError}
          drill={jobFilter}
          onClearDrill={() => setJobFilter(null)}
          onRefresh={() => void loadPipeline()}
        />
      ) : (
        <div className="sources-page">
          <div className="sources-layout">
            <CompanyManager state={companiesState} editRequest={editRequest} />
            <section className="results-panel" aria-labelledby="sources-heading">
              <div className="results-heading">
                <h2 id="sources-heading">Tracked companies</h2>
                <p>Careers links, keywords, posting windows and the health of each source.</p>
              </div>
              <SourcesTable state={companiesState} jobs={jobsData} onFilterJobs={showJobsFor} onEdit={editCompany} />
            </section>
          </div>
        </div>
      )}
    </main>
  );
}

function formatDate(date: string) { return new Date(date).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }
