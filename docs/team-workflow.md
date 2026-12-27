# Team workflow

How this repository was built, and how the two of us should continue it.

## 1. How the first version was built

The first version (everything up to `d68b515`, plus the documentation
commits after it) was built with an AI coding assistant organised as a small
team of agents, each with one job:

| Role | Job | Output |
|---|---|---|
| **Manager** | split the plan into tasks, fixed the shared API contract first, started the other agents, checked their results (tests, lint, red-team numbers, ports) and merged their branches in order | `docs/api-contract.md`, task briefs, the merged branch |
| **Backend builder** | the FastAPI gateway, mock tools, policies, red-team suite, demo agent, backend Dockerfile | `backend/` |
| **Frontend builder** | the React dashboard and its Dockerfile / nginx config | `frontend/` |
| **Code reviewer** | read each change for correctness, security, comments and logging, and reported findings | the `fix(...)` and `refactor(...)` commits |
| **Writer** | documentation for every step | README files, `docs/` |

How it worked in practice:

1. **Contract first.** `docs/api-contract.md` (`4fe51bc`) was written before
   either side was built, so the backend and the dashboard could be developed
   at the same time against the same shapes.
2. **Parallel git worktrees.** The backend and frontend builders each worked
   in their own `git worktree` on their own branch, so they never edited the
   same checkout. Each commit was one logical change with its tests, using
   Conventional Commits and a body that explains why.
3. **Merge in order.** The manager cherry-picked the branches, in order, onto
   `feature/agentshield-foundation`, which therefore has a linear history.
   [build-log.md](build-log.md) explains every commit on that branch.
4. **Review → fix loop.** The reviewer read the finished work and listed
   findings. Each accepted finding became its own small `fix(...)` commit that
   names the problem ("Found in code review: ..."), so the history shows what
   was wrong and why it changed. The dashboard went through this loop in
   Phase 4 of the build log, the backend in Phase 7: the reviewer numbered
   its findings (M1 to M6, S1 to S8), the backend builder fixed them one
   commit per finding with a regression test, and the body of each fix
   starts with the finding number (`git log --grep "Code review"`).
   Problems found by running things or by writing the docs were handled the
   same way, for example `8d75eeb` (taint with approvals disabled),
   `d68b515` (the one false positive from the first red-team run) and
   `da9148c` (the `reply_ticket` gap found while writing the threat model).
5. **Verification before merge.** Backend tests, `ruff`, the red-team gate and
   the frontend lint + build were run before the branches were merged, and
   every commit message says how to test it. Anything that could not
   be run at the time (the Docker builds, because Docker Desktop was not
   running) was said so in the commit message and the README instead of
   being claimed. The Docker stack has since been verified with Docker
   Desktop on Windows (compose, Postgres 16) while building the live demo.

The commits carry a human author plus a `Co-Authored-By` line for the AI
assistant. Treat the code like code from any new teammate: read it, question
it, and change it when it is wrong.

## 2. How we continue

### Branches

One branch per module or fix, created from the latest
`feature/agentshield-foundation` (or `main` once it is merged):

```powershell
git switch feature/agentshield-foundation
git pull
git switch -c feature/m4-classifier
```

Naming: `feature/<module>-<short-name>`, `fix/<short-name>`,
`docs/<short-name>` (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

### Commits

- Conventional Commits with the scopes in CONTRIBUTING.md, e.g.
  `feat(guards): add Presidio recognisers for Indian ids`.
- One logical change per commit; its tests in the same commit.
- The body says **why**, anything the reviewer must know, and **how to
  test**. Look at any commit in [build-log.md](build-log.md) for the style.
- Add a short section for your commit to `docs/build-log.md`.

### Pull requests

- Open a PR into the integration branch; the other person reviews it. No
  direct pushes.
- The PR description lists what changed, how you tested it, and any contract
  or schema change.
- CI (`.github/workflows/ci.yml`) must be green. It runs on every PR and on
  every push to `main`, `feature/**` and `fix/**`, so you see results before
  opening the PR.
- Small PRs get reviewed faster: one module step per PR.

### Keep the contract in sync

`docs/api-contract.md` is the agreement between backend and dashboard. Any
change to an endpoint, a field or an enum updates, in the **same PR**:

1. `docs/api-contract.md`,
2. the pydantic schema in `backend/app/schemas/`,
3. `frontend/src/api/types.ts`,
4. tests on both sides.

If you change `backend/app/db/models.py`, say so in the PR: the other person
must delete `backend/agentshield.db` after pulling (no migrations yet).

### Run CI locally before pushing

```powershell
# backend/
.venv\Scripts\ruff check .
.venv\Scripts\ruff format --check .
.venv\Scripts\python -m pytest -q
.venv\Scripts\python -m redteam.runner --max-asr 0

# frontend/
npm run lint
npm run build
```

If the red-team gate fails, a change let an attack through. Fix the gateway;
do not delete or weaken the attack case.

### Documentation rules

- Update the README results table only from a real `python -m redteam.runner`
  run, and say what changed.
- Update [architecture.md](architecture.md) (module status) and
  [threat_model.md](threat_model.md) when a module or a trust assumption
  changes.
- Never commit secrets, real customer data, `.env` files or local planning
  material (`.gitignore` covers the usual cases).

## 3. Suggested next tasks

Taken from the roadmap and the open risks in the threat model. Pick one
each, one branch each.

| Area | Task | Module |
|---|---|---|
| Backend | key rotation and revocation endpoint (today freezing the agent is the only cut-off) | M2 |
| Backend | anchor the audit `head_hash` outside the database (detects tail truncation) | M8 |
| Backend | Redis for rate-limit windows shared across replicas | M3 |
| Frontend + backend | real logins (SSO / OIDC) so `decided_by` is the verified approver, not free text | M6 / M9 |
| Backend | Alembic migrations (first migration = current schema) | infra |
| Backend | trained injection classifier behind the existing `Classifier` interface, evaluated with the runner's detector table | M4 |
| Backend | AgentDojo / InjecAgent integration with a real model | M10 |
| Frontend | screenshots of the live demo for the README and slides (`docs/images/`, list in [demo-script.md](demo-script.md#8-backup-plan)) | M9 |
| DevOps | run `scripts/demo.ps1` on a second machine (and on Linux/macOS with plain `docker compose`), note anything that breaks | packaging |
| Backend | MCP proxy mode | M11 |
