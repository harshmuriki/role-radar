"use client";

import { LoaderCircle, LogOut, Radar, RefreshCw } from "lucide-react";

export type AppTab = "roles" | "sources";

type Props = {
  tab: AppTab;
  onTab: (tab: AppTab) => void;
  rolesCount: number | null;
  sourcesCount: number;
  scanState: "idle" | "current" | "busy";
  scanLabel: string;
  onScan: () => void;
  email: string;
  onSignOut: () => void;
};

export function AppBar({ tab, onTab, rolesCount, sourcesCount, scanState, scanLabel, onScan, email, onSignOut }: Props) {
  return (
    <header className="bar">
      <div className="bar-in">
        <div className="brand"><Radar size={20} /><span>Role Radar</span></div>
        <nav className="app-tabs" role="tablist" aria-label="Views">
          <button role="tab" aria-selected={tab === "roles"} onClick={() => onTab("roles")}>Roles <span className="n">{rolesCount ?? ""}</span></button>
          <button role="tab" aria-selected={tab === "sources"} onClick={() => onTab("sources")}>Sources <span className="n">{sourcesCount}</span></button>
        </nav>
        <div className="scan">
          <span className={scanState === "busy" ? "dot busy" : scanState === "current" ? "dot" : "dot idle"} />
          <span className="when" title={scanLabel}>{scanLabel}</span>
          <button className="bar-button" onClick={onScan} disabled={scanState === "busy"} aria-label={scanState === "busy" ? "Scan running" : "Run scan now"}>{scanState === "busy" ? <><LoaderCircle className="spin" size={13} /><span className="label">Running…</span></> : <><RefreshCw size={13} /><span className="label">Run scan now</span></>}</button>
        </div>
        <div className="account">
          <span className="account-email">{email}</span>
          <button onClick={onSignOut} aria-label="Sign out"><LogOut size={14} /><span className="label">Sign out</span></button>
        </div>
      </div>
    </header>
  );
}
