# AgentShield dashboard (frontend)

React + TypeScript + Tailwind CSS dashboard for the AgentShield gateway:
live events, session replay, human approvals, agents and policies,
red-team results, the architecture diagram, and a live demo screen for
presentations.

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
                approvals, tools, redteam, demo
  hooks/        useApi (load + poll + abort), useAction (mutations),
                usePolling, useNow, useLiveEvents, usePendingApprovals,
                useDemoRun, useStaggeredReveal, usePresenterMode (live demo)
  components/   shared building blocks: Layout, Sidebar, Card, StatCard,
                Badge, DecisionBadge, BarRow, StepList, JsonBlock, Modal,
                ConfirmDialog, Button, EmptyState, ErrorState, Spinner, ...
    overview/ replay/ approvals/ agents/ redteam/ demo/
                panels used by one screen each
  pages/        one file per route; owns data loading and composition
  lib/          format (numbers, ₹, times, hashes), logger, labels,
                pipeline (the 8 steps), approval, auditEvent, events, download,
                demoSamples (scanner presets), injection (score thresholds)
```

Routes: `/demo` Live demo (dev/test backends only) · `/` Overview · `/sessions` and `/sessions/:sessionId` Session replay ·
`/approvals` and `/approvals/:approvalId` · `/agents` (`?agent=<id>`) ·
`/redteam` · `/architecture`.

## Live demo (`/demo`)

A screen for presenting AgentShield to a manager or hackathon judges. It
uses the dev-only endpoints in section 8 of the API contract, which the
backend mounts only when `AGENTSHIELD_ENVIRONMENT` is `dev` or `test`.
On any other backend the page shows how to enable it instead of an error.

What is on the screen, top to bottom:

1. **Header:** "Presenter mode" scales the page by 125% for projectors
   (CSS `zoom`, because the dashboard sizes text in px; remembered in
   `localStorage` as `agentshield.demo.presenterMode`). "Reset demo"
   (after a confirmation) calls `POST /v1/demo/reset`, which wipes the audit
   log, approvals and policy edits and re-seeds the demo agents. It is
   disabled while an attack is running.
2. **How to present this:** a collapsed four-step script.
3. **Pick an attack:** one card per scenario from `GET /v1/demo/scenarios`.
4. **Launch:** runs the scenario with `protected: false` (isolated
   gateway, every layer off, nothing audited), then `protected: true` (the
   real gateway). The left column plays its steps one by one (600 ms apart),
   then the right column; "Show all" skips the animation and
   `prefers-reduced-motion` turns it off. Each column ends with the verdict
   and the measured impact, red when the attacker succeeded and green when
   the attack was stopped. Evidence boxes say "Hidden text found" (text a
   human reader could not see), "Suspicious text found" (a visible line the
   guard flagged) or "Flagged text" (older backend that sends no
   `evidence_kind`). The protected column links to its session replay and,
   when a call was held, to that request in Approvals. Launch is disabled
   while a reset is running.
5. **Try your own attack:** scans any text with `POST /v1/demo/scan`
   (20,000 characters max) and shows the injection score against the
   server's flag and quarantine thresholds (sent in the scan response;
   the defaults 0.5 and 0.97 are used only if an older backend omits them),
   the signals, the hidden text it revealed and the personal data found. Presets in `src/lib/demoSamples.ts`
   cover hidden CSS, zero-width characters, base64, HTML comments and a
   synthetic Aadhaar number.

If the backend answers **409** to a run or reset (another protected run
or reset is in progress, e.g. from a second tab, or a demo agent is
missing), the page shows a calm inline note ("Another demo run is in
progress, try again in a moment", or the backend's advice to reset)
instead of an error. Results are announced to screen readers through
always-mounted live regions.

After a protected run and after a reset, the page fires the same
approvals-changed event as the Approvals screen, so the sidebar badge
updates at once (refund-fraud creates a pending approval).

Code: `src/pages/LiveDemoPage.tsx`, `src/components/demo/`,
`src/hooks/useDemoRun.ts` (runs both sides, drops stale replies),
`src/hooks/useStaggeredReveal.ts`, `src/api/demo.ts`.

Running a demo: start the stack with the backend in dev mode, open
`/demo`, switch on presenter mode, launch `data-exfiltration`, then
`refund-fraud` and decide its approval, then let someone scan their own
text. Press "Reset demo" before the next audience. The full presenter
script (timings, talking points, judge questions, backup plan) is
[`../docs/demo-script.md`](../docs/demo-script.md); `scripts/demo.ps1` starts
the Docker stack and opens this page in one command.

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
