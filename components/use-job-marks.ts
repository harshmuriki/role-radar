"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { MarkStatus, Marks } from "@/lib/roles";

/**
 * Saved / applied / hidden marks for the signed-in account, stored in
 * role_radar_job_marks. Updates are optimistic; if the table is unavailable the
 * marks still work for this visit and `syncError` explains why they won't persist.
 */
export function useJobMarks(userId: string | null) {
  const [marks, setMarks] = useState<Marks>({});
  const [syncError, setSyncError] = useState("");
  const marksRef = useRef<Marks>({});
  useEffect(() => { marksRef.current = marks; }, [marks]);

  useEffect(() => {
    if (!userId) { setMarks({}); return; }
    let cancelled = false;
    void (async () => {
      // Page past PostgREST's 1000-row cap; marks accumulate over time.
      const data: { job_id: string; status: string }[] = [];
      let error = null;
      for (let from = 0; ; from += 1000) {
        const page = await supabase.from("role_radar_job_marks").select("job_id, status").eq("user_id", userId).order("job_id").range(from, from + 999);
        if (page.error) { error = page.error; break; }
        data.push(...(page.data ?? []));
        if ((page.data ?? []).length < 1000) break;
      }
      if (cancelled) return;
      if (error) { setSyncError("Saved, applied and hidden marks can't be stored yet, so they'll reset when you reload."); return; }
      setSyncError("");
      setMarks(Object.fromEntries((data ?? []).map((row) => [row.job_id as string, row.status as MarkStatus])));
    })();
    return () => { cancelled = true; };
  }, [userId]);

  /** Sets a mark, or clears it when `status` matches the current mark or is null. */
  const toggleMark = useCallback(async (jobId: string, status: MarkStatus | null) => {
    if (!userId) return;
    const next: MarkStatus | null = marksRef.current[jobId] === status ? null : status;
    const copy = { ...marksRef.current };
    if (next) copy[jobId] = next; else delete copy[jobId];
    marksRef.current = copy;
    setMarks(copy);
    const { error } = next
      ? await supabase.from("role_radar_job_marks").upsert({ user_id: userId, job_id: jobId, status: next, updated_at: new Date().toISOString() }, { onConflict: "user_id,job_id" })
      : await supabase.from("role_radar_job_marks").delete().eq("user_id", userId).eq("job_id", jobId);
    if (error) setSyncError("That change couldn't be saved, so it will reset when you reload.");
  }, [userId]);

  return { marks, toggleMark, syncError };
}
