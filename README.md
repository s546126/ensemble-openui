# Fleet Bridge (`Ensemble × OpenUI`)

> **Every answer is a cockpit.**  
> Built for **Burn The Chat (OpenUI Buildathon · Application / Slow Burn Track)**.  
> Repository: [`github.com/s546126/ensemble-openui`](https://github.com/s546126/ensemble-openui) · MIT licensed.

Fleet Bridge is an independent MIT-licensed multi-agent command, quota scheduling, and permission-gate cockpit powered by [`@openuidev/react-lang`](https://www.npmjs.com/package/@openuidev/react-lang), [`@openuidev/react-ui`](https://www.npmjs.com/package/@openuidev/react-ui), and the [`nwverse/ensemble`](https://github.com/nwverse/ensemble) JSON-RPC & SSE protocol.

| S1 · Blocker Triage | S2 · Verdict Matrix |
|---|---|
| ![S1 Blocker Triage: UNSAFE redline force-push card next to a SAFE go test card resolved in place via SSE](./artifacts/s1-triage.png) | ![S2 Verdict Matrix: three agents compared on verdict, evidence, risk, latency, quota cost and tool calls with Adopt Winner](./artifacts/s2-verdict.png) |
| **S3 · Quota Preflight & Safe Dispatch** | **S4 · Circuit Breaker & Reroute** |
| ![S3 Dispatch Planner: OFF and READ or exhausted accounts greyed out with explicit reasons before club.sessions.start](./artifacts/s3-dispatch.png) | ![S4 Breaker Panel: paused account, gate downgrade and FollowLease auto-revoked in the Lease Ledger](./artifacts/s4-breaker.png) |

**Live hub (real `personal-agent-club serve -demo`, ensemble `main` @ `8861f34`, PR #146):** the real `git push --force` card renders as `UNSAFE REDLINE` (`auto_confirm_redline.reason = remote_publish_forbidden`) and a stale `card_fingerprint` is refused by the hub with `409 FINGERPRINT_MISMATCH`:

![Live hub: real redline card from serve -demo, TOCTOU probe refused with FINGERPRINT_MISMATCH](./artifacts/s1-live-pr146.png)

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

The **Offline Judge Tour** sits under the scenario tabs: each step names what to watch for, **Next** walks S1 → S4, and **Replay** remounts the current screen. Approval cards animate from pending to an **Approved** / **Denied** stamp, and the decision trail under the queue can **Undo** a sandbox decision so the card returns to pending. Live hub receipts stay settled.

To use your own OpenAI-compatible model for live OpenUI Lang generation, click **BYOK** in the top bar (stored strictly in `sessionStorage`, never persisted to disk).

### Mode 2: Local Live Hub (`personal-agent-club serve -demo`)

Requires an Ensemble build that includes [nwverse/ensemble#146](https://github.com/nwverse/ensemble/pull/146) (synthetic confirmation cards in `serve -demo`, `main` ≥ `8861f34`):

```bash
git clone --depth 1 https://github.com/nwverse/ensemble /tmp/ensemble
(cd /tmp/ensemble && go build -o personal-agent-club ./cmd/personal-agent-club)
ENSEMBLE_BIN=/tmp/ensemble/personal-agent-club npm run live
```

`serve -demo` is fully in-memory: no accounts, no credentials, no data directory, and resolving a card only appends a synthetic receipt (nothing is executed).

The Vite local BFF middleware (`server/ensembleBffPlugin.ts`):
- Spawns `personal-agent-club serve -demo -listen 127.0.0.1:7655`
- Captures the one-time local key from stderr in memory only (**never logs or exposes the key to stdout, logs, or the browser**)
- Forwards `/api/ensemble/rpc` and `/api/ensemble/events` with `Host: 127.0.0.1:7655`, `X-Ensemble-Web: 1`, and `X-Ensemble-Local-Key`, strictly omitting all `X-Forwarded-*` / `Forwarded` / `Via` / `CF-*` / `Tailscale-*` headers
- Enforces an explicit RPC whitelist blocking `accounts.add/remove/replace_credential`, `import`, `logins.*`, `settings.set`, and `open_browser`

### Live wire contract (verified against PR #146)

| RPC / event | Real hub shape | Cockpit mapping |
|---|---|---|
| `club.actions.read` | `{action: {kind: "run_command" \| "choice", command, prompt, options[], card_fingerprint, safe_eligible, safe_reason, auto_confirm_redline: {pass, reason}}}` or `{action: null}` | `run_command → command`; `UNSAFE REDLINE` when `auto_confirm_redline.pass === false` (reason shown); choice options answered as 1-based `option:N` |
| `club.actions.read` on a provider without cards | HTTP 501 `{code: "unsupported"}` | Per session only — other providers' cards keep loading |
| `club.actions.resolve` `{session_key, decision, card_fingerprint}` | 200 `{resolved, settled, cardFingerprint}`; 409 `{code: "conflict", reason: "FINGERPRINT_MISMATCH" \| "NO_PENDING_ACTION"}` | TOCTOU shake + toast + targeted refetch of the live card |
| `GET /v1/spaces/default/events` | `event: agentsrc.updated` `data: {"session_keys": [...]}` | Refetch only those sessions; card flips to `Synced in-place` |
| `agentsrc.sessions` / `agentsrc.messages` | camelCase sessions with `status` + `pendingActionFingerprint`; messages as `blocks[]` (`text` / `tool-call`) | Only `waiting` / fingerprinted sessions are probed for cards; blocks flattened to text + tool-call receipts |

In live mode each card also offers **Probe TOCTOU (stale fp)**: it answers `deny` with a deliberately stale fingerprint, so the real hub must refuse with `409 FINGERPRINT_MISMATCH` (a `deny` can never execute anything, even against a misbehaving hub).

---

## Verification & Quality Gates

```bash
npm run scan:secrets   # Privacy & secret deny-list scan (0 hits)
npm run typecheck      # TypeScript project build
npm run lint           # ESLint on src/
npm test               # Vitest: whitelist, state machine, approval transitions, OpenUI components, PR #146 live wire contract
npm run build          # TypeScript strict check + Vite production bundle
npm run e2e            # Headless Chromium Playwright E2E across S1-S4, undo, tour, and viewport overflow
```

---

## Demo Video (51 s, 1080p)

Recorded end to end against the **real** `personal-agent-club serve -demo` hub (ensemble `main` @ `8861f34`) through the loopback BFF — no offline fixtures.

| Time | Beat | On-Screen Action |
|---|---|---|
| **0–5s** | Hook | Title card: *"6 AI agents. 3 blocked. 1 quota exhausted."* |
| **5–21s** | S1 · real cards | `LIVE HUB` badge; `git push --force` flagged `UNSAFE REDLINE` (`remote_publish_forbidden`); **Probe TOCTOU** refused with `409 FINGERPRINT_MISMATCH`; **Allow** on `go test ./...` → `agentsrc.updated` SSE flips the card to `Synced in-place`. |
| **21–28s** | S2 · Verdict Matrix | Three live sessions side by side → **Adopt Winner** (`agentsrc.send` + `agentsrc.mark_read`). |
| **28–36s** | S3 · Quota Preflight | Groq (`OFF`, `0/14400`) and Dots (`READ`) greyed out with reasons → **Confirm Dispatch** (`club.sessions.start`). |
| **36–46s** | S4 · Circuit Breaker | Pause Groq; downgrade Gemini `FOLLOW → READ`; the hub auto-revokes the `FollowLease` (`revokeReason: control_read`) and the ledger empties in place. |
| **46–51s** | Outro | `github.com/s546126/ensemble-openui` · **"Every answer is a cockpit."** |

---

## License

MIT — see [LICENSE](./LICENSE).
