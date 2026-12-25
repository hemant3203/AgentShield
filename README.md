# AgentShield

**A zero-trust security and governance gateway for tool-using AI agents.**

Every tool call an AI agent makes passes through AgentShield first. The gateway
checks who the agent is, enforces a default-deny policy, blocks data leaks,
detects prompt injection in what the agent reads, asks a human before risky
actions, freezes misbehaving agents, and writes a tamper-evident audit log.

> Status: work in progress. See the commit history for the step-by-step build.

## Repository layout

```
AgentShield/
├── backend/      # Python 3.11 · FastAPI gateway, mock tools, red-team suite
├── frontend/     # React · Vite · TypeScript · Tailwind dashboard
├── docs/         # architecture, threat model, API notes
└── CONTRIBUTING.md
```

More details are added to this README as each part lands.
