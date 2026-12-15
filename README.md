# Fleet Bridge (`Ensemble × OpenUI`)

> **Every answer is a cockpit.**  
> Built for **Burn The Chat (OpenUI Buildathon · Application / Slow Burn Track)**.  
> Target public repository: `https://github.com/s546126/ensemble-openui` (placeholder until push).

Fleet Bridge is an independent MIT-licensed multi-agent command, quota scheduling, and permission-gate cockpit powered by [`@openuidev/react-lang`](https://www.npmjs.com/package/@openuidev/react-lang), [`@openuidev/react-ui`](https://www.npmjs.com/package/@openuidev/react-ui), and the [`nwverse/ensemble`](https://github.com/nwverse/ensemble) JSON-RPC & SSE protocol.

---

## Architecture: Zero-Flicker ID-Bound OpenUI + SSE Refetch

```mermaid
flowchart LR
  User["Operator Prompt / Tab"] --> Streamer["OpenUI Lang Streamer (Scripted or BYOK)"]
  Streamer -->|"Layout Skeleton + Entity IDs ONLY"| Renderer["@openuidev/react-lang <Renderer>"]
  Renderer -->|"10 Custom Components bind by ID"| Store["Zustand Fleet Store"]
  Renderer -->|"Explicit User Click -> onAction()"| Gate["RPC Whitelist Gate"]
  Gate -->|"Mode 1: Local Loopback BFF (no X-Forwarded-*)"| Hub["personal-agent-club serve -demo (127.0.0.1:7655)"]
  Gate -->|"Mode 2: Browser Sandbox"| Offline["Offline State Machine + Pseudo-SSE"]
  Hub -->|"event: agentsrc.updated {session_keys}"| Store
  Offline -->|"event: agentsrc.updated {session_keys}"| Store
  Store -->|"Targeted in-place refetch (zero screen re-parse)"| Renderer
```

### Key Architectural Principles
1. **LLM emits layout & IDs only**: OpenUI Lang streams pure component skeletons (`FleetScreen`, `TriageQueue`, `VerdictMatrix`, `DispatchPlanner`, `BreakerPanel`, etc.) referencing `accountId` / `sessionKey`.
2. **In-place SSE refresh**: When `event: agentsrc.updated` arrives with `{"session_keys":[...]}`, the store refetches only the affected entities and updates mounted components in-place—never regenerating the screen.
3. **10 Custom OpenUI Components**:
   - `FleetPulse` · `GateDial` · `QuotaGauge` · `TriageQueue` · `BlockerCard`
   - `LeaseLedger` · `DispatchPlanner` · `VerdictMatrix` · `BreakerPanel` · `SessionPeek`
4. **4 Core Interactive Cockpit Screens**:
   - **S1 · Blocker Triage (`TriageQueue` / `BlockerCard`)**: Safe cards (`go test ./...`) + Redline `UNSAFE` cards (`git push --force`), TOCTOU `card_fingerprint` mismatch protection, smooth fallback to `A/B/C` text replies when a hub returns `unsupported` for `club.actions.read`, and `FollowLease` session continuation grants.
   - **S2 · Multi-Agent Verdict Matrix (`VerdictMatrix`)**: Side-by-side comparison across Verdict, Evidence, Risk, Latency, Quota Cost, and Tool Calls; one-click **Adopt Winner** (`agentsrc.send` to winner + `agentsrc.mark_read` others) or **Ask All**.
   - **S3 · Quota Preflight & Safe Dispatch (`DispatchPlanner`)**: Ranks candidates by 5-level control gate (`off / read / confirm / follow / auto`) and multi-window quota buckets (`5h / day / week / month` × `requests / credits`), greying out `off/read` and exhausted accounts with explicit reasons before `club.sessions.start`.
   - **S4 · Circuit Breaker & Reroute (`BreakerPanel` + `GateDial` + `QuotaGauge` + `LeaseLedger` + `SessionPeek`)**: Pause exhausted accounts, switch models (`club.accounts.models` → `club.accounts.update`), downgrade control gates (triggering hub-side auto-revocation of active `FollowLease`s), and reroute workloads via a fresh handoff session on a backup account.

---

## Dual-Mode Quick Start

### Mode 1: Pure Browser Offline Sandbox + Optional BYOK (Zero Key, < 3s)

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. Everything works immediately with zero API keys using sanitized synthetic fixtures (`*.example` domains, `synth-cred-*` refs), an in-browser JSON-RPC state machine, pseudo-SSE `agentsrc.updated` events, and token-by-token OpenUI Lang streaming.  
To use your own OpenAI-compatible model for live OpenUI Lang generation, click **BYOK** in the top bar (stored strictly in `sessionStorage`, never persisted to disk).

### Mode 2: Local Live Hub (`personal-agent-club serve -demo`)

```bash
# Ensure `personal-agent-club` is on PATH (or set ENSEMBLE_BIN=/path/to/personal-agent-club)
npm run live
```

The Vite local BFF middleware (`server/ensembleBffPlugin.ts`):
- Spawns `personal-agent-club serve -demo -listen 127.0.0.1:7655`
- Captures the one-time local key from stderr in memory only (**never logs or exposes the key to stdout, logs, or the browser**)
- Forwards `/api/ensemble/rpc` and `/api/ensemble/events` with `Host: 127.0.0.1:7655`, `X-Ensemble-Web: 1`, and `X-Ensemble-Local-Key`, strictly omitting all `X-Forwarded-*` / `Forwarded` / `Via` / `CF-*` / `Tailscale-*` headers
- Enforces an explicit RPC whitelist blocking `accounts.add/remove/replace_credential`, `import`, `logins.*`, `settings.set`, and `open_browser`

---

## Verification & Quality Gates

```bash
npm run scan:secrets   # Privacy & secret deny-list scan (0 hits)
npm test               # Vitest unit tests (whitelist, state machine, OpenUI Lang parser)
npm run build          # TypeScript strict check + Vite production bundle
npm run e2e            # Headless Chromium Playwright E2E across S1-S4 + screenshots in artifacts/
```

---

## 60-Second Demo Video Storyboard

| Time | Beat | On-Screen Action |
|---|---|---|
| **0–5s** | Hook | Title card: *"6 AI Agents. 3 Blocked. 1 Quota Exhausted."* |
| **5–15s** | S1 Blocker Triage | Type `"Who's blocked?"` → `TriageQueue` streams in; `git push --force` flagged red `UNSAFE REDLINE`, `go test ./...` flagged `SAFE ELIGIBLE`. |
| **15–25s** | Live RPC + SSE | Click **Allow** on `go test ./...` → card updates in-place to `RUNNING`, top-right SSE pulse badge flashes (`agentsrc.updated`). |
| **25–35s** | S2 & S3 | Open `DispatchPlanner` (Groq `0/14400` & Dots `READ` greyed out with reasons) → switch to `VerdictMatrix` and click **Adopt Winner**. |
| **35–48s** | S4 Circuit Breaker | Open `BreakerPanel`, pause Groq, downgrade Gemini Tasks from `FOLLOW` → `READ` and watch `LeaseLedger` auto-revoke its `FollowLease` in-place. |
| **48–55s** | Real Go Engine | Brief terminal cut showing `personal-agent-club serve -demo` (local key redacted) — *"Real Go Engine · Zero Account Setup"*. |
| **55–60s** | Outro | Fleet Bridge logo, `github.com/s546126/ensemble-openui`, tagline: **"Every answer is a cockpit."** |

---

## License

MIT — see [LICENSE](./LICENSE).
