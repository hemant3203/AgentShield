# Contributing to AgentShield

This file explains how we work together on the repo so each of us can follow
what the other changed, and why.

## Branches

| Branch | Purpose |
|---|---|
| `main` | Always runnable. Only merged through pull requests. |
| `feature/<short-name>` | New work, e.g. `feature/dlp-presidio` |
| `fix/<short-name>` | Bug fixes |
| `docs/<short-name>` | Documentation only |

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <what changed, imperative, max ~72 chars>

<why it changed and anything the reviewer must know>
```

**Types:** `feat`, `fix`, `test`, `docs`, `refactor`, `chore`, `ci`, `build`, `perf`

**Scopes we use:**

| Scope | Folder / area |
|---|---|
| `repo` | root files (README, .gitignore, compose) |
| `backend` | general FastAPI app, config, logging, db |
| `gateway` | the 8-step pipeline and its layers |
| `policy` | policy engine and policy YAML files |
| `guards` | DLP and injection guards |
| `tools` | mock services and tool registry |
| `api` | REST endpoints used by the dashboard |
| `redteam` | attack/benign suites and runner |
| `demo` | scripted demo agent (`backend/demo_agent/`) and live demo backend (`backend/app/demo/`) |
| `playground` | playground backend (`backend/app/playground/`, dev/test only): catalog, explanations, sandbox runner, presets |
| `frontend` | React dashboard (including the `/demo` and `/playground` screens and theming) |
| `docker` | Dockerfiles and docker-compose |
| `scripts` | helper scripts in `scripts/` (e.g. `demo.ps1`, the live demo launcher) |
| `ci` | GitHub Actions |

**Rules**
1. One logical change per commit. A commit should build and its tests should pass.
2. The body explains *why*, not just *what*.
3. If a commit adds a pipeline layer, its tests go in the same commit.

Example:

```
feat(guards): add DLP argument guard with Aadhaar/PAN detectors

Aadhaar numbers are validated with the Verhoeff checksum so random
12-digit numbers (order ids, phone numbers) are not flagged.
```

## Code style

- **Python:** type hints everywhere, docstrings on every module and public
  function, `logging` (never `print`) through `app.core.logging.get_logger`.
  Formatted with `ruff format`, linted with `ruff check`.
- **TypeScript/React:** functional components, typed API responses in
  `src/api/types.ts`, Tailwind utility classes only (no separate CSS files
  except `index.css`).
- Comments explain intent and security reasoning, not the obvious.

## Before you push

```bash
# backend
cd backend && pytest -q && ruff check .

# frontend
cd frontend && npm run lint && npm run build
```
