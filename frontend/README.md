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
                useDemoRun, useStaggeredReveal, usePresenterMode (live demo),
                useTheme (light / dark / system)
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

## Theming and dark mode

The dashboard has a light and a dark theme. The **Theme** control at the
bottom of the sidebar offers Light / Dark / System; the default is System,
which follows the operating system (`prefers-color-scheme`) and switches
live when it changes. The choice is stored in `localStorage` as
`agentshield.theme` and shared across open tabs.

How it works:

1. **Colours are CSS variables.** `tailwind.config.js` redefines the
   `zinc`, `blue`, `red`, `emerald` and `amber` scales (50-950) and `white`
   as `rgb(var(--color-<name>-<shade>) / <alpha-value>)`. Class names stay
   the same (`bg-zinc-100`, `text-blue-700`, `bg-zinc-900/40` all work).
2. **Light values** are generated from Tailwind's default palette by a small
   plugin in `tailwind.config.js`, so light mode looks exactly as before.
   **Dark values** are in `src/index.css` under `:root.dark`, tuned by role:
   `white` = card surface, `zinc-100`/`zinc-50` = page and inset wells,
   `zinc-200..400` = hairlines and borders, `zinc-500..950` = text. Accent
   scales are mirrored (shade N takes Tailwind's 1000-N), so text shades get
   lighter and pale tints become deep tinted surfaces.
3. **Switching** = the `dark` class on `<html>` (`darkMode: 'class'`).
   `public/theme-init.js` sets it before the first paint (a blocking,
   same-origin script in `<head>`, so there is no white flash and it works
   under a `script-src 'self'` CSP); `src/hooks/useTheme.ts` keeps it in sync
   afterwards and sets `color-scheme` so native controls and scrollbars
   match. Keep the two files' logic in step.
4. **The toggle** is `src/components/ThemeToggle.tsx` (a `SegmentedControl`
   with `aria-pressed` buttons).

**New components get dark mode for free** as long as they use the themed
palettes with the usual roles:

| Use | Class | Light | Dark |
|---|---|---|---|
| Page background | `bg-zinc-100` | #f4f4f5 | #111114 |
| Card / panel | `bg-white` + `border-zinc-300` | white | #1c1c21 |
| Inset well (code, hints) | `bg-zinc-50` / `bg-zinc-100` | light grey | darker than the card |
| Body / secondary / hint text | `text-zinc-900` / `-600` / `-500` | dark greys | light greys (15:1 / 8.6:1 / 6.1:1 on a card) |
| Control border | `border-zinc-400` | #a1a1aa | #6c6c75 |
| Solid "inverted" fill | `bg-zinc-900 text-white` | black, white text | near-white, dark text |
| Primary button | `bg-blue-600 text-white` | blue, white text | light blue, dark text |
| Danger / success text | `text-red-600`, `text-emerald-700` | | lightened, AA on dark |
| Tinted badge | `bg-red-50 text-red-800` | pale red | deep red, light text |

Rules:

- Do **not** use other palettes (`gray`, `slate`, `green`, `yellow`, ...),
  hex values, or inline `style={{ color }}`: they do not follow the theme.
  Add a palette to `THEMED_PALETTES` in `tailwind.config.js` (and its dark
  values to `src/index.css`) if you really need one.
- `text-white` means "the card colour", not literally white: it is right on
  solid zinc-900 / blue-600 / red-600 / emerald-600 fills, wrong on a photo.
- `black` is not themed. Use it only for things that must stay dark in both
  themes, such as the modal scrim (`dark:bg-black/60`).
- SVG icons should use `stroke="currentColor"` / `fill="currentColor"`.
- Use a `dark:` variant only when a component needs a different *class* in
  dark mode, not just a different colour (the modal scrim is the one case).
- Check new screens in both themes: pick Dark in the sidebar, or in Chrome /
  Edge DevTools use Rendering > "Emulate CSS prefers-color-scheme" with the
  toggle on System.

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
  for the one primary action per screen. Stick to the themed palettes so
  dark mode works (see "Theming and dark mode").
- **Commits:** Conventional Commits with scope `frontend` (or `docker`), see
  [`../CONTRIBUTING.md`](../CONTRIBUTING.md).
