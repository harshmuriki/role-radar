# Graph Report - role-radar-pocket-id-oidc  (2026-11-27)

## Corpus Check
- 55 files · ~22,282 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 288 nodes · 386 edges · 29 communities (18 shown, 11 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 1 edges (avg confidence: 0.5)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `2128b0ae`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- generate_jobs.py
- dashboard.tsx
- compilerOptions
- What You Must Do When Invoked
- send_daily_digest.py
- package.json
- Run a Role Radar local worker
- FakeQuery
- devDependencies
- graphify reference: extra exports and benchmark
- graphify reference: query, path, explain
- grant_access.py
- test_shared_workspace.py
- graphify reference: add a URL and watch a folder
- graphify reference: commit hook and native CLAUDE.md integration
- graphify reference: incremental update and cluster-only
- layout.tsx
- graphify reference: GitHub clone and cross-repo merge
- graphify reference: transcribe video and audio
- CompanyUniquenessMigrationTests
- AGENTS.md
- extraction-spec.md
- next.config.ts
- next-env.d.ts
- worker.py
- WorkerState
- CLAUDE.md
- add-worker.sh

## God Nodes (most connected - your core abstractions)
1. `compilerOptions` - 17 edges
2. `main()` - 13 edges
3. `What You Must Do When Invoked` - 12 edges
4. `process_queued_scans()` - 11 edges
5. `WorkerState` - 11 edges
6. `main()` - 10 edges
7. `FakeQuery` - 10 edges
8. `main()` - 10 edges
9. `/graphify` - 10 edges
10. `worker_user_id()` - 9 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `load_local_env()`  [EXTRACTED]
  send_daily_digest.py → generate_jobs.py
- `main()` --calls--> `worker_user_id()`  [EXTRACTED]
  send_daily_digest.py → generate_jobs.py
- `main()` --calls--> `worker_user_id()`  [EXTRACTED]
  worker.py → generate_jobs.py
- `WorkerHealthTests` --uses--> `WorkerState`  [INFERRED]
  tests/test_worker_health.py → worker.py
- `Dashboard()` --calls--> `accessDeniedMessage()`  [EXTRACTED]
  components/dashboard.tsx → lib/access.ts

## Import Cycles
- None detected.

## Communities (29 total, 11 thin omitted)

### Community 0 - "generate_jobs.py"
Cohesion: 0.16
Nodes (24): age_in_days(), as_list(), contains_all(), contains_any(), find_auth_user(), job_matches(), load_companies(), load_supabase_companies() (+16 more)

### Community 1 - "dashboard.tsx"
Cohesion: 0.11
Nodes (15): Company, CompanyManager(), Filters, join(), Dashboard(), formatDate(), formatPosted(), Job (+7 more)

### Community 2 - "compilerOptions"
Cohesion: 0.07
Nodes (27): dom, dom.iterable, esnext, next-env.d.ts, .next/types/**/*.ts, node_modules, **/*.ts, **/*.tsx (+19 more)

### Community 3 - "What You Must Do When Invoked"
Cohesion: 0.08
Nodes (24): For /graphify add and --watch, For /graphify query, For the commit hook and native CLAUDE.md integration, For --update and --cluster-only, /graphify, Honesty Rules, Interpreter guard for subcommands, Part A - Structural extraction for code files (+16 more)

### Community 4 - "send_daily_digest.py"
Cohesion: 0.26
Nodes (18): datetime, build_bodies(), build_subject(), digest_jobs(), env_required(), format_posted(), job_location(), load_jobs() (+10 more)

### Community 5 - "package.json"
Cohesion: 0.10
Nodes (20): lucide-react, next, dependencies, lucide-react, next, react, react-dom, @supabase/supabase-js (+12 more)

### Community 6 - "Run a Role Radar local worker"
Cohesion: 0.11
Nodes (16): 1. Get the code, 2. Create local secrets, 3. Start the always-on worker, 4. Check or stop it, 5. Configure and schedule the daily email, Add another account, Run a full scan manually, Run a Role Radar local worker (+8 more)

### Community 8 - "devDependencies"
Cohesion: 0.18
Nodes (11): devDependencies, @types/node, @types/react, @types/react-dom, typescript, vitest, @types/node, @types/react (+3 more)

### Community 9 - "graphify reference: extra exports and benchmark"
Cohesion: 0.22
Nodes (8): graphify reference: extra exports and benchmark, Step 6b - Wiki (only if --wiki flag), Step 7 - Neo4j export (only if --neo4j or --neo4j-push flag), Step 7a - FalkorDB export (only if --falkordb or --falkordb-push flag), Step 7b - SVG export (only if --svg flag), Step 7c - GraphML export (only if --graphml flag), Step 7d - MCP server (only if --mcp flag), Step 8 - Token reduction benchmark (only if total_words > 5000)

### Community 10 - "graphify reference: query, path, explain"
Cohesion: 0.33
Nodes (5): For /graphify explain, For /graphify path, graphify reference: query, path, explain, Step 0 — Constrained query expansion (REQUIRED before traversal), Step 1 — Traversal

### Community 11 - "grant_access.py"
Cohesion: 0.50
Nodes (4): load_local_env(), main(), Manage who may use the private Role Radar dashboard. Access is keyed by email…, Load the ignored local .env file without adding another dependency.

### Community 13 - "graphify reference: add a URL and watch a folder"
Cohesion: 0.50
Nodes (3): For /graphify add, For --watch, graphify reference: add a URL and watch a folder

### Community 14 - "graphify reference: commit hook and native CLAUDE.md integration"
Cohesion: 0.50
Nodes (3): For git commit hook, For native CLAUDE.md integration, graphify reference: commit hook and native CLAUDE.md integration

### Community 15 - "graphify reference: incremental update and cluster-only"
Cohesion: 0.50
Nodes (3): For --cluster-only, For --update (incremental re-extraction), graphify reference: incremental update and cluster-only

### Community 25 - "worker.py"
Cohesion: 0.13
Nodes (20): claim_scan_request(), fail_interrupted_scans(), load_local_env(), process_queued_scans(), process_queued_tests(), Client, Run source tests queued by this worker's account only. Returns how many ran., Atomically move one queued request to running; False if another worker already… (+12 more)

### Community 26 - "WorkerState"
Cohesion: 0.33
Nodes (3): WorkerHealthTests, Shared, thread-safe status reported by the health endpoint., WorkerState

### Community 27 - "CLAUDE.md"
Cohesion: 0.40
Nodes (3): Architecture, Commands, Knowledge graph (from AGENTS.md)

## Knowledge Gaps
- **108 isolated node(s):** `metadata`, `Filters`, `Company`, `Job`, `Run` (+103 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `FakeQuery` connect `FakeQuery` to `worker.py`?**
  _High betweenness centrality (0.018) - this node is a cross-community bridge._
- **Why does `WorkerState` connect `WorkerState` to `worker.py`?**
  _High betweenness centrality (0.014) - this node is a cross-community bridge._
- **Why does `process_queued_scans()` connect `worker.py` to `generate_jobs.py`?**
  _High betweenness centrality (0.012) - this node is a cross-community bridge._
- **What connects `metadata`, `Filters`, `Company` to the rest of the system?**
  _108 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `dashboard.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.11375661375661375 - nodes in this community are weakly interconnected._
- **Should `compilerOptions` be split into smaller, more focused modules?**
  _Cohesion score 0.07142857142857142 - nodes in this community are weakly interconnected._
- **Should `What You Must Do When Invoked` be split into smaller, more focused modules?**
  _Cohesion score 0.08 - nodes in this community are weakly interconnected._