"use client";

import { LoaderCircle, Radar } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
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
import { accessDeniedMessage, signUpSuccessMessage } from "@/lib/access";

type Job = RoleJob;

type Run = {
  id: string;
  generated_at: string;
  source_count: number;
  fetched_count: number;
  matched_count: number;
};

export function Dashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [accessAllowed, setAccessAllowed] = useState<boolean | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [jobsData, setJobsData] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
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
      const { data: latest, error: runError } = await supabase
        .from("role_radar_runs")
        .select("*")
        .order("generated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (runError) throw runError;

      setRun(latest);
      if (!latest) {
        setJobsData([]);
        return;
      }

      const { data: rows, error: jobsError } = await supabase
        .from("role_radar_jobs")
        .select("*")
        .eq("last_seen_run_id", latest.id)
        .order("posted_days_ago", { ascending: true })
        .order("title");
      if (jobsError) throw jobsError;

      setJobsData(
        (rows ?? []).map((job) => ({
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
          postedDaysAgo: job.posted_days_ago,
          url: job.url,
          description: job.description,
        })),
      );
    } catch {
      setError("Your account is signed in, but it has not been granted Role Radar access yet.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    async function setSessionAccess(nextSession: Session | null) {
      setSession(nextSession);
      if (!nextSession) {
        setAccessAllowed(null);
        return;
      }
      const { data } = await supabase.rpc("role_radar_access_allowed");
      setAccessAllowed(data === true);
    }
    supabase.auth.getSession().then(async ({ data }) => {
      await setSessionAccess(data.session);
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => { void setSessionAccess(nextSession); });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session && accessAllowed === true) void loadPipeline();
  }, [accessAllowed, loadPipeline, session]);

  function showJobsFor(filter: JobFilter) {
    setJobFilter(filter);
    setTab("roles");
  }

  function editCompany(company: Company) {
    setEditRequest({ company, nonce: Date.now() });
  }

  async function authenticate(event: FormEvent) {
    event.preventDefault();
    setAuthBusy(true);
    setError("");
    const result = isSignUp
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (result.error) setError(result.error.message);
    else if (isSignUp) setError(signUpSuccessMessage(Boolean(result.data.session)));
    setAuthBusy(false);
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

      const deadline = Date.now() + 15 * 60_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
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
      throw new Error("The scan did not finish within 15 minutes. Confirm your local worker is running.");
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
            <h1 id="auth-title">{isSignUp ? "Create your account" : "Welcome back"}</h1>
            <p>Role Radar is available to approved accounts only.</p>
          </div>
          <form className="auth-form" onSubmit={authenticate}>
            <label>Email address<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="you@example.com" /></label>
            <label>Password<input required type="password" minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={isSignUp ? "new-password" : "current-password"} placeholder="At least 6 characters" /></label>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={authBusy}>{authBusy ? <><LoaderCircle className="spin" size={16} />Working…</> : isSignUp ? "Create account" : "Sign in"}</button>
          </form>
          <button className="text-button" onClick={() => { setIsSignUp(!isSignUp); setError(""); }}>
            {isSignUp ? "Already have an account? Sign in" : "New here? Create your approved account"}
          </button>
        </section>
      </main>
    );
  }

  if (accessAllowed === null) return <main className="auth-page"><LoaderCircle className="spin" /></main>;

  if (!accessAllowed) {
    return <main className="auth-page"><section className="auth-card"><div className="brand auth-brand"><span className="brand-mark"><Radar size={19} /></span><span>Role Radar</span></div><h1>Access restricted</h1><p className="auth-error">{accessDeniedMessage(session.user.email || "This account")}</p><button className="text-button" onClick={() => void supabase.auth.signOut()}>Sign out</button></section></main>;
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
        onSignOut={() => void supabase.auth.signOut()}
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
