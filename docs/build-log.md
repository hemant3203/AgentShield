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
| 4 Review fixes | `52d05e4` to `d8b3d1f` | fixes from the code review, refactor, frontend README |
| 5 Packaging & CI | `c0919a1` to `d68b515` | docker-compose, GitHub Actions, first policy fix from red-team data |
| 6 Documentation | after `d68b515` | README, guides, this log, threat model |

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

## Phase 4: Review fixes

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

Written after `d68b515`; see `git log` for their hashes.

- `docs: write project README with quick start, demo and results`:
  root README with the real red-team table.
- `docs(backend): add backend developer guide`: `backend/README.md`.
- `docs: add build log explaining every commit`: this file.
- `docs: add threat model v1`: `docs/threat_model.md`.
- `docs: update architecture status and add team workflow guide`:
  `docs/architecture.md` and `docs/team-workflow.md`.

When you add a commit, add a section here in the same style (or at least for
every `feat` and `fix`), so the log stays the map of the history.
