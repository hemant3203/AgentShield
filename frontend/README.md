# AgentShield dashboard (frontend)

React + TypeScript + Tailwind CSS dashboard for the AgentShield gateway:
live events, session replay, human approvals, agents and policies,
red-team results and the architecture diagram.

The API it talks to is defined in [`../docs/api-contract.md`](../docs/api-contract.md);
`src/api/types.ts` mirrors it field by field.

## Quick start

```bash
cd frontend
npm install
cp .env.example .env.local   # optional, only if the backend is not on :8700
npm run dev                  # http://localhost:5180
```

The backend should be running on `http://localhost:8700` (see `../backend`).
Without it the dashboard still loads and the sidebar shows
"Gateway: unreachable".

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload on port **5180** (fails instead of picking another port) |
| `npm run build` | Type-check (`tsc -b`) and build the production bundle into `dist/` |
| `npm run lint` | ESLint (typescript-eslint, react-hooks); any warning fails |
| `npm run preview` | Serve the built `dist/` on port 5180 |

Run `npm run lint && npm run build` before every commit; both must pass.

## Ports and the `/api` proxy

The app only ever calls relative URLs under `/api`, so the browser talks to a
single origin and no CORS setup is needed.

| Where | Dashboard | `/api/*` goes to |
|---|---|---|
| `npm run dev` | http://localhost:5180 | `VITE_API_PROXY_TARGET` (default `http://localhost:8700`), `/api` prefix stripped |
| Docker | host **8780** → container 80 (nginx) | `http://backend:8700/` on the compose network, `/api` prefix stripped |

So `/api/v1/health` becomes `<backend>/v1/health` in both cases. The proxy is
configured in `vite.config.ts` (dev) and `nginx.conf` (Docker).

```bash
docker build -t agentshield-dashboard .
docker run --rm -p 8780:80 agentshield-dashboard   # API needs the backend on the same network
```

## Admin token

Dashboard endpoints are open in `dev`. If the backend runs with
`AGENTSHIELD_ADMIN_TOKEN` set, every dashboard request needs the
`X-Admin-Token` header. The token is deliberately **not** built into the
bundle (anything in the bundle is public). Store it in your browser instead:
open the dashboard, open the browser console and run

```js
localStorage.setItem('agentshield.adminToken', '<the token>');
```

then reload. `src/api/client.ts` adds the header to every request.
Remove it with `localStorage.removeItem('agentshield.adminToken')`.

## Folder layout

```
src/
  api/          client.ts (request<T>, ApiError), types.ts (the contract),
                one module per resource: overview, sessions, agents,
                approvals, tools, redteam
  hooks/        useApi (load + poll + abort), useAction (mutations),
                usePolling, useNow, useLiveEvents, usePendingApprovals
  components/   shared building blocks: Layout, Sidebar, Card, StatCard,
                Badge, DecisionBadge, BarRow, StepList, JsonBlock, Modal,
                ConfirmDialog, Button, EmptyState, ErrorState, Spinner, ...
    overview/ replay/ approvals/ agents/ redteam/
                panels used by one screen each
  pages/        one file per route; owns data loading and composition
  lib/          format (numbers, ₹, times, hashes), logger, labels,
                pipeline (the 8 steps), approval, auditEvent, events, download
```

Routes: `/` Overview · `/sessions` and `/sessions/:sessionId` Session replay ·
`/approvals` and `/approvals/:approvalId` · `/agents` (`?agent=<id>`) ·
`/redteam` · `/architecture`.

## Conventions

- **Types come from the contract.** Add or change a field in
  `src/api/types.ts` in the same pull request as `docs/api-contract.md`.
  Request bodies use `satisfies <XRequest>` so the compiler checks them.
- **Logging:** use `logger` from `src/lib/logger.ts`, never `console`
  (ESLint enforces it). `debug` only prints in dev builds; `info`, `warn`
  and `error` always print. `request()` logs HTTP and network failures once
  per endpoint until it works again, so polling does not flood the console.
- **Untrusted output:** tool results and arguments can contain injected text
  or markup. Render them as React text (`JsonBlock`), never with
  `dangerouslySetInnerHTML` / `innerHTML`.
- **No fake numbers:** when data is missing show `–` (or `__` for metrics
  we have not measured yet), never sample values.
- **Accessibility:** buttons are at least 44px tall (`min-h-touch`),
  decisions are shown by shape (solid / outlined / dashed / grey) rather than
  colour, dialogs trap focus, and every form field has a label.
- **Styling:** Tailwind utility classes only; `src/index.css` is the single
  CSS file. Palette: zinc greys, white cards with zinc-300 borders, blue-600
  for the one primary action per screen.
- **Commits:** Conventional Commits with scope `frontend` (or `docker`), see
  [`../CONTRIBUTING.md`](../CONTRIBUTING.md).
