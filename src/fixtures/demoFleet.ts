import type {
  AccountStatus,
  FollowLease,
  PendingActionSnapshot,
  SessionMessage,
  SessionRef,
} from "../protocol/types";

export interface DemoFleetSnapshot {
  accounts: AccountStatus[];
  sessions: SessionRef[];
  messagesBySession: Record<string, SessionMessage[]>;
  pendingActions: Record<string, PendingActionSnapshot>;
  leases: FollowLease[];
}

export function createInitialDemoFleet(): DemoFleetSnapshot {
  const now = new Date("2026-12-15T05:00:00Z");
  const iso = (offsetMin: number) =>
    new Date(now.getTime() + offsetMin * 60_000).toISOString();

  const accounts: AccountStatus[] = [
    {
      id: "gemini_tasks",
      name: "Gemini Tasks",
      provider: "gemini",
      endpoint: "https://gemini.fleet.example/v1",
      credentialRef: "synth-cred-gemini-01",
      assistantControl: "follow",
      paused: false,
      defaultModel: "gemini-3.0-pro",
      availableModels: ["gemini-3.0-pro", "gemini-3.0-flash", "gemini-2.5-pro"],
      showQuota: true,
      health: "healthy",
      quotaBuckets: [
        {
          id: "req-5h",
          label: "5h Requests",
          window: "5h",
          unit: "requests",
          remaining: 112,
          limit: 150,
          resetsInMinutes: 142,
        },
        {
          id: "cred-week",
          label: "Weekly Credits",
          window: "week",
          unit: "credits",
          remaining: 820,
          limit: 1000,
          resetsInMinutes: 4320,
        },
      ],
    },
    {
      id: "claude_duet",
      name: "Claude Duet",
      provider: "anthropic",
      endpoint: "https://claude.fleet.example/v1",
      credentialRef: "synth-cred-claude-02",
      assistantControl: "confirm",
      paused: false,
      defaultModel: "claude-sonnet-4.5",
      availableModels: ["claude-sonnet-4.5", "claude-opus-4.5", "claude-haiku-4.5"],
      showQuota: true,
      health: "degraded",
      quotaBuckets: [
        {
          id: "req-5h",
          label: "5h Requests",
          window: "5h",
          unit: "requests",
          remaining: 8,
          limit: 50,
          resetsInMinutes: 47,
        },
        {
          id: "cred-month",
          label: "Monthly Credits",
          window: "month",
          unit: "credits",
          remaining: 410,
          limit: 2000,
          resetsInMinutes: 18400,
        },
      ],
    },
    {
      id: "grok_bot",
      name: "Grok Bot",
      provider: "xai",
      endpoint: "https://grok.fleet.example/v1",
      credentialRef: "synth-cred-grok-03",
      assistantControl: "auto",
      paused: false,
      defaultModel: "grok-3-fast",
      availableModels: ["grok-3-fast", "grok-3-reasoning"],
      showQuota: true,
      health: "healthy",
      quotaBuckets: [
        {
          id: "req-5h",
          label: "5h Requests",
          window: "5h",
          unit: "requests",
          remaining: 184,
          limit: 200,
          resetsInMinutes: 195,
        },
        {
          id: "cred-day",
          label: "Daily Credits",
          window: "day",
          unit: "credits",
          remaining: 460,
          limit: 500,
          resetsInMinutes: 610,
        },
      ],
    },
    {
      id: "dots",
      name: "Dots Observer",
      provider: "openai-compat",
      endpoint: "https://dots.fleet.example/v1",
      credentialRef: "synth-cred-dots-04",
      assistantControl: "read",
      paused: false,
      defaultModel: "dots-coder-32b",
      availableModels: ["dots-coder-32b", "dots-mini-8b"],
      showQuota: true,
      health: "healthy",
      quotaBuckets: [
        {
          id: "cred-day",
          label: "Daily Credits",
          window: "day",
          unit: "credits",
          remaining: 310,
          limit: 400,
          resetsInMinutes: 540,
        },
      ],
    },
    {
      id: "muse",
      name: "Muse Architect",
      provider: "anthropic",
      endpoint: "https://muse.fleet.example/v1",
      credentialRef: "synth-cred-muse-05",
      assistantControl: "confirm",
      paused: false,
      defaultModel: "muse-reasoner-v2",
      availableModels: ["muse-reasoner-v2", "muse-fast-v2"],
      showQuota: true,
      health: "healthy",
      quotaBuckets: [
        {
          id: "req-5h",
          label: "5h Requests",
          window: "5h",
          unit: "requests",
          remaining: 36,
          limit: 60,
          resetsInMinutes: 118,
        },
      ],
    },
    {
      id: "groq",
      name: "Groq Burst",
      provider: "groq",
      endpoint: "https://groq.fleet.example/v1",
      credentialRef: "synth-cred-groq-06",
      assistantControl: "off",
      paused: false,
      defaultModel: "llama-3.3-70b-versatile",
      availableModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
      showQuota: true,
      health: "exhausted",
      quotaBuckets: [
        {
          id: "req-day",
          label: "Daily Requests",
          window: "day",
          unit: "requests",
          remaining: 0,
          limit: 14400,
          resetsInMinutes: 19,
        },
      ],
    },
  ];

  const sessions: SessionRef[] = [
    {
      sessionKey: "sess:claude_duet:release-push",
      accountId: "claude_duet",
      title: "Hotfix v0.7.63 branch sync",
      model: "claude-sonnet-4.5",
      unreadCount: 2,
      updatedAt: iso(-2),
      status: "waiting",
      preview: "Blocked on destructive command: git push --force origin release/0.7",
    },
    {
      sessionKey: "sess:muse:unit-test-gate",
      accountId: "muse",
      title: "Verify core/club lease revocation tests",
      model: "muse-reasoner-v2",
      unreadCount: 1,
      updatedAt: iso(-4),
      status: "waiting",
      preview: "Waiting for approval to run safe test suite: go test ./...",
    },
    {
      sessionKey: "sess:gemini_tasks:cache-audit",
      accountId: "gemini_tasks",
      title: "Compare SSE invalidation vs delta push",
      model: "gemini-3.0-pro",
      unreadCount: 1,
      updatedAt: iso(-6),
      status: "waiting",
      preview: "Ready with 3 options (A/B/C) for SSE refetch coalescing strategy",
    },
    {
      sessionKey: "sess:claude_duet:verdict-sse",
      accountId: "claude_duet",
      title: "Verdict: Zero-flicker SSE store architecture",
      model: "claude-sonnet-4.5",
      unreadCount: 1,
      updatedAt: iso(-9),
      status: "idle",
      preview: "Recommend normalized Zustand entity map + 120ms session_keys batching",
    },
    {
      sessionKey: "sess:grok_bot:verdict-sse",
      accountId: "grok_bot",
      title: "Verdict: Zero-flicker SSE store architecture",
      model: "grok-3-fast",
      unreadCount: 1,
      updatedAt: iso(-8),
      status: "idle",
      preview: "Recommend optimistic local patch + background RPC reconcile",
    },
    {
      sessionKey: "sess:gemini_tasks:verdict-sse",
      accountId: "gemini_tasks",
      title: "Verdict: Zero-flicker SSE store architecture",
      model: "gemini-3.0-pro",
      unreadCount: 1,
      updatedAt: iso(-7),
      status: "idle",
      preview: "Recommend ID-bound OpenUI components + targeted refetch per session_key",
    },
  ];

  const messagesBySession: Record<string, SessionMessage[]> = {
    "sess:claude_duet:release-push": [
      {
        id: "m-101",
        role: "user",
        text: "Rebase release/0.7 onto main and verify commits before publishing.",
        createdAt: iso(-5),
      },
      {
        id: "m-102",
        role: "assistant",
        text: "Rebase completed with 2 cherry-picked patches. Ready to update remote branch — requires explicit operator confirmation because force-push hits the redline policy.",
        createdAt: iso(-2),
        latencyMs: 1420,
        quotaCost: "2 req",
        toolCalls: ["git rebase main", "git push --force origin release/0.7"],
        options: [
          { key: "A", label: "Use --force-with-lease on staging branch instead" },
          { key: "B", label: "Abort push and open diff review" },
          { key: "C", label: "Create new branch release/0.7.63-rc1" },
        ],
      },
    ],
    "sess:muse:unit-test-gate": [
      {
        id: "m-201",
        role: "user",
        text: "Run full Go test suite for lease auto-revocation on control downgrade.",
        createdAt: iso(-7),
      },
      {
        id: "m-202",
        role: "assistant",
        text: "Patch applied to core/club/leases_test.go. Requesting confirmation to execute `go test ./...` (classified safe_eligible=true, read-only workspace execution).",
        createdAt: iso(-4),
        latencyMs: 980,
        quotaCost: "1 req",
        toolCalls: ["go test ./..."],
        options: [
          { key: "A", label: "Run go test ./... now" },
          { key: "B", label: "Run targeted ./internal/club/... only" },
          { key: "C", label: "Skip tests and inspect diff" },
        ],
      },
    ],
    "sess:gemini_tasks:cache-audit": [
      {
        id: "m-301",
        role: "user",
        text: "Design SSE agentsrc.updated refetch coalescing so UI never flickers.",
        createdAt: iso(-10),
      },
      {
        id: "m-302",
        role: "assistant",
        text: "Three concrete options for handling `agentsrc.updated` payloads without regenerating the OpenUI screen:\n\nA：Coalesce `session_keys` in a 100ms window and refetch only affected sessions.\nB：Refetch `agentsrc.status` + `club.live` immediately on every event.\nC：Use ETag/revision guards and skip unchanged session snapshots.",
        createdAt: iso(-6),
        latencyMs: 1180,
        quotaCost: "1 req",
        toolCalls: ["read_file(sse_store.ts)"],
        options: [
          { key: "A", label: "A：100ms coalesced targeted refetch" },
          { key: "B", label: "B：Immediate status + live refetch" },
          { key: "C", label: "C：Revision-guarded conditional refetch" },
        ],
      },
    ],
    "sess:claude_duet:verdict-sse": [
      {
        id: "m-401",
        role: "user",
        text: "What is the cleanest architecture for zero-flicker OpenUI screens over Ensemble SSE?",
        createdAt: iso(-12),
      },
      {
        id: "m-402",
        role: "assistant",
        text: "Verdict: Normalized Zustand entity map + 120ms session_keys batching.\nEvidence: `agentsrc.updated` emits only `session_keys` without deltas; keeping OpenUI Lang layout immutable while components subscribe by ID eliminates full-tree re-parsing.\nRisk: Low — requires careful cleanup of stale pending action fingerprints.",
        createdAt: iso(-9),
        latencyMs: 1640,
        quotaCost: "3 req (5h window low: 8/50)",
        toolCalls: ["inspect_protocol", "trace_sse_loop"],
      },
    ],
    "sess:grok_bot:verdict-sse": [
      {
        id: "m-501",
        role: "user",
        text: "What is the cleanest architecture for zero-flicker OpenUI screens over Ensemble SSE?",
        createdAt: iso(-12),
      },
      {
        id: "m-502",
        role: "assistant",
        text: "Verdict: Optimistic local mutation + background RPC reconcile.\nEvidence: Zero perceived latency on click, with SSE acting as eventual-consistency confirmation.\nRisk: Medium — TOCTOU `FINGERPRINT_MISMATCH` on redline approvals must never look optimistically approved.",
        createdAt: iso(-8),
        latencyMs: 740,
        quotaCost: "1 req (plenty: 184/200)",
        toolCalls: ["benchmark_latency"],
      },
    ],
    "sess:gemini_tasks:verdict-sse": [
      {
        id: "m-601",
        role: "user",
        text: "What is the cleanest architecture for zero-flicker OpenUI screens over Ensemble SSE?",
        createdAt: iso(-12),
      },
      {
        id: "m-602",
        role: "assistant",
        text: "Verdict: ID-bound OpenUI components + targeted per-session refetch + FollowLease sync.\nEvidence: LLM emits pure skeleton (`TriageQueue`, `BreakerPanel`) referencing entity IDs; SSE triggers targeted `messages` / `actions.read` / `leases.list` updates in-place with strict TOCTOU safety.\nRisk: Minimal — 100% aligned with Ensemble `v0.7.62` protocol.",
        createdAt: iso(-7),
        latencyMs: 1090,
        quotaCost: "2 req (112/150)",
        toolCalls: ["analyze_openui_renderer", "verify_ensemble_rpc"],
      },
    ],
  };

  const pendingActions: Record<string, PendingActionSnapshot> = {
    "sess:claude_duet:release-push": {
      sessionKey: "sess:claude_duet:release-push",
      kind: "command",
      title: "Destructive Git Force Push",
      command: "git push --force origin release/0.7",
      options: [
        { id: "option:1", label: "Use --force-with-lease on staging" },
        { id: "option:2", label: "Create release/0.7.63-rc1 instead" },
      ],
      cardFingerprint: "fp-redline-7c91e2",
      safeEligible: false,
      safeReason: "Blocked by redline rule: force-push rewrites remote branch history",
      autoConfirmRedline: true,
      redlineReason: "UNSAFE_ACTION: destructive git push --force cannot be auto-confirmed",
      createdAt: iso(-2),
    },
    "sess:muse:unit-test-gate": {
      sessionKey: "sess:muse:unit-test-gate",
      kind: "command",
      title: "Run Go Unit Test Suite",
      command: "go test ./...",
      options: [
        { id: "option:1", label: "Run full go test ./..." },
        { id: "option:2", label: "Run ./internal/club/... only" },
      ],
      cardFingerprint: "fp-safe-3a48b1",
      safeEligible: true,
      safeReason: "Read-only test invocation within workspace sandbox",
      autoConfirmRedline: false,
      createdAt: iso(-4),
    },
  };

  const leases: FollowLease[] = [
    {
      id: "lease-gemini-01",
      sessionKey: "sess:gemini_tasks:cache-audit",
      accountId: "gemini_tasks",
      turnsUsed: 6,
      maxTurns: 10,
      ttlMinutes: 360,
      allowBackground: true,
      expiresAt: iso(360),
      active: true,
    },
  ];

  return {
    accounts,
    sessions,
    messagesBySession,
    pendingActions,
    leases,
  };
}
