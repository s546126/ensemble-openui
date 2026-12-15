import { beforeEach, describe, expect, it } from "vitest";
import { useFleetStore } from "./fleetStore";
import { LiveRpcError } from "../engine/liveTransport";
import type { FleetTransport, SseUpdatedPayload } from "../protocol/types";

const BENCH = "agent:gemini_tasks:a9825f7c91c3b:task-cjk-bench";
const GROQ = "agent:groq:a786c52ee9fd8:groq-triage";

/** Minimal fake of the live hub (PR #146 shapes) behind the BFF. */
class FakeLiveHub implements FleetTransport {
  readonly mode = "live" as const;
  calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  cardFingerprint: string | null = "demo-a8eaddcc09deb25b";
  listener: ((p: SseUpdatedPayload) => void) | null = null;

  async rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.calls.push({ method, params });
    switch (method) {
      case "agentsrc.status":
        return { providers: [], accounts: [] } as T;
      case "agentsrc.sessions":
        return {
          sessions: [
            // the non-card provider is listed first so it resolves first
            { sessionKey: GROQ, accountId: "a786c52ee9fd8", title: "groq", status: "waiting" },
            {
              sessionKey: BENCH,
              accountId: "a9825f7c91c3b",
              title: "bench",
              status: this.cardFingerprint ? "waiting" : "idle",
              pendingActionFingerprint: this.cardFingerprint ?? undefined,
            },
          ],
        } as T;
      case "agentsrc.messages":
        return { messages: [] } as T;
      case "club.live":
        return { supported: true, running: false, composing: false, waitingForUser: Boolean(this.cardFingerprint) } as T;
      case "club.leases.list":
        if (!params.account_id) throw new LiveRpcError("invalid", "account_id is required");
        return { leases: [] } as T;
      case "club.actions.read":
        if (params.session_key === GROQ) {
          throw new LiveRpcError("unsupported", "this provider does not support in-page confirmation cards", "PROVIDER_UNAVAILABLE");
        }
        return {
          action: this.cardFingerprint
            ? {
                session_key: BENCH,
                kind: "run_command",
                title: "Run command",
                command: "go test ./...",
                summary: "run go test",
                card_fingerprint: this.cardFingerprint,
                safe_eligible: true,
                safe_reason: "dev_build_whitelisted_command",
                auto_confirm_redline: { pass: true, reason: "redline_clear" },
              }
            : null,
        } as T;
      case "club.actions.resolve":
        if (!this.cardFingerprint) throw new LiveRpcError("conflict", "no card", "NO_PENDING_ACTION");
        if (params.card_fingerprint !== this.cardFingerprint) {
          throw new LiveRpcError("conflict", "fingerprint mismatch", "FINGERPRINT_MISMATCH");
        }
        this.cardFingerprint = null;
        queueMicrotask(() => this.listener?.({ session_keys: [BENCH] }));
        return { resolved: true, decision: params.decision, cardFingerprint: params.card_fingerprint, settled: true } as T;
      default:
        throw new LiveRpcError("unknown", method);
    }
  }

  subscribe(onUpdate: (p: SseUpdatedPayload) => void) {
    this.listener = onUpdate;
    return () => {
      this.listener = null;
    };
  }
}

async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("fleetStore against the live hub (PR #146)", () => {
  let hub: FakeLiveHub;

  beforeEach(() => {
    hub = new FakeLiveHub();
    useFleetStore.setState({
      mode: "live",
      _transport: hub,
      pendingActionsBySession: {},
      pendingActionSupported: true,
      toast: null,
      toctouShakeSessionKey: null,
      approvalAudit: [],
    });
  });

  it("a 501 unsupported on one provider does not hide another provider's card", async () => {
    await useFleetStore.getState().refetchAll();
    const st = useFleetStore.getState();
    expect(st.pendingActionSupported).toBe(true);
    expect(st.pendingActionsBySession[BENCH]?.command).toBe("go test ./...");
    expect(st.pendingActionsBySession[GROQ]).toBeUndefined();
    // no bulk param-less calls against the live hub
    expect(hub.calls.some((c) => c.method === "club.leases.list" && !c.params.account_id)).toBe(false);
    expect(hub.calls.some((c) => c.method === "club.live" && !c.params.session_key)).toBe(false);
  });

  it("a stale fingerprint (409 reason FINGERPRINT_MISMATCH) takes the TOCTOU path", async () => {
    await useFleetStore.getState().refetchAll();
    await useFleetStore.getState().resolveAction(BENCH, "allow", "demo-stale");
    const st = useFleetStore.getState();
    expect(st.toast?.title).toBe("TOCTOU Fingerprint Mismatch");
    expect(st.pendingActionsBySession[BENCH]?.cardFingerprint).toBe("demo-a8eaddcc09deb25b");
    expect(st.approvalAudit).toEqual([]);
  });

  it("allow with the live fingerprint clears the card in place via agentsrc.updated", async () => {
    const unsub = hub.subscribe((p) => {
      // mimic the store's own SSE handler path
      void useFleetStore.getState().refetchSessionsByKeys(p.session_keys ?? []);
    });
    await useFleetStore.getState().refetchAll();
    await useFleetStore.getState().resolveAction(BENCH, "allow", "demo-a8eaddcc09deb25b");
    await flush();
    const st = useFleetStore.getState();
    expect(st.pendingActionsBySession[BENCH]).toBeUndefined();
    expect(st.sessions.find((s) => s.sessionKey === BENCH)?.status).toBe("idle");
    expect(st.approvalAudit[0]?.decision).toBe("allow");
    expect(st.approvalAudit[0]?.undoable).toBe(false);
    unsub();
  });
});

describe("live write contracts (agentsrc.send / club.sessions.start / club.leases.grant)", () => {
  it("sends a UUID client_id, ttl_ms, and reads camelCase sessionKey from club.sessions.start", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const hub: FleetTransport = {
      mode: "live",
      async rpc<T>(method: string, params: Record<string, unknown> = {}) {
        calls.push({ method, params });
        if (method === "club.sessions.start") {
          if ("model" in params) throw new LiveRpcError("unsupported", "no model selection", "MODEL_UNAVAILABLE");
          return { sessionKey: "agent:grok_bot:acc:task-101", accountId: "acc" } as T;
        }
        if (method === "club.leases.grant" && typeof params.ttl === "number") {
          throw new LiveRpcError("invalid", "cannot unmarshal number into ttl of type string");
        }
        return {} as T;
      },
      subscribe: () => () => {},
    };
    useFleetStore.setState({
      mode: "live",
      _transport: hub,
      toast: null,
      accounts: [
        {
          id: "acc", name: "Grok", provider: "grok_bot", endpoint: "", credentialRef: "", assistantControl: "auto",
          paused: false, defaultModel: "default", availableModels: ["default"], showQuota: true, health: "healthy",
          quotaBuckets: [],
        },
      ],
    });
    const st = useFleetStore.getState();
    await st.replyToSession("agent:grok_bot:acc:main", "A");
    const started = await st.dispatchTask([{ accountId: "acc", model: "default" }], "run suite");
    await st.grantFollowLease("agent:grok_bot:acc:main", { ttl: 360, maxTurns: 10, allowBackground: true });

    const send = calls.find((c) => c.method === "agentsrc.send")!;
    expect(String(send.params.client_id)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(started).toEqual(["agent:grok_bot:acc:task-101"]);
    const grant = calls.find((c) => c.method === "club.leases.grant")!;
    expect(grant.params.ttl_ms).toBe(360 * 60_000);
    expect(grant.params.ttl).toBeUndefined();
  });
});
