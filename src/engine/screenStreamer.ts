import { fleetSystemPrompt } from "../openui/library";
import type { AccountStatus, SessionRef } from "../protocol/types";

export type ScreenIntentId = "s1_triage" | "s2_verdict" | "s3_dispatch" | "s4_breaker";

export interface ScreenPreset {
  id: ScreenIntentId;
  shortLabel: string;
  title: string;
  prompt: string;
  badge: string;
  cue: string;
  watchFor: string;
}

export const SCREEN_PRESETS: ScreenPreset[] = [
  {
    id: "s1_triage",
    shortLabel: "S1 · Blocker Triage",
    title: "Blocker Triage",
    prompt: "Who's blocked? Show pending approvals and risk order.",
    badge: "3 blocked",
    cue: "Waiting agents are sorted by risk. The force-push stays red until you explicitly allow or deny it.",
    watchFor: "The card stamps Approved or Denied in place, and the audit trail records it.",
  },
  {
    id: "s2_verdict",
    shortLabel: "S2 · Verdict Matrix",
    title: "Verdict Matrix",
    prompt: "Compare Claude, Gemini, and Grok on zero-flicker SSE store.",
    badge: "3 agents",
    cue: "Claude, Gemini, and Grok already answered. Pick a winner without leaving the matrix.",
    watchFor: "Adopt Winner highlights that column and marks the others read.",
  },
  {
    id: "s3_dispatch",
    shortLabel: "S3 · Quota Dispatch",
    title: "Dispatch Planner",
    prompt: "Dispatch release regression suite to the best available Agent.",
    badge: "Preflight",
    cue: "Quota and control gates decide who can take the regression suite.",
    watchFor: "Groq and Dots stay greyed out, with a reason, before you confirm.",
  },
  {
    id: "s4_breaker",
    shortLabel: "S4 · Circuit Breaker",
    title: "Breaker & Reroute",
    prompt: "Groq is exhausted — open breaker, gate dial, and lease ledger.",
    badge: "0/14400",
    cue: "Groq is exhausted. Pause it, then drop Gemini to READ so the lease revokes.",
    watchFor: "The lease ledger empties as soon as the gate drops.",
  },
];

export function scenarioById(id: ScreenIntentId): ScreenPreset {
  return SCREEN_PRESETS.find((preset) => preset.id === id) ?? SCREEN_PRESETS[0];
}

export function nextScenario(id: ScreenIntentId): ScreenPreset {
  const index = SCREEN_PRESETS.findIndex((preset) => preset.id === id);
  return SCREEN_PRESETS[(index + 1) % SCREEN_PRESETS.length];
}

export function matchIntentFromPrompt(input: string): ScreenIntentId {
  const q = input.toLowerCase();
  if (
    q.includes("比") ||
    q.includes("compare") ||
    q.includes("verdict") ||
    q.includes("matrix") ||
    q.includes("裁决")
  ) {
    return "s2_verdict";
  }
  if (
    q.includes("派") ||
    q.includes("dispatch") ||
    q.includes("regression") ||
    q.includes("回归") ||
    q.includes("preflight")
  ) {
    return "s3_dispatch";
  }
  if (
    q.includes("groq") ||
    q.includes("爆") ||
    q.includes("熔断") ||
    q.includes("breaker") ||
    q.includes("exhausted") ||
    q.includes("切号") ||
    q.includes("reroute") ||
    q.includes("lease") ||
    q.includes("租约")
  ) {
    return "s4_breaker";
  }
  return "s1_triage";
}

function quoteList(items: string[]): string {
  return `[${items.map((x) => JSON.stringify(x)).join(", ")}]`;
}

export function buildOpenUILangProgram(
  intent: ScreenIntentId,
  context: {
    accounts: AccountStatus[];
    sessions: SessionRef[];
    userPrompt?: string;
  },
): string {
  const sessions = context.sessions;
  const accounts = context.accounts;

  switch (intent) {
    case "s1_triage": {
      const blockedKeys = sessions
        .filter((s) => s.status === "waiting")
        .map((s) => s.sessionKey);
      const keys =
        blockedKeys.length > 0
          ? blockedKeys
          : sessions.slice(0, 3).map((s) => s.sessionKey);

      return [
        `pulse = FleetPulse()`,
        `triage = TriageQueue(${quoteList(keys)}, "risk")`,
        `root = FleetScreen("S1 · Blocker Triage Cockpit", "PendingAction redline guardrails + A/B/C option fallback + FollowLease continuation. Clicks hit Ensemble RPC and refresh in-place via SSE.", [pulse, triage])`,
      ].join("\n");
    }

    case "s2_verdict": {
      const verdictKeys = sessions
        .filter((s) => s.sessionKey.includes("verdict"))
        .map((s) => s.sessionKey);
      const keys =
        verdictKeys.length >= 2
          ? verdictKeys
          : sessions.slice(0, 3).map((s) => s.sessionKey);

      return [
        `pulse = FleetPulse()`,
        `matrix = VerdictMatrix(${quoteList(keys)}, ["Verdict", "Evidence", "Risk", "Latency", "Quota Cost", "Tool Calls"])`,
        `root = FleetScreen("S2 · Multi-Agent Verdict Matrix", "Compare live agent replies side-by-side. Adopt Winner sends next instruction and marks others read.", [pulse, matrix])`,
      ].join("\n");
    }

    case "s3_dispatch": {
      const taskText =
        context.userPrompt && context.userPrompt.trim().length > 10
          ? context.userPrompt.trim()
          : "Run v0.7.63 release regression suite across club lease revocation and SSE coalescing, then summarize failures.";
      const candidateIds = accounts.map((a) => a.id);

      return [
        `pulse = FleetPulse()`,
        `planner = DispatchPlanner(${JSON.stringify(taskText)}, ${quoteList(candidateIds)})`,
        `root = FleetScreen("S3 · Quota Preflight & Safe Dispatch", "Candidates ranked by 5-level control gate and multi-window quota buckets. OFF/READ and exhausted accounts are blocked with explicit reasons.", [pulse, planner])`,
      ].join("\n");
    }

    case "s4_breaker": {
      const exhausted =
        accounts.find((a) => a.id === "groq") ||
        accounts.find((a) => a.health === "exhausted") ||
        accounts[0];
      const leaseOwner =
        accounts.find((a) => a.id === "gemini_tasks") ||
        accounts.find((a) => a.assistantControl === "follow") ||
        accounts[0];
      const peekKey = sessions[0]?.sessionKey || "sess:claude_duet:release-push";

      const breakerId = exhausted?.id || "groq";
      const dialId = leaseOwner?.id || "gemini_tasks";

      return [
        `pulse = FleetPulse()`,
        `breaker = BreakerPanel(${JSON.stringify(breakerId)})`,
        `quota = QuotaGauge(${JSON.stringify(breakerId)})`,
        `dial = GateDial(${JSON.stringify(dialId)})`,
        `ledger = LeaseLedger()`,
        `peek = SessionPeek(${JSON.stringify(peekKey)})`,
        `root = FleetScreen("S4 · Circuit Breaker & Reroute Cockpit", "Pause exhausted accounts, switch models, downgrade control gates (auto-revoking FollowLeases), or reroute via handoff session.", [pulse, breaker, quota, dial, ledger, peek])`,
      ].join("\n");
    }
  }
}

export interface ByokConfig {
  endpoint: string;
  model: string;
  apiKey: string;
}

const BYOK_STORAGE_KEY = "fleet_bridge_byok_session_v1";

export function loadByokConfig(): ByokConfig {
  try {
    const raw = sessionStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) {
      return {
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: "gpt-4o-mini",
        apiKey: "",
      };
    }
    const parsed = JSON.parse(raw) as Partial<ByokConfig>;
    return {
      endpoint: parsed.endpoint || "https://api.openai.com/v1/chat/completions",
      model: parsed.model || "gpt-4o-mini",
      apiKey: parsed.apiKey || "",
    };
  } catch {
    return {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o-mini",
      apiKey: "",
    };
  }
}

export function saveByokConfig(cfg: ByokConfig): void {
  try {
    sessionStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

export function clearByokConfig(): void {
  try {
    sessionStorage.removeItem(BYOK_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Streams an OpenUI Lang program token-by-token into the Renderer.
 * If BYOK API key is provided in sessionStorage, calls the user's OpenAI-compatible
 * endpoint with `fleetSystemPrompt` and entity IDs; otherwise streams the deterministic
 * scripted OpenUI Lang program so zero-key playback works in < 3 seconds.
 */
export async function streamOpenUIScreen(options: {
  intent: ScreenIntentId;
  prompt: string;
  accounts: AccountStatus[];
  sessions: SessionRef[];
  byok?: ByokConfig;
  signal?: AbortSignal;
  onChunk: (accumulated: string) => void;
}): Promise<string> {
  const { intent, prompt, accounts, sessions, byok, signal, onChunk } = options;

  if (byok?.apiKey?.trim()) {
    try {
      const entitySummary = JSON.stringify({
        accounts: accounts.map((a) => ({
          id: a.id,
          control: a.assistantControl,
          health: a.health,
          paused: a.paused,
        })),
        sessions: sessions.map((s) => ({
          sessionKey: s.sessionKey,
          accountId: s.accountId,
          status: s.status,
          title: s.title,
        })),
      });

      const res = await fetch(byok.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${byok.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: byok.model || "gpt-4o-mini",
          stream: false,
          messages: [
            { role: "system", content: fleetSystemPrompt },
            {
              role: "user",
              content: `Fleet entity IDs:\n${entitySummary}\n\nOperator request: ${prompt}\nRespond ONLY with valid OpenUI Lang statements.`,
            },
          ],
        }),
        signal,
      });

      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content?.trim();
        if (content && content.includes("FleetScreen")) {
          const cleaned = content
            .replace(/^```[a-z]*\n?/i, "")
            .replace(/\n?```$/, "")
            .trim();
          onChunk(cleaned);
          return cleaned;
        }
      }
    } catch {
      // Smoothly fall back to scripted token-by-token OpenUI Lang stream
    }
  }

  const fullProgram = buildOpenUILangProgram(intent, {
    accounts,
    sessions,
    userPrompt: prompt,
  });

  // Token-by-token progressive streaming (fast enough to feel snappy and stay < 1s)
  const chunkSize = 18;
  let acc = "";
  for (let i = 0; i < fullProgram.length; i += chunkSize) {
    if (signal?.aborted) break;
    acc = fullProgram.slice(0, i + chunkSize);
    onChunk(acc);
    await new Promise((r) => setTimeout(r, 12));
  }
  onChunk(fullProgram);
  return fullProgram;
}
