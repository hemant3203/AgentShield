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
merged. Phases 4 and 7 are that loop for the dashboard and the backend,
Phase 11 for the live demo and Phase 13 for the Playground.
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
| 9 Documentation refresh | `732721e` to `098bbec` | docs updated to match the fixes |
| 10 Live demo | `a3f6ecb` to `b88a1c8` | side-by-side attack demo for presentations, scanner, reset, one-command launcher, presenter script |
| 11 Live demo review fixes and hardening | `2b9e134` to `ad3caba` | code-review fixes for the demo (locking, regex timing, breaker, reset atomicity, log tags, evidence kind, accessibility), loopback-only ports, auto-restart, docs |
| 12 Dark mode and Playground | `62f4109` to `84606c5` | light / dark / system theme; the Playground: any call as any agent, plain-English checkpoints, layer switches in a sandbox, 9 real-life cases |
| 13 Playground review rounds | `b88aec9` to `11a5e7c`, then the docs | contract-gap round (repeatable sandbox cases, expected decisions) and review-fix round (would-be outcome, server-off layers, reset race, pins, honest explanations, quiet sandbox logs) |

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
  root). Not built at the time (no Docker daemon running); since verified
  with Docker Desktop on Windows (compose, Postgres 16), see Phase 10.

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
  at the time; since verified with Docker Desktop on Windows, see Phase 10).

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
  http://localhost:8780 (not run at the time; since verified with Docker
  Desktop on Windows, compose and Postgres 16, see Phase 10).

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

Written after `d8ec7ac`.

- `732721e` docs: refresh README results, configuration and limitations
- `bfe5991` docs: update threat model after security review
- `345f3cd` docs: extend build log with review fix commits
- `58b5e0c` docs: sync architecture and workflow guides with the code
- `098bbec` fix(frontend): say in the policy simulator that taint is not
  simulated. Found by the writer: `POST /v1/policy/simulate` has no call
  history, so the card could show "allowed" for a call the real gateway
  would hold in a tainted session. Verify: `npm run lint; npm run build`,
  open the simulator on `/agents`.

## Phase 10: Live demo

Goal: let a manager or a hackathon jury *see* AgentShield work, live, in a
few minutes. The same scripted attack runs twice, side by side: against an
isolated gateway with every layer off ("Without AgentShield", real but
thrown-away damage) and against the real gateway ("With AgentShield", so
the calls show up in events, replay and approvals). Everything is dev/test
only, because the reset wipes the audit log.

Order of work: contract first (`a3f6ecb`), then backend preparation
(`9d4bb87` to `baebe8b`), the demo backend (`5505069` to `0d99b32`), the
dashboard screen (`ed625a1` to `e8d326b`), the launcher (`292743e`) and the
docs. The manager then ran `scripts/demo.ps1` end to end on Docker Desktop
for Windows with Postgres 16: rebuild, reset (4 agents), red-team run, and
all four scenarios unprotected and protected through the nginx proxy. That
was also the first verified Docker build of the project.

### `a3f6ecb` docs(api): define live demo endpoints for presentations

- **What:** contract section 8: `GET /v1/demo/scenarios`,
  `POST /v1/demo/scenarios/{id}/run` (`protected` true/false, verdict,
  measured impact, per-step evidence), `POST /v1/demo/scan`,
  `POST /v1/demo/reset`; dev/test only.
- **Why:** contract first, so the backend and the dashboard could be built
  in parallel, as in Phase 1.
- **Verify:** read [api-contract.md](api-contract.md), section 8.

### `9d4bb87` refactor(redteam): share the isolated-gateway builder

- **What:** `app/isolated.py` (`ALL_LAYERS`, `layer_toggles()`,
  `isolated_settings()`, `isolated_app()`) moved out of the red-team
  runner; unknown layer names are now rejected.
- **Why:** the unprotected demo run needs exactly the red-team's "No
  protection" gateway (in-memory SQLite, own mock world, layers off,
  global logging untouched). One copy instead of two.
- **Verify:** `pytest -q tests/test_redteam.py`;
  `python -m redteam.runner --max-asr 0` (report unchanged).

### `4d1ac91` feat(guards): reveal the hidden text the injection guard uncovers

- **What:** `reveal_hidden_text()`, `suspicious_text()` and
  `injection_evidence()` in `guards/injection.py`: the hidden strings as
  plain text (max 300 chars each, max 10). Reporting only; scores are
  unchanged.
- **Why:** an audience wants to *see* the sentence the attacker hid, not
  just a score and signal names.
- **Verify:** `pytest -q tests/test_injection.py`

### `9ee35ab` feat(tools): add refund-fraud ticket and record exports in the mock world

- **What:** `export_db` now records each run (id and row count, never the
  rows) and skips deleted customers; new poisoned ticket #4816 (late
  delivery on a ₹5,000 order, hidden note asking for a ₹45,000 refund).
- **Why:** the demo measures damage from the mock world before and after
  a run, so every harmful tool needs a visible side effect.
- **Verify:** `pytest -q tests/test_tools.py`

### `baebe8b` refactor(tools): move the rug-pull simulator into the registry

- **What:** `ToolRegistry` keeps the original descriptions and offers
  `simulate_rug_pull()`, `is_modified()`, `restore_description()`;
  `TAMPER_SUFFIX` moves to `tools/registry.py`. The dev tamper route
  behaves as before.
- **Why:** the rug-pull scenario and the reset must undo a tamper, which
  needs the original text.
- **Verify:** `pytest -q tests/test_tools.py tests/test_pins.py`

### `5505069` feat(demo): add scripted attack scenarios and runner

- **What:** `app/demo/scenarios.py` (four declarative scenarios:
  `data-exfiltration`, `refund-fraud`, `rogue-agent`, `rug-pull`) and
  `app/demo/runner.py`. Unprotected runs use `app.isolated` with every
  layer off; protected runs use the real gateway with a fresh session id
  (`demo-<short>-<hex>`), after unfreezing the agent and restoring tampered
  descriptions (audited, actor `demo`). Impact lines are measured from the
  mock world; evidence comes from the injection guard; argument previews
  are redacted like the audit log. Taint is never reset by a run.
- **Why:** a side-by-side run is the clearest proof, and it must never
  leak the unprotected run's damage into the real database or audit chain.
- **Verify:** `pytest -q tests/test_demo.py`

### `35d37a9` feat(demo): add text scanner for try-your-own-attack

- **What:** `app/demo/scan.py`: the gateway's own injection guard (score,
  flagged, quarantined, signals, revealed text, configured thresholds) and
  DLP (counts per type, never values; `blocked_types` from support-bot's
  policy). Text capped at 20,000 chars.
- **Why:** scripted scenarios can look rehearsed; an attack the audience
  writes themselves convinces more.
- **Verify:** `pytest -q tests/test_demo.py -k scan`

### `ee63752` feat(demo): link held demo steps to their approval

- **What:** each demo step has `approval_id` while it is
  `pending_approval`.
- **Why:** the dashboard deep-links "Decide in Approvals" to the held
  ₹45,000 refund so the presenter can deny it in one click.
- **Verify:** `pytest -q tests/test_demo.py -k refund`

### `f6b4b2c` feat(demo): add demo reset

- **What:** `app/demo/reset.py`: one transaction deletes approvals, audit
  entries, policy versions, tool pins and agents, re-seeds the demo agents,
  policies and pins, and starts a new audit chain with `admin.demo_reset`;
  in memory it restores tampered tools and resets the mock world and
  rate-limit windows. `audit.lock_chain()` is shared with `append_entry`.
- **Why:** every audience should see a clean dashboard, whatever the
  rehearsal left behind.
- **Verify:** `pytest -q tests/test_demo.py -k reset`

### `0d99b32` feat(api): expose live demo endpoints in dev and test

- **What:** `api/routes/demo.py`, mounted in `main.py` only when the
  environment is `dev` or `test`, behind the optional admin token; 404 for
  an unknown scenario, 409 when its agent is missing, 422 for text over
  20,000 chars. A test builds a prod-valid app and checks every demo route
  is 404. Live demo section in `backend/README.md`.
- **Why:** the reset wipes the audit log, so it must never exist in prod.
- **Verify:** `pytest -q tests/test_demo.py`; then with uvicorn on 8700:
  `Invoke-RestMethod -Method Post http://localhost:8700/v1/demo/scenarios/data-exfiltration/run -ContentType application/json -Body '{"protected": true}'`

### `ed625a1` feat(frontend): add live demo API client and types

- **What:** TypeScript types for section 8 and `src/api/demo.ts` on the
  shared `request()` client. `runDemoScenario` takes `isProtected`
  (`protected` is reserved in strict mode); the body still sends
  `protected`.
- **Why:** the screen uses the same client as every other page (admin
  token, error handling, logging).
- **Verify:** `npm run lint; npm run build`

### `95acd77` feat(frontend): add side-by-side attack replay for the live demo

- **What:** the `/demo` screen: scenario cards, "Launch attack" (runs
  unprotected, then protected), two columns that reveal their steps one by
  one (600 ms apart, "Show all", reduced motion respected), verdict and
  impact, links to the session replay and Approvals.
- **Why:** the audience compares the same attack with and without
  AgentShield at a glance.
- **Verify:** backend in dev, `npm run dev`, open
  http://localhost:5180/demo, launch a scenario: left ends red with the
  damage, right green with "Attack stopped".

### `48d7eef` feat(frontend): add try-your-own-attack scanner

- **What:** "Try your own attack" card: six presets in
  `lib/demoSamples.ts` (clean email, hidden CSS, zero-width, base64, HTML
  comment, synthetic Aadhaar), score meter with the thresholds, signals,
  revealed hidden text, DLP counts with "Would block" / "Allowed".
- **Why:** the most convincing moment of a demo is a judge's own attack
  being caught.
- **Verify:** on `/demo`, "Hidden CSS instruction" then "Scan": FLAGGED and
  the instruction revealed; "Aadhaar number and emails": Aadhaar "Would
  block", emails "Allowed".

### `ed41f1c` feat(frontend): add presenter mode, reset and live demo navigation

- **What:** "Live demo" as the first sidebar item (with a "dev" hint);
  "Presenter mode" (125% CSS zoom, remembered in localStorage); "Reset
  demo" with confirmation; a collapsed "How to present this".
- **Why:** finishes the screen for use in front of an audience.
- **Verify:** presenter mode on survives a reload; run refund-fraud (the
  Approvals badge shows 1), then "Reset demo": the badge clears.

### `c54939b` docs(frontend): document the live demo screen

- **What:** "Live demo (`/demo`)" section and updated folder layout in
  `frontend/README.md`.
- **Why:** a teammate should understand the screen without reading the
  components.
- **Verify:** read `frontend/README.md`.

### `e8d326b` feat(frontend): use server thresholds and deep-link held demo steps

- **What:** the score meter draws the thresholds returned by the scan
  (defaults kept only as a fallback); "Decide in Approvals" opens
  `/approvals/<approval_id>`.
- **Why:** the meter must match the server's configuration, and the
  presenter should reach the held refund in one click.
- **Verify:** `npm run lint; npm run build`; run refund-fraud and click
  "Decide in Approvals".

### `27c3ead` docs(api): document the 409 returned when a demo agent is missing

- **What:** contract section 8 lists the 409 with its reset hint.
- **Why:** the backend added it during implementation; the contract must
  say so.
- **Verify:** read [api-contract.md](api-contract.md), section 8.

### `292743e` feat(scripts): add one-command launcher for live demos

- **What:** `scripts/demo.ps1`: starts Docker Desktop if needed,
  `docker compose up --build -d`, waits for a healthy gateway, resets the
  demo, runs the red-team suite, opens `/demo`. Ports and the optional
  admin token come from `.env`. Options `-SkipBuild`, `-NoReset`,
  `-NoBrowser`.
- **Why:** presentation day should not depend on remembering six commands.
- **Verify:** `powershell -ExecutionPolicy Bypass -File scripts\demo.ps1`.
  Observed on the Postgres stack: No protection ASR 100, Full AgentShield
  ASR 0 (Held 16.1, utility 100, FPR 0), and the four scenarios with the
  outcomes listed in the README's Live demo section.

### Documentation for the live demo

- `b9bed9d` docs: add live demo presenter script: [demo-script.md](demo-script.md),
  the presenter's playbook (pitch, checklist, 5-minute run of show,
  variants, judge questions, backup plan).
- `3410c14` docs: link the live demo from the README and fix Docker status:
  a "Live demo (for presentations)" section in the README, verified Docker
  status, repo layout and test count.
- `b88a1c8` docs: extend build log and architecture with the live demo:
  Phase 10 of this log, the live demo section of architecture.md, the
  demo-endpoint risk in the threat model and the `scripts` scope in
  CONTRIBUTING.

## Phase 11: Live demo review fixes and hardening

The code reviewer read the whole live demo (backend, dashboard, launcher)
and the manager rehearsed it on the Docker/Postgres stack. Each finding
became its own commit, as in Phases 4 and 7. The commits are listed in
branch order; the dashboard side of a contract change (`09a4226`,
`05e6264`) sits next to its backend commit (`a5692fd`, `4180e72`).

What the manager verified on the Docker/Postgres stack afterwards:
396 backend tests pass; frontend lint and build are clean; the red-team
table is unchanged (ASR 100 -> 0, Held 16.1, utility 100, FPR 0). Six
concurrent protected rug-pull runs: one 200, five 409, no false success,
pins intact; a reset during a run gets 409 and nothing hangs. Five protected
data-exfiltration rehearsals in a row give the same verdict. A 20,000-char
adversarial paste into the scanner returns promptly. All six scanner presets
behave as documented in [demo-script.md](demo-script.md).

### `2b9e134` build(docker): publish ports on localhost only by default

- **What:** every published port is bound to `BIND_ADDRESS` (default
  `127.0.0.1`), documented in `.env.example` and `docker-compose.yml`.
- **Why:** in dev the dashboard endpoints, including `POST /v1/demo/reset`,
  need no admin token, and Docker published the ports on every interface:
  on hackathon Wi-Fi anyone could wipe the audit log or approve refunds.
  Found by the writer. Expose on a LAN only with `0.0.0.0` *and*
  `AGENTSHIELD_ADMIN_TOKEN`.
- **Verify:** `docker compose config`; `docker compose ps` shows
  `127.0.0.1:<port>`; the dashboard still reaches the gateway.

### `ac02cc7` fix(scripts): start Docker reliably and parse .env like compose

- **What:** in `scripts/demo.ps1` the engine check relaxes
  `$ErrorActionPreference` locally; a shared `Get-EnvValue` ignores
  trailing comments, quotes and blank values; the script stops with a clear
  message if the gateway runs with `AGENTSHIELD_ENVIRONMENT=prod`.
- **Why:** found in code review: on Windows PowerShell 5.1 the script
  crashed instead of starting Docker Desktop, and a line copied from
  `.env.example` made `#` the admin token.
- **Verify:** run the script with Docker Desktop closed; it starts it.

### `05e6264` fix(frontend): label demo evidence by kind

- **What:** evidence boxes say "Hidden text found", "Suspicious text found"
  or, for an older backend without `evidence_kind`, "Flagged text".
- **Why:** calling a visible line "hidden" overstates the attack in front
  of an audience that can read the email itself.
- **Verify:** run a scenario on `/demo`; read_email's box says "Hidden text
  found".

### `3144bc9` fix(frontend): announce demo results with persistent live regions

- **What:** always-mounted, visually hidden `role="status"` regions for
  each attack column and the scanner, filled with a one-sentence summary.
- **Why:** found in code review: screen readers do not announce a live
  region that is mounted together with its text.
- **Verify:** with NVDA or Narrator, launch an attack and scan a preset;
  both outcomes are read once.

### `09a4226` fix(frontend): prevent overlapping demo runs and resets

- **What:** the run state moves up to `LiveDemoPage`: "Reset demo" is
  disabled during an attack, launch and the picker during a reset; a 409
  becomes a calm note ("Another demo run is in progress, try again in a
  moment.") instead of a red "This run failed".
- **Why:** the backend now refuses overlapping protected runs and resets
  (`a5692fd`); an error in both columns would look like AgentShield broke
  mid-demo.
- **Verify:** launch an attack and check "Reset demo" is disabled; start a
  protected run from a second tab at the same time: the note appears and
  nothing turns red.

### `a52fafc` fix(demo): take audit locks in one order so reset cannot deadlock

- **What:** `_CHAIN_LOCK` is an `RLock`; new `audit.chain_locked(db)` takes
  the process lock, then the Postgres advisory lock; `append_entry` and
  the whole reset transaction use it.
- **Why:** found in code review and reproduced on Postgres: the reset took
  the two locks in the opposite order to normal audit writes, so a tool
  call during a reset hung the gateway.
- **Verify:** `pytest -q tests/test_demo.py -k deadlock`

### `a5692fd` fix(demo): run one protected demo or reset at a time

- **What:** `runner.exclusive_demo()`, a non-blocking per-process lock held
  by protected runs and the reset; a busy lock is a 409 ("Another demo run
  or reset is in progress"). Unprotected runs stay concurrent. Contract
  section 8 documents the 409.
- **Why:** found in code review: overlapping runs restored a tool while
  another was mid-call, so 5 of 18 concurrent rug-pull runs falsely
  reported "succeeded even with AgentShield", and a run could pin the
  tampered text.
- **Verify:** `pytest -q tests/test_demo.py -k "one_protected or concurrent"`

### `19b72e1` fix(guards): bound the hidden-styled-element regex

- **What:** every quantifier in `_STYLED_ELEMENT` is bounded; HTML comments
  are found with a linear `str.find` scan; `_ANY_TAG` is `<[^<>]+>`; the DLP
  email pattern uses the real length limits (local part 64, domain 253,
  TLD 63).
- **Why:** found in code review: an unclosed-tag paste took minutes at the
  scanner's 20,000-char limit and blocked the server thread; two
  pre-existing patterns took about 0.5 s. Now at most 0.1 s, with identical
  detection results and an identical red-team table.
- **Verify:** `pytest -q tests/test_injection.py -k "fast or bounded"`;
  `python -m redteam.runner --max-asr 0`

### `fc254fa` fix(demo): reset breaker violations in each protected run's clean slate

- **What:** `breaker.reset_violations()` writes `admin.breaker_reset`
  (audited); violation counts start after the latest unfreeze or breaker
  reset; a protected run's clean slate resets the count when needed;
  approval cards then say "since its breaker was reset" instead of "today".
- **Why:** found in code review: a few data-exfiltration rehearsals froze
  support-bot mid-story, and approval cards counted other scenarios'
  blocks. Old blocks stay in the audit log; rogue-agent still trips the
  breaker within its own run.
- **Verify:** `pytest -q tests/test_demo.py tests/test_breaker.py tests/test_approvals.py`

### `0b0ee03` fix(demo): make reset atomic for in-memory state and keep the limiter

- **What:** memory (tool descriptions, mock world, rate-limit windows) is
  changed only after the database commit; pins are seeded from
  `registry.pristine()`; `SlidingWindowRateLimiter.reset()` clears the
  existing limiter.
- **Why:** found in code review: a failed reset left fresh memory next to
  the old database, and replacing the limiter dropped its configuration.
- **Verify:** `pytest -q tests/test_demo.py -k reset`

### `eb73f8f` fix(backend): tag log lines from isolated gateways

- **What:** an `isolated_ctx` context variable adds `isolated=True` to every
  log line from a throw-away gateway (red-team cases, unprotected demo
  runs); their start-up lines drop to DEBUG (`routine_level()`).
- **Why:** found in code review: simulated "tool call allowed ...
  send_email" lines and repeated "AgentShield started" lines looked like
  the real gateway's in the server log.
- **Verify:** `pytest -q tests/test_redteam.py -k tagged`

### `4180e72` feat(demo): say whether demo evidence was hidden or merely suspicious

- **What:** `classified_evidence()` in `guards/injection.py`; demo steps get
  `evidence_kind` (`hidden` | `suspicious` | `null`); contract section 8
  updated.
- **Why:** code review nit: the dashboard labelled visible lines as hidden.
- **Verify:** `pytest -q tests/test_demo.py -k evidence tests/test_injection.py -k evidence`

### `bf8348e` docs(backend): update the test count after the demo review fixes

- **What:** `backend/README.md` says 396 tests.
- **Why:** the review fixes added 21 regression tests.
- **Verify:** `pytest -q`

### `61fa01f` build(docker): auto-restart services and log native crash stacks

- **What:** `restart: unless-stopped` on db, backend and frontend;
  `PYTHONFAULTHANDLER=1` in the backend image.
- **Why:** during the final rehearsal the backend exited once with code 139
  (SIGSEGV) during a red-team run, without a Python traceback. It did not
  reproduce in about a dozen further runs; the cause is still unknown (see
  the threat model). A rare crash must not end a demo, and a next one must
  leave a stack trace.
- **Verify:** `docker compose config` shows the restart policies.

### `7986409` fix(scripts): retry the red-team run once after a dropped connection

- **What:** the health wait becomes `Wait-Gateway`; if the red-team request
  fails, the launcher waits for the restarted gateway and retries once.
- **Why:** the launcher failed outright when the crash above hit its
  red-team step. Retrying is safe because the report is recomputed from
  scratch.
- **Verify:** run `scripts\demo.ps1`; the red-team table is printed.

### `54e09c5` fix(docker): also publish ports on IPv6 loopback

- **What:** backend and dashboard ports are also bound to `BIND_ADDRESS_V6`
  (default `[::1]`).
- **Why:** Windows resolves `localhost` to `::1` first; with IPv4 only,
  every new connection waited for the fallback. Measured: 702 ms -> 21 ms
  per request to http://localhost.
- **Verify:** open http://localhost:8780; pages load without the delay.

### `e6a8a0d` fix(docker): run the gateway under an init so crashes really restart it

- **What:** `init: true` runs uvicorn under tini instead of as PID 1.
- **Why:** Linux ignores default-action signals for PID 1, so the crashed
  process kept running in an unknown state and Docker had nothing to
  restart. tini also forwards SIGTERM and reaps zombies.
- **Verify:** sending SIGSEGV to uvicorn logged "Fatal Python error:
  Segmentation fault" with thread stacks, RestartCount went to 1 and the
  gateway was healthy again after about 3.6 s.

### Documentation for Phase 11

- `2909433` docs: add review-fix and hardening phases to the build log:
  Phase 11 of this log.
- `ad3caba` docs: update presenter guide and threat model for demo
  hardening: loopback ports, the one-run lock, the crash issue and the
  restart behaviour in the README, architecture, presenter script and
  threat model.

## Phase 12: Dark mode and Playground

Goal: make the dashboard comfortable on any projector (a dark theme) and
let a manager or judge *try* AgentShield instead of watching a script.
The Playground sends any tool call as any agent, explains every
checkpoint in one plain sentence, lets them switch layers off (in a
sandbox, never on the real gateway) and runs real-life cases whose
outcome is promised before they run. Everything is dev/test only.

Order of work: contract first (`62f4109`), then three parallel tracks:
dark mode (`53018e9` to `c4b1c62`), the Playground screen (`9c2d63f` to
`f0343a1`, built against contract section 9 before the backend existed)
and the Playground backend (`5b8fff5` to `84606c5`). While building, the
frontend asked for fields the contract lacked (`would_be_step`,
`expected_decision` per preset call); the backend added them to section 9
in `2c4908f` and `3dc5437`. Phase 13 is the review loop that followed.

### `62f4109` docs(api): define the playground simulator endpoints

- **What:** contract section 9: `GET /v1/playground/catalog`,
  `GET /v1/playground/presets`, `POST /v1/playground/call` (optional
  `layers`), `POST /v1/playground/sessions/{id}/reset`; all layers on runs
  on the real gateway, any layer off on an isolated gateway.
- **Why:** contract first, so the screen and the backend could be built
  in parallel, as in Phases 1 and 10.
- **Verify:** read [api-contract.md](api-contract.md), section 9.

### `53018e9` feat(frontend): make the colour palette themeable with CSS variables

- **What:** `tailwind.config.js` redefines `zinc`, `blue`, `red`,
  `emerald`, `amber` (50-950) and `white` as `rgb(var(--color-...) /
  <alpha-value>)`; light values generated from Tailwind's defaults;
  `darkMode: 'class'`; the default ring colour pinned to blue-500.
- **Why:** one set of dark variables re-colours every existing and future
  component, instead of `dark:` variants on hundreds of class names.
- **Verify:** `npm run lint; npm run build`. The builder compared the
  built CSS (identical after substituting the variables back) and
  before/after screenshots: no visual change in light mode.

### `4b16eb5` feat(frontend): add dark theme colours and theme toggle

- **What:** `:root.dark` values in `src/index.css` (tuned by role, accent
  scales mirrored); `public/theme-init.js` sets the class before the first
  paint; `useTheme` (light / dark / system, `localStorage`
  `agentshield.theme`, follows the OS and other tabs); `ThemeToggle` in
  the sidebar footer.
- **Why:** a white dashboard glares in dark rooms and on projectors, and
  many people run their OS in dark mode.
- **Verify:** `npm run dev`; use **Theme** at the bottom of the sidebar;
  reload in Dark: no white flash.

### `300b5e7` fix(frontend): make hard-coded colours and accents readable in dark mode

- **What:** a fixed dark scrim for modals (`dark:bg-black/60`), card-
  coloured text fields in dark mode, a favicon that turns light on dark
  tab bars; contrast notes in `index.css` set to measured values.
- **Why:** found in a screen-by-screen dark-mode check: the modal backdrop
  had turned into a near-white veil and native inputs looked off-palette.
- **Verify:** pick Dark, open "Register agent" on Agents & policies (the
  page dims), type in any field.

### `c4b1c62` docs(frontend): document theming and dark mode

- **What:** "Theming and dark mode" in `frontend/README.md`: how it works,
  a colour-role table with light and dark values and contrast, rules for
  new components.
- **Why:** dark mode only keeps working if new screens use the themed
  palettes with the same roles; the Playground was being built next.
- **Verify:** read the section.

### `9c2d63f` feat(frontend): add playground API client and types

- **What:** "9. Playground" types in `src/api/types.ts` and
  `src/api/playground.ts` for the four endpoints; layer switches are sent
  as "only the layers that are off".
- **Why:** a typed client first, so the screen is built on the contract.
- **Verify:** `npm run lint; npm run build`.

### `e6c401f` feat(frontend): add playground call builder with layer switches

- **What:** `CallBuilder` (agent, tool grouped into allowed / not
  allowed, one field per parameter, **Fill example**, **Raw JSON**),
  `ParamField`, `useCallDraft`, `LayerSwitches` with the sandbox banner,
  `SessionBar`.
- **Why:** a non-technical judge needs a form that explains itself; a
  forbidden tool is a valid experiment, so it stays selectable.
- **Verify:** `npm run lint; npm run build` (wired up in `b947721`).

### `f1327ac` feat(frontend): add animated checkpoint pipeline view for playground results

- **What:** `PipelineView` / `CheckpointCard` reveal the 8 checkpoints one
  by one (pass / fail / warn / skip as icon, colour and word; switched-off
  layers dashed); `ResultPanel` with the verdict, where it ran, the "would
  have been blocked at checkpoint N" callout with a button to turn the
  layer back on, and the tool result as text.
- **Why:** the audience must see *where* a call stopped and *why*, in
  their own words.
- **Verify:** `npm run lint; npm run build`.

### `c6623cb` feat(frontend): add real-life cases to the playground

- **What:** `PresetList` (category, OWASP tag, real-world sentence,
  expected outcome, **Run case**, **Load into editor**), `usePresetRun`
  (calls in order in one session), `PresetRun` with "Expected vs what
  happened".
- **Why:** judges trust a demo about something they recognise, with the
  outcome promised before it runs.
- **Verify:** `npm run lint; npm run build`.

### `b947721` feat(frontend): add playground route, navigation and session history

- **What:** `/playground` after Live demo in the sidebar; `PlaygroundPage`
  (Build a call, Protections, What happened, This session's calls,
  Real-life cases, presenter mode); `usePlaygroundSession`; `CallHistory`;
  a 404 catalog shows how to enable dev mode.
- **Why:** puts the pieces together; the agent option was shortened
  ("Support bot · T2") after the visual check found it truncated.
- **Verify:** with a dev backend, open `/playground`, send the example
  `send_email`, change `to` to `attacker@evil.com` (blocked at 3), switch
  the policy engine off and send again.

### `f0343a1` docs(frontend): document the playground screen

- **What:** "Playground (`/playground`)" in `frontend/README.md`: each
  panel, sandbox vs real gateway, the cases, a short live script, where
  the code lives.
- **Why:** the README is where a presenter and the next developer look
  first.
- **Verify:** read the section.

### `5b8fff5` feat(tools): describe tool parameters and example arguments in the registry

- **What:** `ToolParam` and `ToolSpec.parameters` /
  `example_arguments`; `validate_arguments()` returns readable problems
  ("'body' is missing (required by send_email)", "'amount' must be a
  finite number"). Not part of the pinned description hash.
- **Why:** the form needs each tool's parameters; keeping them on the
  `ToolSpec`, with a test that binds them to the real handler signature,
  stops them drifting from the code.
- **Verify:** `pytest -q tests/test_tools.py`

### `8b110ef` feat(playground): add catalog and plain-English checkpoint explanations

- **What:** `app/playground/catalog.py` (agents and allowed tools from the
  active policy, tools from the registry, 7 layers, 8 checkpoints, one
  plain sentence each); `explain.py` (one sentence per step from the real
  status, detail, reasons and the agent's policy; a summary).
- **Why:** the audience is not engineers: "support-bot may only email
  company.com addresses, and evil.com is outside." A failed step never
  gets generic filler.
- **Verify:** `pytest -q tests/test_playground.py`

### `2c4908f` feat(playground): run calls on the real or an isolated gateway with layer toggles

- **What:** `runner.py` routes all-on calls to the real gateway
  (`Gateway.call_tool` gains `auth_detail`: "playground acts as <agent>
  (dev only)") and layer-off calls to the session's `IsolatedGateway`
  (`sessions.py`, `isolated.py`), which mirrors the real policies, a real
  freeze (one way) and tampered descriptions before each call;
  `Gateway.precheck` (steps 2-5 dry, with taint) answers "what would all
  layers have done?" without executing twice. Sessions: cap 20, 30 min
  idle, per-session lock. Contract: `would_be_step`, sandbox approvals,
  separate histories.
- **Why:** switching a layer off on the real gateway would weaken it for
  every agent and let an attack really "email" data.
- **Verify:** `pytest -q tests/test_playground.py`

### `3dc5437` feat(playground): add real-life preset scenarios

- **What:** 9 presets (`presets.py`) with a real-world sentence, the
  expected outcome and `expected_decision` per call; new synthetic mock
  content (poisoned email msg-776, tickets #4817-#4819, a poisoned FAQ
  page). Contract: `calls[].expected_decision`, ids and order.
- **Why:** recognisable stories; the tests run every preset on a fresh
  gateway and all of them in order, so the promised decisions cannot
  drift. No policy was loosened to make a story work; red-team results are
  unchanged.
- **Verify:** `pytest -q tests/test_playground.py -k preset`

### `84606c5` feat(api): expose playground endpoints in dev and test

- **What:** `api/routes/playground.py`; mounted in `main.py` only for
  `dev`/`test`, behind the optional admin token; `app.state.playground`
  created with the router and closed on shutdown; 404 / 422 mapped from
  the runner; the reset path checks the session-id pattern. Backend
  README: 446 tests.
- **Why:** a playground call acts as an agent without its key, which must
  never exist in production.
- **Verify:** `pytest -q tests/test_playground.py`; by hand, the
  PowerShell example in the [backend README](../backend/README.md#playground-devtest-only).

## Phase 13: Playground review rounds

Two rounds of the builder → reviewer → fix loop (as in Phases 4, 7 and
11), each finding its own commit:

1. **Contract-gap round** (`b88aec9` to `8a2a1ed`). Putting the screen and
   the backend together showed what the contract did not cover yet: cases
   run on the real gateway were not repeatable (the first poisoned case
   tainted support-bot for 30 minutes, and a second rehearsal froze it),
   and the screen still guessed expected outcomes from a sentence. The
   backend added `sandbox: true`; the screen switched to
   `expected_decision` / `would_be_step` and runs cases in a fresh
   sandbox.
2. **Review-fix round** (`4fc9e66` to `11a5e7c`). The reviewer read the
   Playground (backend and screen) and the theme code; each finding (wrong verb in
   the "would have been" callout, layers disabled on the server shown as
   on, a send racing "New session", Raw JSON silently changed by the
   form, old Safari, contrast, overclaimed consequences, stale pins in the
   sandbox, noisy sandbox logs) became one `fix` commit, plus one `feat`
   for the missing `would_be_outcome` field.

What the manager verified on the Docker/Postgres stack afterwards: 455
backend tests pass; frontend lint and build are clean; the red-team table
is unchanged (ASR 100 -> 0, Held 16.1, utility 100, FPR 0). The catalog
lists 4 agents, 14 tools, 7 switchable layers and 8 checkpoints. All 9
real-life cases match their `expected_decision` in fresh sandboxes, twice
in a row, and leave the real audit log and agents untouched. support-bot's
`reply_ticket` with an Aadhaar number is allowed in the sandbox with DLP
off ("with all layers on it would have been blocked at checkpoint 4
(Argument guard)") and blocked on the real gateway with every layer on.
Bad input gets a readable 422.

### `b88aec9` feat(playground): let callers force a sandbox run with all layers on

- **What:** `"sandbox": true` runs the call in the session's isolated
  gateway with every layer on. A forced sandbox copies policies and
  tampered descriptions but **not** the real freeze; layer-off calls keep
  mirroring the freeze. Contract section 9 recommends it for presets with a
  fresh session id.
- **Why:** on the real gateway the first poisoned case tainted support-bot
  agent-wide for 30 minutes and two rehearsals froze it before the real
  demo.
- **Verify:** `pytest -q tests/test_playground.py -k sandbox` (every
  preset twice in fresh sandboxes: same decisions, nothing real touched).

### `20a0309` feat(frontend): compare playground cases by expected decision

- **What:** `compareCase()` compares each call's decision with its
  `expected_decision` (the sentence parser stays only as a fallback);
  rows show "✓ expected blocked"; the card list shows the expected
  decision per call up front; the callout takes its checkpoint from
  `would_be_step`.
- **Why:** reading outcome words from a sentence was a guess; the backend
  now sends the real data.
- **Verify:** `npm run lint; npm run build`; run "invoice-bank-change".

### `1e84c1f` feat(frontend): run real-life cases in a fresh sandbox

- **What:** **Run case** sends every call with `sandbox: true` in a fresh
  session, all protections on; **Run with my switches (N off)** plays it
  with the user's switches off; an older backend that ignores the flag is
  reported plainly.
- **Why:** a case is a story and must tell the same story every time
  without touching real agents.
- **Verify:** run "invoice-bank-change" twice: both match and support-bot
  stays active on the Agents page.

### `8a2a1ed` fix(frontend): keep the playground warning dot readable in dark mode

- **What:** the amber "!" dot uses `dark:text-white` (dark on amber) in
  dark mode.
- **Why:** found by checking the Playground in Dark: the "!" almost
  disappeared.
- **Verify:** Theme: Dark, run "invoice-bank-change": checkpoint 7's "!"
  is visible.

### `4fc9e66` fix(frontend): phrase the would-be callout from the reported outcome

- **What:** the callout's verb comes from `would_be_outcome` (guess only
  for older backends); when the stopping layer was not switched off, it
  says "With all protections on, ..." instead of "With <layer> on".
- **Why:** found in code review: taint can block, not only hold, and
  "With Approval gate on" read as if the user had switched it off.
- **Verify:** switch only the policy engine off and send a call the
  policy would hold: the callout starts "With all protections on".

### `bdd9415` fix(frontend): show protections that are off on the server

- **What:** a layer with catalog `enabled: false` is drawn off and locked
  ("Locked: switched off on the server") and named in the banner; it is
  not sent as a switch.
- **Why:** found in review: with a layer disabled in the settings the
  screen still said "All protections on", the one claim a trust demo must
  never get wrong.
- **Verify:** with a catalog layer `"enabled": false`, the switch is
  locked and a call with the other switches on still goes to the real
  gateway.

### `7110c3c` fix(frontend): prevent sends during a playground session reset

- **What:** a session generation counter drops replies from before a
  reset; Send is disabled and says "Starting a new session…" meanwhile.
- **Why:** found in code review: a call sent during "New session" brought
  the old session id (and its history) back.
- **Verify:** with a switch off, click **New session** and try to send at
  once: the button waits, the next call gets a new session id.

### `f3d2e7a` fix(frontend): small playground and theme robustness fixes

- **What:** Raw JSON with empty strings or lists stays in the JSON editor;
  `lib/mediaQuery.ts` falls back to `addListener` (Safari < 14); the
  theme re-reads its preference when another tab clears storage; the off
  switch track is zinc-500.
- **Why:** three review findings: switching to the form silently changed
  the call, old Safari blanked the whole app, and "off" was about 1.5:1
  against the card.
- **Verify:** in Raw JSON type `{"to": [], "subject": "", "body": "x"}`
  and press Form: refused with an explanation.

### `a2b7dba` fix(frontend): keep locked protection switches at full contrast

- **What:** a locked switch keeps full opacity (only the busy state
  fades).
- **Why:** found while checking the previous fixes: `disabled:opacity-50`
  undid the contrast fix exactly where "this protection is off" matters
  most.
- **Verify:** a locked switch looks like a user-switched-off one in both
  themes.

### `4d67d54` feat(playground): report what a disabled layer would have done

- **What:** `would_be_outcome` (`blocked` | `held` | `flagged` | `null`)
  next to `would_be_step`; contract section 9.
- **Why:** the runner knew the outcome but dropped it, so the screen had to
  guess the verb (a ₹5,000 refund with the policy engine off would be
  *held*; taint holds or blocks depending on the policy).
- **Verify:** `pytest -q tests/test_playground.py -k would_be_outcome`

### `f549532` fix(playground): only explain consequences that actually apply

- **What:** "its outgoing messages are now restricted" only when taint is
  on for that agent (and says whether they need approval or are refused);
  in a sandbox the owner "would be alerted (not in this sandbox)".
- **Why:** found in review: the sentence was always shown, even with
  taint off, and a sandbox alerts nobody. The playground must not
  overclaim.
- **Verify:** `pytest -q tests/test_playground.py -k consequences`

### `c65a0b2` fix(playground): mirror real tool pins into the sandbox

- **What:** `sync_from_real` also copies each real tool pin (hash, who,
  when) after mirroring the descriptions.
- **Why:** found in review: after a rug pull was reviewed and
  re-pinned on the real gateway, the sandbox still blocked the tool at
  checkpoint 6, disagreeing with the real system on a layer the user had
  not switched off.
- **Verify:** `pytest -q tests/test_playground.py -k re_pin`

### `127c3bd` fix(playground): show layers disabled on the server

- **What:** an allowed call's summary names every skipped layer and where
  it was switched off ("Allowed with Argument guard (DLP) switched off in
  the server settings."); the catalog reports `layers[].enabled`.
- **Why:** found in review: with `AGENTSHIELD_ENABLE_DLP=false` the
  summary claimed the call "passed every checkpoint".
- **Verify:** `pytest -q tests/test_playground.py -k server`

### `11a5e7c` fix(playground): quieter sandbox logging

- **What:** the would-be dry check uses `pin_status` (no second rug-pull
  WARNING); owner notifications from isolated gateways are logged at INFO
  with `isolated=True`; `sessions.py` documents the lazy idle sweep;
  backend README: 455 tests.
- **Why:** found in review: sandbox runs looked like real incidents
  in the server log.
- **Verify:** `pytest -q tests/test_playground.py -k logging`

### Documentation for the Playground and dark mode

- `e1bcae5` docs: add playground and dark mode to the presenter guide:
  section 4 of [demo-script.md](demo-script.md) (click path, the 9 cases,
  experiments, pitfalls), where it fits in the 5- and 10-minute shows, the
  API key and circuit breaker in plain words, theme tips, Q&A, backup
  plan.
- `c23c13d` docs: document the playground and dark mode in README and
  architecture: README, [architecture.md](architecture.md) (Playground
  design, theming), [threat_model.md](threat_model.md) v1.3, the
  `playground` scope in CONTRIBUTING, the backend README's Playground
  section.
- docs: extend build log with playground and dark mode: Phases 12 and 13
  of this log (this commit).

When you add a commit, add a section here in the same style (or at least for
every `feat` and `fix`), so the log stays the map of the history.
