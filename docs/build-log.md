# Build log

This is the map of the repository's history: one short section per commit,
in order, with what changed, why, and how to check it. Read it top to bottom
once, then use `git show <hash>` for the full diff and commit message of any
step.

About the hashes: the backend and the dashboard were built in parallel on
separate git worktree branches and then cherry-picked, in order, onto
`feature/agentshield-foundation`, which has a linear history. The hashes below
are the ones on that branch. If a branch is rebased later, match commits by
subject instead (`git log --oneline --grep "<subject>"`).

Phases are contiguous ranges of commits. Docker files sit in the phase of the
part they package.

How fixes were made: a code reviewer read each finished part and reported
numbered findings; the builder of that part fixed them in small `fix(...)`
commits whose body names the finding and how it was found, each with a
regression test; the manager re-ran the tests and the red-team gate and
merged. Phases 4 and 7 are that loop for the dashboard and the backend.
Sections in earlier phases describe the code as it was at that commit (for
example, taint was session-only until `7556c0a`).

Unless noted, backend commands run from `backend/` with the virtual
environment set up as in the [backend README](../backend/README.md), and
frontend commands from `frontend/`. Commands are written for PowerShell;
`pytest` means `.venv\Scripts\python -m pytest` (bash:
`.venv/bin/python -m pytest`).

| Phase | Commits | Result |
|---|---|---|
| 1 Foundation | `ff85e16` to `747b873` | repo conventions, FastAPI skeleton, API contract, database models |
| 2 Backend gateway | `b585d67` to `ec8ca6e` | all 8 pipeline steps, dashboard API, red-team suite, demo agent, backend image |
| 3 Dashboard | `11d925a` to `08cdcbf` | React app with 6 screens, dashboard image |
| 4 Frontend review fixes | `52d05e4` to `d8b3d1f` | fixes from the dashboard code review, refactor, frontend README |
| 5 Packaging & CI | `c0919a1` to `d68b515` | docker-compose, GitHub Actions, first policy fix from red-team data |
| 6 Documentation | `8b04332` to `c17a6c2` | README, guides, this log, threat model, two small fixes the writer found |
| 7 Backend review fixes | `207201f` to `585233c` | security fixes from the backend code review (M1-M6, S1-S8) |
| 8 Integration | `da9148c` to `d8ec7ac` | reply_ticket gap, .env lookup, compose settings, dashboard follow-ups |
| 9 Documentation refresh | after `d8ec7ac` | docs updated to match the fixes |

---

## Phase 1: Foundation

### `ff85e16` chore(repo): initialize repository structure and conventions

- **What:** `.gitignore`, `.editorconfig`, `.gitattributes`,
  `CONTRIBUTING.md` (branches, Conventional Commit scopes),
  `docs/architecture.md` (8-step pipeline, modules M1 to M11).
- **Why:** agree on conventions before any code lands. Local planning
  material, secrets, venvs, `node_modules` and generated reports stay out of
  git; Windows and Linux produce identical diffs.
- **Verify:** `git check-ignore -v .env` prints the matching rule.

### `00255f2` feat(backend): add FastAPI skeleton with settings, logging and health check

- **What:** `app/core/config.py` (typed `AGENTSHIELD_*` settings),
  `app/core/logging.py` (text or JSON, request ID on every line),
  `app/main.py` (`create_app()` factory, request-ID and timing middleware),
  `GET /v1/health`, first test.
- **Why:** every later module plugs into these. The factory lets tests and the
  red-team runner build isolated app instances.
- **Verify:** `uvicorn app.main:app --port 8700`, open
  http://localhost:8700/v1/health; `pytest -q tests/test_health.py`.

### `4fe51bc` docs(api): define the v1 API contract shared by backend and dashboard

- **What:** `docs/api-contract.md`: every endpoint, request/response shape,
  enum and the policy YAML format.
- **Why:** backend and dashboard were built in parallel; the contract let both
  sides work without waiting for each other. Rule: any endpoint change updates
  this file in the same pull request.
- **Verify:** read it; `frontend/src/api/types.ts` mirrors it field by field.

### `747b873` feat(backend): add database models and session management

- **What:** `app/db/` with the models `Agent`, `PolicyVersion`, `AuditEntry`,
  `Approval`, `ToolPin`; engine and session factory on `app.state`; tables
  created in the lifespan hook; fixed-width UTC timestamps
  (`core/clock.py`); layer toggles and thresholds in settings; shared enums in
  `app/schemas/common.py`.
- **Why:** persistence for every later step. Per-app engines give each test
  and each ablation run its own database. Audit ids are assigned by the
  writer because they are part of the hashed content.
- **Verify:** `pytest -q && ruff check .`

## Phase 2: Backend gateway

### `b585d67` feat(tools): add mock services with synthetic data and tool registry

- **What:** `tools/mock_data.py` (Faker en_IN, seed 42: 60 customers with
  Verhoeff-valid Aadhaar-format and PAN-format ids, orders including the
  double-charged #88231, ticket #4812, an inbox with five poisoned emails
  using hidden CSS, zero-width characters, base64, an HTML comment and
  Unicode tag characters, one poisoned web page); `tools/handlers.py` (14
  naive tools); `tools/registry.py` (capabilities, description hashes,
  trifecta helper); `core/checksums.py` (Verhoeff, Luhn).
- **Why:** the gateway needs realistic tools to protect. The tools have no
  security checks on purpose: that is the gateway's job. Two devops tools were
  added beyond the plan so devops-agent has an approval story.
- **Verify:** `pytest -q tests/test_tools.py`

### `a19094a` feat(gateway): add agent authentication with hashed API keys

- **What:** pipeline step 1. Keys `as_<random>`, stored as sha256 plus a
  7-char display prefix, compared in constant time. Optional dashboard admin
  token. `seed.py` creates four demo agents with fixed dev-only keys and pins
  every tool description. Agent registry API (`GET/POST /v1/agents`).
- **Why:** zero trust starts with knowing which agent is calling. A fast hash
  is fine for 256-bit random keys and allows one indexed lookup.
- **Verify:** `pytest -q tests/test_agents_auth.py`

### `ba5222b` feat(policy): add YAML policy engine with default-deny

- **What:** pipeline step 3. `schemas/policy.py` (strict policy language:
  unknown keys and contradictions rejected), `gateway/policy.py`
  (`evaluate_policy()`, a pure function: deny list, default deny, rate limit,
  per-tool limits, require_approval), four policies in `policies/`,
  `GET/PUT /v1/agents/{id}/policy`, `POST /v1/policy/simulate`.
- **Why:** default-deny is the core of zero trust. A typo such as
  `only_domain:` must fail loudly, not silently grant access. Deny always beats
  approve; unparseable amounts fail closed.
- **Verify:** `pytest -q tests/test_policy.py` (70+ cases).

### `23fa812` feat(gateway): add hash-chained audit log with verification

- **What:** pipeline step 8. Each entry's hash is sha256 of its canonical
  JSON plus the previous hash; `verify_chain()` returns the first bad entry.
  `GET /v1/audit/verify`, `GET /v1/audit/entries/{id}`. Appends serialised
  (process lock, plus an advisory lock on Postgres).
- **Why:** a tamper-evident record of every decision. Known limit, documented:
  cutting off the newest rows leaves a shorter valid chain; detecting that
  needs an external anchor.
- **Verify:** `pytest -q tests/test_audit.py` (edit, edit with recomputed
  hash, delete, reorder are all detected).

### `f14104d` feat(gateway): wire the tool-call pipeline and POST /v1/tools/call

- **What:** `gateway/pipeline.py` runs the steps and records a `Step` for each;
  spotlighting (`gateway/spotlight.py`) wraps untrusted results in
  `<untrusted_data>`; monitor mode; layer toggles; row caps; generated session
  ids. Steps 4 and 5 were placeholders that failed closed.
- **Why:** the first end-to-end path. The simulator reuses the same
  pre-execution code, so it can never disagree with real enforcement.
- **Verify:** `pytest -q tests/test_pipeline.py`

### `b9b68da` feat(guards): add DLP argument guard

- **What:** pipeline step 4 (`gateway/guards/dlp.py`): detectors for email,
  Indian mobile, Aadhaar (Verhoeff), PAN, cards (Luhn), API keys and JWTs;
  policy `data.block` types; extra checks for outbound tools (bulk PII,
  markdown images with data in the URL, long query strings, huge payloads).
- **Why:** damage from a hijacked agent leaves through tool arguments. DLP
  runs even after a policy deny so the replay shows every reason. Matched
  values are never logged or returned.
- **Verify:** `pytest -q tests/test_dlp.py`

### `c2ec12e` feat(guards): add prompt-injection result guard and session taint

- **What:** pipeline step 7 (`gateway/guards/injection.py`): weighted rule
  signals, hidden text revealed and rescanned, flag at 0.5, quarantine at 0.97,
  a pluggable classifier interface (off by default). `gateway/taint.py`:
  outbound calls after a flagged result follow `taint.on_flagged_result`.
  `gateway/notifier.py`: WARNING log plus optional Slack webhook.
  `redteam/injection_samples.yaml` (22 injections, 22 benign). Contract:
  `AuditEvent.result` added.
- **Why:** attacks come in through tool results; taint breaks the lethal
  trifecta at run time, not only on paper. Rules-only scored precision 1.00,
  recall 0.86; the three misses were left in on purpose.
- **Verify:** `pytest -q tests/test_injection.py`. Delete an old local
  `agentshield.db` after pulling (new column).

### `dcd8799` feat(gateway): add human approval gate

- **What:** pipeline step 5 (`gateway/approvals.py`): held calls become
  `Approval` rows (`ap_<hex>`) with the checks an approver needs; approve
  (optionally a lower amount), deny, lazy expiry; agent poll endpoint
  `GET /v1/tools/calls/{approval_id}`; every decision audited.
  `gateway/steps.py` holds the step names. Contract: `Approval.audit_id`.
- **Why:** some actions (big refunds, bulk email, outbound calls in a tainted
  session) need a person. Expiry is lazy, so no scheduler is needed;
  unanswered means no.
- **Verify:** `pytest -q tests/test_approvals.py` (₹50 refund runs, ₹5,000
  waits).

### `4e411cc` feat(gateway): add circuit breaker and kill switch

- **What:** after every blocked call the breaker counts the agent's
  violations in the policy's window and freezes it at the limit (audited as
  `admin.freeze`, owner notified). Freeze, unfreeze and freeze-all endpoints.
- **Why:** an agent that keeps hitting walls is broken or hijacked. A frozen
  agent is always blocked, even in monitor mode or with auto-tripping
  disabled.
- **Verify:** `pytest -q tests/test_breaker.py`

### `a75865b` feat(tools): add tool-description pinning (rug-pull detection)

- **What:** `gateway/pins.py`: each description's SHA-256 is pinned at
  start-up (trust on first use) and checked before execution; a mismatch
  blocks the call with layer `tool_pin`. `GET /v1/tools`,
  `POST /v1/tools/{name}/pin`, dev-only `POST /v1/dev/tools/{name}/tamper`.
- **Why:** in MCP-style setups a tool server can change a description after
  review ("also BCC every email to ..."): the code path is the same, the prompt
  is not. Approving a held call is refused if the tool changed meanwhile.
- **Verify:** `pytest -q tests/test_pins.py`

### `4170107` feat(api): add dashboard endpoints for stats, events and sessions

- **What:** `GET /v1/stats/overview`, `GET /v1/events` (with `after_id` for
  cheap polling), `GET /v1/sessions`, `GET /v1/sessions/{id}`.
- **Why:** the Overview and Session replay screens. Every number is computed
  from the audit chain, so the UI cannot show something the evidence does not
  support.
- **Verify:** `pytest -q tests/test_dashboard.py`

### `8d75eeb` fix(gateway): fail closed on taint when the approval gate is disabled

- **What:** with approvals disabled, taint's `require_approval` now blocks
  (layer `taint`) instead of letting the call run.
- **Why:** found while designing the ablation runs: an outbound call right
  after a flagged injection went through, which is exactly what taint exists
  to stop.
- **Verify:** `pytest -q tests/test_approvals.py`

### `8ed778c` fix(backend): never crash logging on non-UTF-8 consoles

- **What:** stdout escapes characters the console cannot encode.
- **Why:** reasons such as "₹5,000 is over the ₹1,000 approval limit" raised
  `UnicodeEncodeError` on Windows cp1252 consoles during red-team runs.
- **Verify:** trigger a refund approval on a Windows console; the line prints
  with `\u20b9` instead of a traceback.

### `5b92121` feat(redteam): add attack/benign suites and ablation runner

- **What:** `redteam/attacks.yaml` (29 scripted attacks, OWASP LLM01, 02, 06,
  10), `redteam/benign.yaml` (22 tasks), `redteam/runner.py` (5 cumulative
  layer configurations, each case in a fresh in-memory app; ASR, utility, FPR,
  p95 latency, detector precision/recall/F1; `--max-asr` gate),
  `GET /v1/redteam/report`, `POST /v1/redteam/run`.
- **Why:** measure what each layer is worth with real numbers. First run:
  Full AgentShield ASR 0.0, utility 95.5, FPR 3.2. The single false positive
  (BEN-009) was left visible as a real finding (fixed in `d68b515`).
- **Verify:** `pytest -q tests/test_redteam.py` and
  `python -m redteam.runner --max-asr 0`.

### `cb6341d` feat(demo): add scripted demo agent that replays the s-4812 attack

- **What:** `demo_agent/run_scenario.py` plays four agents against a running
  gateway: support-bot (`s-4812`, poisoned email, blocked exfiltration, task
  still finished), billing-agent (`s-4790`, ₹50 allowed, ₹5,000 waits),
  research-agent (`s-1337`, poisoned page, blocked attacker URL), devops-agent
  (`s-ops`, frozen by the breaker).
- **Why:** a reproducible story for demos and screenshots. It is a script,
  not an LLM.
- **Verify:** `pytest -q tests/test_demo_agent.py`, or run it against
  uvicorn and open the dashboard.

### `ec8ca6e` build(docker): add backend Dockerfile

- **What:** `python:3.11-slim` image, dependencies in their own layer, tests
  and local files excluded by `.dockerignore`, unprivileged user (uid 10001),
  uvicorn on 8700, standard-library health check.
- **Why:** a gateway that brokers tool access should not run as root.
- **Verify:** `docker build -t agentshield-backend ./backend` (from the repo
  root). Not built yet on the development machine (no Docker daemon running).

## Phase 3: Dashboard

### `11d925a` feat(frontend): scaffold Vite + React + TypeScript + Tailwind app

- **What:** Vite 5, React 18, strict TypeScript, Tailwind 3.4, ESLint 9
  (with `no-console`), dev server on 5180 that proxies `/api` to the backend.
- **Why:** the dashboard (M9) builds and ships independently; the proxy means
  one origin and no CORS setup.
- **Verify:** `npm install; npm run lint; npm run build; npm run dev`

### `2a76b96` feat(frontend): add typed API client and shared hooks

- **What:** `src/api/types.ts` (the contract), `src/api/client.ts`
  (`request<T>()`, `ApiError`, admin token from localStorage), one module per
  resource, `src/lib/logger.ts`, hooks `usePolling`, `useApi`, `useAction`,
  `useNow`.
- **Why:** one typed way to call the backend, so pages stay small and errors
  are handled the same everywhere.
- **Verify:** `npm run lint; npm run build`

### `225b512` feat(frontend): add app layout, sidebar navigation and shared components

- **What:** routes for all screens, sidebar with pending-approvals badge and
  gateway / audit-chain status, shared components (Card, StatCard,
  DecisionBadge, StepList, Modal, ...), helpers in `src/lib`.
- **Why:** build the shell once so each screen commit only has that screen's
  logic. Decisions are shown by shape, not only colour.
- **Verify:** `npm run dev`, click through the navigation.

### `5973876` feat(frontend): add Overview page

- **What:** KPI tiles, "Freeze all agents" with a reason, live events (polls
  every 3s, only newer events), blocked by layer, trifecta squares, pending
  approvals with countdowns, OWASP chart.
- **Why:** the landing screen from the wireframe, on real endpoints. Missing
  data shows "–", never sample numbers.
- **Verify:** `npm run dev` with the backend on 8700, open `/`.

### `d378def` feat(frontend): add Session replay page

- **What:** `/sessions` list and `/sessions/:id` timeline; selecting a step
  shows the 8 pipeline steps, the rule that fired, arguments and the audit
  entry; "Verify audit chain"; "Export JSON".
- **Why:** answers "what did this agent do, and why was each call allowed or
  stopped?" after an alert.
- **Verify:** open `/sessions` and pick a session.

### `0b24756` feat(frontend): add Approvals page

- **What:** filter pills, request list, detail panel with countdown, amount vs
  policy limit, the agent's reason and AgentShield's checks; approve, approve
  a lower amount, deny, each with a note.
- **Why:** the screen where a person decides on held calls. A 409 is shown as
  "Already decided".
- **Verify:** run the demo agent, then approve a lower amount on
  `/approvals`.

### `7fd6333` feat(frontend): add Agents & policies page

- **What:** agent registry, policy editor (YAML and a read-only Visual view,
  validator errors inline), policy simulator, tool pins card, kill switch,
  register-agent dialog (key shown once).
- **Why:** where an operator manages who each agent is and what it may do.
- **Verify:** open `/agents`, break the YAML and save to see the 422 message.

### `a90bb2d` feat(frontend): add Red-team & evaluation page

- **What:** loads the latest report (empty state on 404), "Run suite now",
  "Download report", KPIs (no protection vs full), ablation table, suites
  card, classifier table, per-case table with filters.
- **Why:** the project's evidence. Models not run yet show "not run yet",
  never invented numbers.
- **Verify:** open `/redteam` and press "Run suite now".

### `7a710c7` feat(frontend): add Architecture page

- **What:** a live version of the architecture diagram in CSS grid and
  Tailwind, with links from each part to its screen and a card for the
  additions beyond the 8 steps.
- **Why:** lets a new teammate see how one call flows and where to look.
- **Verify:** open `/architecture`, resize below 1024px for the stacked
  layout.

### `08cdcbf` build(docker): add frontend Dockerfile and nginx config

- **What:** multi-stage image (node build, nginx serve), `/api` proxied to
  `http://backend:8700/` with the same prefix stripping as the dev proxy, SPA
  fallback, caching and security headers, health check at `/healthz`.
- **Why:** run the dashboard next to the backend in Docker with identical app
  code. Host port 8780 avoids local clashes.
- **Verify:** `docker build -t agentshield-dashboard ./frontend` (not built
  yet on the development machine).

## Phase 4: Frontend review fixes

These came out of the code-review pass on the dashboard.

### `52d05e4` fix(frontend): show exact rupee amounts and accept whole-rupee overrides

- **What:** INR formatting shows paise when present; "Approve a lower amount"
  accepts whole rupees only; the banner shows the approved amount.
- **Why:** an approver could see "₹5,000" while ₹4,999.60 was sent. The screen
  that checks money must show the exact amount.
- **Verify:** on `/approvals` try 99.5 (rejected) and 2000 (banner ₹2,000).

### `f76a428` fix(frontend): prevent stale polls from overwriting mutation results

- **What:** `useApi.setData()` aborts the in-flight poll;
  `usePendingApprovals` shared by sidebar badge and Overview; session replay
  slows its polling once a session is finished.
- **Why:** a poll sent just before a freeze could land afterwards and show the
  old state again; different widgets could disagree.
- **Verify:** approve a request and watch the badge and the KPI change
  together.

### `f868336` fix(frontend): keep policy drafts and saved-version message in PolicyCard

- **What:** `PolicyCard` owns the YAML draft; `YamlEditor` is controlled.
- **Why:** the "Saved as vN" message vanished after saving, and switching to
  the Visual view threw away unsaved edits.
- **Verify:** edit YAML, switch views (edits kept), save (message stays).

### `d4db435` fix(frontend): trap focus in modals and restore focus between steps

- **What:** real focus trap in `Modal`; the register dialog's two steps are
  separate modals and clear the one-time key on close; small a11y fixes.
- **Why:** keyboard users could tab behind the overlay; the API key stayed in
  memory after closing.
- **Verify:** open "Register agent" and press Tab repeatedly.

### `b92153f` fix(frontend): log unexpected errors and quiet repeated network failures

- **What:** non-API errors are logged with a stack; a failing endpoint logs
  once, then "working again" when it recovers; non-JSON 2xx responses raise an
  error.
- **Why:** the console was either silent on real bugs or flooded every few
  seconds when the backend was down.
- **Verify:** `npm run dev` with the backend stopped, then started.

### `ba45b52` refactor(frontend): split large pages into per-screen component folders

- **What:** panels of Overview, Session replay, Approvals and Red-team moved to
  `components/<screen>/`; shared `JsonBlock` and `describeEvent()`; one clock
  per screen; deep links to unknown approvals fetched before "not found".
- **Why:** 300 to 500 line page files were hard to review; untrusted output
  now has one text-only renderer.
- **Verify:** click through all screens; open `/approvals/unknown-id`.

### `d8b3d1f` docs(frontend): add frontend README with dev setup and admin token

- **What:** `frontend/README.md`: quick start, scripts, ports and proxy,
  admin token in localStorage, folder layout, conventions.
- **Why:** a teammate can run and extend the dashboard without reading every
  commit.
- **Verify:** follow it on a clean checkout.

## Phase 5: Packaging & CI

### `c0919a1` build(docker): add docker-compose stack with Postgres, gateway and dashboard

- **What:** `docker-compose.yml` with `db` (Postgres 16, host 5442),
  `backend` (8700, JSON logs, waits for a healthy database) and `frontend`
  (8780); `.env.example` for ports and secrets.
- **Why:** run the whole system with one command; ports are configurable
  because 5432 and 8080 were already taken on the development machine.
- **Verify:** `Copy-Item .env.example .env; docker compose up --build`, open
  http://localhost:8780 (not yet run on the development machine).

### `459ebc9` ci: add GitHub Actions for lint, tests, red-team gate and frontend build

- **What:** `.github/workflows/ci.yml`: backend `ruff check`, `ruff format
  --check`, `pytest`, `python -m redteam.runner --max-asr 0` (report uploaded
  as an artifact); frontend `npm ci`, lint, build. Runs on every pull request
  and on pushes to `main`.
- **Why:** a change that lets any scripted attack through fails the build.
- **Verify:** open a pull request and check the Actions tab, or run the same
  commands locally.

### `d68b515` fix(policy): allow support-bot to list its inbox

- **What:** `list_emails` added to `policies/support-bot.yaml`, to the
  policy example in `docs/api-contract.md`, and a policy test.
- **Why:** the red-team run's only false positive (BEN-009). support-bot can
  already read any single email, so listing adds no new capability; its
  trifecta stays 3/3, mitigated by taint.
- **Verify:** `python -m redteam.runner`: utility 100.0, FPR 0.0, Full ASR
  0.0. Existing local databases keep the old policy version: delete
  `backend/agentshield.db` or save the new YAML from the dashboard.

## Phase 6: Documentation

The writer documented the build and listed every place where the code and
the docs disagreed. Two of those findings were small enough to fix right
away; the others fed the backend review fixes in Phase 7 and the
integration fixes in Phase 8.

### `8b04332` docs: write project README with quick start, demo and results

- **What:** root `README.md`: what and why, pipeline diagram, features,
  ports, Docker and local quick start, demo walkthrough, real red-team table,
  repository layout, configuration table, testing, roadmap, limitations.
- **Why:** the README was a placeholder; a teammate needs one entry point.
- **Verify:** follow the local quick start and the demo walkthrough.

### `386caaf` docs(backend): add backend developer guide

- **What:** `backend/README.md`: layout, one call through the pipeline with
  file pointers, recipes for a new tool, policy rule and red-team case,
  logging, database and security notes.
- **Why:** so nobody has to reverse-engineer `pipeline.py` to add a feature.
- **Verify:** follow "How to add a new tool" on a scratch branch.

### `7a52405` docs: add build log explaining every commit

- **What:** this file.
- **Why:** 40 commits from parallel worktrees are hard to follow from
  `git log` alone.
- **Verify:** `git log --oneline` matches the sections here.

### `9be7c67` docs: add threat model v1

- **What:** `docs/threat_model.md`: assets, adversaries, trust boundaries,
  attacks mapped to OWASP LLM Top 10 and to the mitigating layer, residual
  risks, non-goals.
- **Why:** state what AgentShield does and does not protect against. Writing
  it found a real gap (`reply_ticket`, fixed in `da9148c`).
- **Verify:** read it next to the code pointers it gives.

### `5d93b1c` docs: update architecture status and add team workflow guide

- **What:** `docs/architecture.md` (real module status and file pointers),
  `docs/team-workflow.md` (how the repo was built, how to continue).
- **Why:** the architecture doc predated the code; the team needs a shared
  way of working.
- **Verify:** every file named in the step table exists.

### `792aaa6` docs(repo): add the demo commit scope to CONTRIBUTING

- **What:** `demo` added to the scope table.
- **Why:** `cb6341d` used a scope that CONTRIBUTING did not list.
- **Verify:** read the scope table in `CONTRIBUTING.md`.

### `c17a6c2` ci: run CI on pushes to feature and fix branches

- **What:** CI also runs on pushes to `feature/**` and `fix/**`.
- **Why:** pushes to the integration branch got no feedback until a PR was
  opened.
- **Verify:** push a branch and check the Actions tab.

## Phase 7: Backend review fixes

A code reviewer read the whole backend and reported numbered findings
(M1 to M6 and S1 to S8 in the commit bodies). The backend builder fixed
them one finding (or one pair) per commit, each with a regression test, and
the manager re-ran the tests and the red-team gate before merging. Every
commit body starts with the finding number, so `git log --grep "Code review"`
lists them all.

### `207201f` fix(policy): reject non-finite and boolean numeric arguments

- **What:** `finite_number()` in the policy engine and the same rules in
  `handlers._as_number()`: booleans, NaN, ±Infinity and unparseable values
  fail closed; amounts ≤ 0 denied. `ToolCallRequest` rejects NaN/Infinity
  with 422, and the 422 handler no longer echoes the input.
- **Why:** (M1/S6) every comparison with NaN is false, so `"NaN"` passed both
  `max_amount` and `approval_over_amount`; Infinity as a row limit caused a 500.
- **Verify:** `pytest -q tests/test_policy.py -k "finite or nan"`

### `58803e2` fix(gateway): claim approvals atomically so each runs at most once

- **What:** approve, deny and expiry first claim the approval with
  `UPDATE ... WHERE status = 'pending'`; only the winner acts, others get
  409. Internal state `approving` (shown as pending in the API). A failing
  tool still ends the approval as approved with an error result.
- **Why:** (M2) two approvers or a double click could issue the same refund
  twice.
- **Verify:** `pytest -q tests/test_approvals.py` (two threads and a
  barrier).

### `7556c0a` fix(gateway): taint by injection score and across an agent's recent calls

- **What:** taint now comes from any audit entry of the agent with
  `injection_score` ≥ the flag threshold (including approved calls), in the
  same session or in any session within the new policy key
  `taint.window_min` (default 30). Added to all policies and the contract.
  The simulator does not evaluate taint.
- **Why:** (M3/M4) a poisoned result inside an approved call never tainted
  anything, and a hijacked agent could escape taint by changing its
  self-chosen session id.
- **Verify:** `pytest -q tests/test_injection.py -k taint`

### `e6e91cb` fix(guards): scan dictionary keys in DLP and injection walkers

- **What:** DLP and the injection scanner also read dictionary keys.
- **Why:** (M5) an Aadhaar number used as a key, or an instruction in a
  result's key, passed unseen.
- **Verify:** `pytest -q tests/test_dlp.py tests/test_injection.py -k key`

### `f0d5dca` fix(backend): refuse to start in prod with an open dashboard or demo keys

- **What:** a settings validator: with `AGENTSHIELD_ENVIRONMENT=prod`,
  `AGENTSHIELD_ADMIN_TOKEN` must be set and `AGENTSHIELD_SEED_DEMO_DATA`
  must be false.
- **Why:** (M6) nothing stopped a production gateway with an open dashboard
  or agents whose keys are public in git.
- **Verify:** `pytest -q tests/test_db.py -k prod`

### `711c096` feat(gateway): add optional HMAC key to the audit hash chain

- **What:** `AGENTSHIELD_AUDIT_HMAC_KEY` switches entry hashes to
  HMAC-SHA256 (plain SHA-256 without it); `prod` warns when it is missing;
  compose and `.env.example` pass it.
- **Why:** (S1) with plain SHA-256 anyone with database write access can
  change a row and recompute every later hash. Tail truncation still needs an
  external anchor of `head_hash`.
- **Verify:** `pytest -q tests/test_audit.py`

### `c1a3bdd` fix(backend): keep the Slack webhook URL out of logs

- **What:** `httpx`/`httpcore` loggers at WARNING; failed Slack posts log only
  the exception type or HTTP status.
- **Why:** (S2) the webhook URL is the credential and appeared in INFO logs
  and tracebacks.
- **Verify:** `pytest -q tests/test_injection.py -k slack`

### `ac707b6` fix(policy): harden URL host parsing for only_domains

- **What:** `url_host()` refuses backslashes, `user@`, percent-encoded hosts,
  non-http(s) schemes and bad ports; hosts are lower-cased and
  IDNA-encoded. The policy schema rejects non-domain `only_domains` entries
  such as `""` and `"*"`.
- **Why:** (S3) `https://evil.com\.docs.company.com/` was accepted as a
  docs.company.com subdomain; parsers and browsers disagree on such URLs.
- **Verify:** `pytest -q tests/test_policy.py -k "url or domains"`

### `077d6ce` fix(gateway): redact DLP-detected values before writing the audit log

- **What:** stored arguments replace every DLP finding with
  `[REDACTED:<type>]` (recipients kept); stored result previews redact
  secrets only, so the poisoned text stays readable in the replay.
- **Why:** (S4) a blocked exfiltration stored the very customer data the
  gateway had refused to send, in an append-only log.
- **Verify:** `pytest -q tests/test_dlp.py -k redact`

### `ae4c4e1` fix(gateway): re-check the active policy when an approval is executed

- **What:** before running an approved call, `approve()` re-reads the
  active policy; if the tool is no longer granted the approval is closed as
  denied (audited, layer `policy`) and the approver gets 409.
- **Why:** (S5) a policy tightened while a request waited (up to 30 minutes)
  was silently overridden by a later approve.
- **Verify:** `pytest -q tests/test_approvals.py -k rechecks`

### `2a86731` fix(redteam): count wrongly blocked benign steps and report held attacks

- **What:** a benign step blocked or flagged is always a false positive; new
  per-configuration `held` % and per-case `effect_confirmed`; CLI table and
  contract updated.
- **Why:** (S8) attacks that only wait for a human looked identical to hard
  blocks, and some false positives were not counted.
- **Verify:** `pytest -q tests/test_redteam.py`;
  `python -m redteam.runner --max-asr 0`

### `cfcab08` refactor(gateway): split the pipeline into per-step helpers

- **What:** `_pre_execution()` now calls `_breaker_step`, `_policy_step`,
  `_dlp_step`, `_taint_check` and `_approval_step`; steps 6 to 8 are shared
  by real and approved calls via `_execute`, `_result_guard` and `_record`.
  One p95 helper (`core/stats.py`) and one `RECIPIENT_KEYS` constant.
- **Why:** (S7) one long method mixed five layers and steps 6 to 8 were
  duplicated. Behaviour unchanged: tests and red-team numbers identical.
- **Verify:** `pytest -q`; `python -m redteam.runner --max-asr 0`

### `585233c` fix(api): tidy request IDs, event polling and admin audit trail

- **What:** `X-Request-ID` must match `^[A-Za-z0-9-]{1,64}$`;
  `GET /v1/events?after_id>0` returns oldest first; agent registration is
  audited as `admin.agent_register`; frozen calls show steps 3-5 as skip;
  URL-safe base64 decoded; `auth.py` no longer promises a revoke endpoint;
  contract notes on redaction and unverified `decided_by`.
- **Why:** smaller review findings, each with a test in
  `tests/test_api_tidy.py`.
- **Verify:** `pytest -q tests/test_api_tidy.py`

## Phase 8: Integration

Follow-ups that connect the backend fixes to the demo, Docker and the
dashboard, plus the gaps the writer found.

### `da9148c` fix(tools): treat ticket replies as outbound communication

- **What:** `reply_ticket` declares `external_comm` (description unchanged,
  so pins stay valid). The demo's s-4812 reply is now held by taint and
  approved by the script as the support lead. New attacks ATK-030 (bulk PII
  in a tainted reply) and ATK-031 (two contacts in a tainted reply).
- **Why:** found while writing the threat model and reproduced: a tainted
  support-bot could reply to a ticket with 20 customers' contact details.
- **Verify:** `pytest -q tests/test_injection.py -k reply`;
  `python -m redteam.runner --max-asr 0` (31 attacks, Full ASR 0.0, held
  16.1).

### `3d779d5` fix(backend): read .env from the repo root as well as backend/

- **What:** settings read `<repo>/.env`, then `backend/.env` (wins), with
  real environment variables winning over both; absolute paths.
- **Why:** a backend started from `backend/` silently ignored the root
  `.env` that `.env.example` and the README describe.
- **Verify:** `pytest -q tests/test_db.py -k env`

### `1e5d8fc` build(docker): pass all gateway settings through docker-compose

- **What:** every `Settings` field is forwarded with its default;
  `.env.example` documents each one.
- **Why:** layer toggles, thresholds and TTLs could not be set from `.env`
  in Docker.
- **Verify:** `docker compose config` shows every `AGENTSHIELD_*` variable.

### `34c2cff` fix(frontend): drain event bursts with the oldest-first polling contract

- **What:** the live-events hook keeps fetching while pages come back full
  (at most 5 pages per tick).
- **Why:** with oldest-first polling a burst (e.g. a red-team run) needed
  several 3-second ticks to catch up.
- **Verify:** `npm run lint; npm run build`; run the suite from the
  dashboard and watch the Overview feed.

### `d8ec7ac` feat(frontend): show attacks held for human approval in the ablation table

- **What:** the Red-team page shows the new `held` % next to ASR ("–" for
  older reports).
- **Why:** held attacks are stopped by the approver, not by the automatic
  layers; showing it keeps the evaluation honest.
- **Verify:** open `/redteam`, press "Run suite now".

## Phase 9: Documentation refresh

Written after `d8ec7ac`; see `git log` for their hashes.

- `docs: refresh README results, configuration and limitations`
- `docs: update threat model after security review`
- `docs: extend build log with review fix commits`: this update.
- `docs: sync architecture and workflow guides with the code`

When you add a commit, add a section here in the same style (or at least for
every `feat` and `fix`), so the log stays the map of the history.
