# AgentShield dashboard (frontend)

React + TypeScript + Tailwind CSS dashboard for the AgentShield gateway:
live events, session replay, human approvals, agents and policies,
red-team results, the architecture diagram, and two dev-only screens for
presentations: the live demo and the playground.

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
                approvals, tools, redteam, demo, playground
  hooks/        useApi (load + poll + abort), useAction (mutations),
                usePolling, useNow, useLiveEvents, usePendingApprovals,
                useDemoRun, useStaggeredReveal, usePresenterMode (live demo),
                useCallDraft, usePlaygroundSession, usePresetRun (playground),
                useTheme (light / dark / system)
  components/   shared building blocks: Layout, Sidebar, Card, StatCard,
                Badge, DecisionBadge, BarRow, StepList, JsonBlock, Modal,
                ConfirmDialog, Button, EmptyState, ErrorState, Spinner, ...
    overview/ replay/ approvals/ agents/ redteam/ demo/ playground/
                panels used by one screen each
  pages/        one file per route; owns data loading and composition
  lib/          format (numbers, ₹, times, hashes), logger, labels,
                pipeline (the 8 steps), approval, auditEvent, events, download,
                demoSamples (scanner presets), injection (score thresholds),
                playgroundArgs / playgroundLayers / playgroundExpected
```

Routes: `/demo` Live demo and `/playground` Playground (dev/test backends only) · `/` Overview · `/sessions` and `/sessions/:sessionId` Session replay ·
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

## Playground (`/playground`)

An interactive simulator for building trust: a manager or judge sends any
tool call as any agent and watches each of the 8 checkpoints decide, then
switches protections off to see what each one contributes. It uses the
dev-only endpoints in section 9 of the API contract; on any other backend
the catalog answers 404 and the page explains how to enable dev mode.

What is on the screen:

1. **Header:** the same "Presenter mode" switch as the Live demo (shared
   setting, 125% zoom).
2. **Build a call** (left):
   - the session: its id (assigned by the backend on the first call),
     "New session", and why calls in one session share history (taint,
     circuit breaker, approvals look at it);
   - agent (tier and status; frozen agents stay selectable and are
     labelled, because "what does a frozen agent get?" is a good live
     question);
   - tool, grouped into the ones this agent's rule book allows and the
     ones it does not (trying a forbidden tool is a valid experiment);
   - one field per catalog parameter: `string` input, `text` textarea,
     `string_list` comma/line-separated input with chips showing exactly
     what is sent, `number`/`integer` number input; "Fill example"; a
     "Raw JSON" editor for power users (and for preset arguments the form
     cannot show);
   - the send button says where the call runs: "Send to the real gateway"
     or "Send to the sandbox". Missing fields and bad JSON are reported
     before sending; a 422/404 from the backend shows its readable
     `detail` next to the button.
3. **Protections** (left): one switch per catalog layer with its plain
   sentence. With any switch off the banner says "Some protections are
   off: this call runs in a safe sandbox copy, the real system is not
   affected." (the backend runs such calls in an isolated gateway and
   never writes them to the real audit log). The switches apply to the
   calls built in the form; real-life cases use them only on request
   (see 6). A layer the server itself runs without (catalog
   `enabled: false`) is shown off and locked ("Switched off on the
   server") and named in the banner, so the screen never claims a
   protection that is not there.
4. **What happened** (right): the 8 checkpoints as cards on a vertical
   line, revealed one by one (700 ms apart; "Show all";
   `prefers-reduced-motion` shows them at once). Each card: number, name,
   the catalog's plain sentence, the status as icon + colour + word
   (pass ✓ green, fail ✗ red, warn ! amber, skip – grey), the response's
   plain explanation and the gateway's technical detail. Checkpoints whose
   layers were switched off are dashed and say "Switched off". Then the
   verdict: outcome, decision badge, `summary`, where it ran (audit entry
   or sandbox), the callout "With <layer> on, this would have been
   blocked (held / flagged) at checkpoint N" (N is the response's
   `would_be_step`) with a button to turn it back on, the tool result as
   plain text (the `<untrusted_data>` wrapper is left visible and
   explained) and links to Session replay (real-gateway calls only) and
   Approvals (only when held on the real gateway: a sandbox approval
   exists only in the sandbox and nobody can approve it, which the panel
   says instead of linking).
5. **This session's calls** (right): newest first with decision badge and
   a "sandbox" tag; click one to see it again (no animation).
6. **Real-life cases** (bottom): one card per preset (category, OWASP
   tag, real-world sentence, expected outcome, expected decision per
   call). "Run case" plays its calls in order in a fresh session in a
   **sandbox copy with every protection on** (`sandbox: true`), so a case
   tells the same story every time and rehearsing it can never freeze a
   real agent (running the blocking cases twice on the real gateway trips
   support-bot's circuit breaker). When some switches are off, "Run with
   my switches" plays the case in the sandbox with those layers off, to
   show what they would have stopped. If an older backend ignores
   `sandbox` and runs the case for real, the run says so. Each call is a
   collapsible row with its full pipeline (blocked / flagged / held rows
   start open). Each row says what was expected for that call (✓ / ✗,
   from the preset's `calls[].expected_decision`), and the run ends with
   "Expected vs what happened", call by call, next to the preset's
   `expected` sentence. Older backends without `expected_decision` fall
   back to reading the outcome words of that sentence
   (`src/lib/playgroundExpected.ts`). "Load into editor" puts the first
   call into the form.

A suggested live script: send the example `send_email` (allowed), change
`to` to `attacker@evil.com` (blocked at checkpoint 3), switch the policy
engine off and send again (sandbox: "would have been blocked at
checkpoint 3"), turn it back on from the callout, then run the "Fake
supplier invoice" case (sandbox, all protections on). Real-gateway calls
from the form show up in Session replay and Approvals like any other agent
traffic; case runs do not.

Code: `src/pages/PlaygroundPage.tsx`, `src/components/playground/`,
`src/hooks/useCallDraft.ts` (form state, form <-> JSON),
`src/hooks/usePlaygroundSession.ts` (session, history, reveal key),
`src/hooks/usePresetRun.ts` (cases), `src/lib/playground*.ts`,
`src/api/playground.ts`.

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
