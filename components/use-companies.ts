"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { testResultMessage } from "@/lib/company-test";
import type { Company, CompanyTestRow } from "@/lib/sources";

/** Company sources, their latest test results, and the shared test/remove actions. */
export function useCompanies(enabled: boolean) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [tests, setTests] = useState<CompanyTestRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadTests = useCallback(async () => {
    const { data } = await supabase
      .from("role_radar_company_tests")
      .select("company_id, status, fetched_count, error, requested_at, tested_at")
      .order("requested_at", { ascending: false })
      .limit(500);
    setTests((data ?? []) as CompanyTestRow[]);
  }, []);

  const reload = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from("role_radar_companies")
      .select("id, name, careers_url, ats_type, ats_slug, posted_within_days, role_filters")
      .eq("active", true)
      .order("created_at");
    if (loadError) setError("Could not load your company list.");
    else setCompanies(data ?? []);
    await loadTests();
  }, [loadTests]);

  useEffect(() => {
    if (enabled) { void reload(); return; }
    // Signed out or switching accounts: never keep showing the previous account's sources.
    setCompanies([]); setTests([]); setError(""); setNotice("");
  }, [enabled, reload]);

  async function removeCompany(id: string) {
    setBusy(true);
    setError("");
    const { error: deleteError } = await supabase.from("role_radar_companies").delete().eq("id", id);
    setBusy(false);
    if (deleteError) { setError(deleteError.message); return; }
    await reload();
  }

  async function runTest(company: Company) {
    setBusy(true);
    setError("");
    setNotice(`Testing ${company.name} now…`);
    try {
      const { data: startedTest, error: startError } = await supabase
        .from("role_radar_company_tests")
        .insert({ company_id: company.id })
        .select("id")
        .single();
      if (startError || !startedTest) throw new Error(startError?.message || "Could not start the test.");
      await loadTests();

      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
        const { data: test, error: pollError } = await supabase
          .from("role_radar_company_tests")
          .select("status, fetched_count, error")
          .eq("id", startedTest.id)
          .single();
        if (pollError) throw new Error(pollError.message);
        if (test?.status === "passed" || test?.status === "failed") {
          setNotice(test.status === "passed" ? testResultMessage(company.name, test) : "");
          if (test.status === "failed") setError(testResultMessage(company.name, test));
          return;
        }
      }
      // The worker runs tests between scans, so a running scan delays them.
      const { data: running } = await supabase.from("role_radar_scan_requests").select("id").eq("status", "running").limit(1);
      setError(running?.length
        ? `Test for ${company.name} is queued behind the scan that is running now; it will finish after the scan.`
        : `Test request for ${company.name} did not finish within 90 seconds. Confirm your local worker is running.`);
    } catch (testError) {
      setNotice("");
      setError(testError instanceof Error ? testError.message : "Could not run the test.");
    } finally {
      setBusy(false);
      await loadTests();
    }
  }

  return { companies, tests, busy, setBusy, error, setError, notice, reload, removeCompany, runTest };
}

export type CompaniesState = ReturnType<typeof useCompanies>;
