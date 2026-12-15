import { createInitialDemoFleet, type DemoFleetSnapshot } from "../fixtures/demoFleet";
import type {
  AccountStatus,
  ClubLiveState,
  ControlLevel,
  FleetTransport,
  FollowLease,
  PendingActionSnapshot,
  SessionRef,
  SseUpdatedPayload,
} from "../protocol/types";
import { isRpcMethodAllowed } from "../protocol/whitelist";

type SseListener = (payload: SseUpdatedPayload) => void;

export class OfflineRpcError extends Error {
  code: string;
  reason?: string;

  constructor(code: string, message: string, reason?: string) {
    super(message);
    this.name = "OfflineRpcError";
    this.code = code;
    this.reason = reason;
  }
}

export class OfflineFleetEngine implements FleetTransport {
  readonly mode = "offline" as const;
  private state: DemoFleetSnapshot;
  private listeners = new Set<SseListener>();
  private seq = 1000;
  /** Last resolved cards, newest last, so the sandbox can undo a decision. */
  private resolutionJournal: Array<{
    sessionKey: string;
    pending: PendingActionSnapshot;
    status: SessionRef["status"] | undefined;
    preview: string | undefined;
    messageId: string;
  }> = [];

  constructor(initial?: DemoFleetSnapshot) {
    this.state = initial ? structuredClone(initial) : createInitialDemoFleet();
  }

  subscribe(onUpdate: SseListener): () => void {
    this.listeners.add(onUpdate);
    return () => {
      this.listeners.delete(onUpdate);
    };
  }

  private emitUpdated(sessionKeys?: string[]) {
    const payload: SseUpdatedPayload = sessionKeys ? { session_keys: sessionKeys } : {};
    // Pseudo-EventSource async delivery matching real SSE tick
    queueMicrotask(() => {
      for (const listener of this.listeners) {
        listener(payload);
      }
    });
  }

  /**
   * Simulates an external state mutation that rotates a pending card's fingerprint
   * so the user can test TOCTOU FINGERPRINT_MISMATCH protection on demand.
   */
  simulateExternalFingerprintDrift(sessionKey: string): string | null {
    const card = this.state.pendingActions[sessionKey];
    if (!card) return null;
    card.cardFingerprint = `fp-drifted-${++this.seq}`;
    return card.cardFingerprint;
  }

  /**
   * Restores the latest resolved card for a session. Used by the offline
   * judge demo so an approval can return to pending. Returns false when
   * there is nothing to restore or a new card is already waiting.
   */
  undoLastResolution(sessionKey: string): boolean {
    let idx = -1;
    for (let i = this.resolutionJournal.length - 1; i >= 0; i -= 1) {
      if (this.resolutionJournal[i].sessionKey === sessionKey) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return false;
    if (this.state.pendingActions[sessionKey]) return false;

    const snap = this.resolutionJournal[idx];
    this.state.pendingActions[sessionKey] = structuredClone(snap.pending);
    const session = this.state.sessions.find((item) => item.sessionKey === sessionKey);
    if (session) {
      session.status = snap.status ?? "waiting";
      session.preview = snap.preview;
      session.updatedAt = new Date().toISOString();
    }
    const messages = this.state.messagesBySession[sessionKey];
    if (messages) {
      const messageIdx = messages.findIndex((item) => item.id === snap.messageId);
      if (messageIdx >= 0) messages.splice(messageIdx, 1);
    }
    this.resolutionJournal.splice(idx, 1);
    this.emitUpdated([sessionKey]);
    return true;
  }

  private recomputeHealth(account: AccountStatus) {
    if (account.paused) {
      account.health = "paused";
      return;
    }
    const exhausted = account.quotaBuckets.some((b) => b.remaining <= 0);
    if (exhausted) {
      account.health = "exhausted";
      return;
    }
    const low = account.quotaBuckets.some((b) => b.limit > 0 && b.remaining / b.limit < 0.25);
    account.health = low ? "degraded" : "healthy";
  }

  async rpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    if (!isRpcMethodAllowed(method)) {
      throw new OfflineRpcError(
        "RPC_METHOD_BLOCKED",
        `RPC method '${method}' is blocked by Fleet Bridge security whitelist`,
      );
    }

    switch (method) {
      case "agentsrc.status": {
        return { accounts: structuredClone(this.state.accounts) } as T;
      }

      case "agentsrc.sessions": {
        return { sessions: structuredClone(this.state.sessions) } as T;
      }

      case "agentsrc.messages": {
        const sessionKey = String(params.session_key || "");
        const messages = this.state.messagesBySession[sessionKey] ?? [];
        return { session_key: sessionKey, messages: structuredClone(messages) } as T;
      }

      case "agentsrc.search": {
        const query = String(params.query || "").toLowerCase();
        const matches = this.state.sessions.filter(
          (s) =>
            s.title.toLowerCase().includes(query) ||
            (s.preview || "").toLowerCase().includes(query),
        );
        return { sessions: structuredClone(matches) } as T;
      }

      case "club.live": {
        const liveSessions: ClubLiveState["sessions"] = {};
        for (const s of this.state.sessions) {
          liveSessions[s.sessionKey] = {
            sessionKey: s.sessionKey,
            waitingForUser: s.status === "waiting" || Boolean(this.state.pendingActions[s.sessionKey]),
            running: s.status === "running",
            lastEventAt: s.updatedAt,
          };
        }
        return {
          sessions: liveSessions,
          pendingActionSupported: true,
        } as T;
      }

      case "club.actions.read": {
        const sessionKey = String(params.session_key || "");
        const action = this.state.pendingActions[sessionKey] ?? null;
        return { action: action ? structuredClone(action) : null } as T;
      }

      case "club.actions.resolve": {
        const sessionKey = String(params.session_key || "");
        const decision = String(params.decision || "");
        const fingerprint = String(params.card_fingerprint || "");
        const pending = this.state.pendingActions[sessionKey];

        if (!pending) {
          throw new OfflineRpcError(
            "NO_PENDING_ACTION",
            `No pending action found for session ${sessionKey}`,
          );
        }
        if (fingerprint && pending.cardFingerprint !== fingerprint) {
          throw new OfflineRpcError(
            "FINGERPRINT_MISMATCH",
            "Pending action changed on the hub (TOCTOU protection). Reloaded latest card.",
            "card_fingerprint_stale",
          );
        }

        const session = this.state.sessions.find((s) => s.sessionKey === sessionKey);
        const now = new Date().toISOString();
        const decisionLabel =
          decision === "allow"
            ? `Approved \`${pending.command}\``
            : decision === "deny"
              ? `Denied \`${pending.command}\``
              : `Selected ${decision} for \`${pending.title}\``;
        const messageId = `m-${++this.seq}`;
        this.resolutionJournal.push({
          sessionKey,
          pending: structuredClone(pending),
          status: session?.status,
          preview: session?.preview,
          messageId,
        });

        delete this.state.pendingActions[sessionKey];

        if (session) {
          session.status = decision === "deny" ? "idle" : "running";
          session.updatedAt = now;
          session.unreadCount = 0;
          session.preview =
            decision === "deny"
              ? `Action denied by operator (${pending.command})`
              : `Executing approved action: ${pending.command}`;
        }

        const list = (this.state.messagesBySession[sessionKey] ||= []);
        list.push({
          id: messageId,
          role: "tool",
          text: `${decisionLabel} · verified fingerprint ${pending.cardFingerprint}`,
          createdAt: now,
          latencyMs: 140,
          toolCalls: [pending.command],
        });

        this.emitUpdated([sessionKey]);
        return { ok: true, session_key: sessionKey, decision } as T;
      }

      case "agentsrc.send": {
        const sessionKey = String(params.session_key || "");
        const text = String(params.text || "").trim();
        const session = this.state.sessions.find((s) => s.sessionKey === sessionKey);
        if (!session) {
          throw new OfflineRpcError("SESSION_NOT_FOUND", `Unknown session: ${sessionKey}`);
        }

        const account = this.state.accounts.find((a) => a.id === session.accountId);
        if (account?.paused) {
          throw new OfflineRpcError("ACCOUNT_PAUSED", `Account ${account.name} is paused`);
        }

        const now = new Date().toISOString();
        const msgs = (this.state.messagesBySession[sessionKey] ||= []);
        msgs.push({
          id: `m-${++this.seq}`,
          role: "user",
          text,
          createdAt: now,
        });

        const isOptionReply = /^[ABC][：:\s]/i.test(text);
        const replyText = isOptionReply
          ? `Executed option ${text.slice(0, 1).toUpperCase()} — simulated tool-call completed cleanly and state synced via SSE.`
          : `Acknowledged instruction: "${text}". Running follow-up verification on ${account?.defaultModel || session.model}.`;

        msgs.push({
          id: `m-${++this.seq}`,
          role: "assistant",
          text: replyText,
          createdAt: now,
          latencyMs: 420,
          quotaCost: "1 req",
          toolCalls: isOptionReply ? ["apply_selected_option", "verify_state"] : ["execute_followup"],
        });

        session.status = "running";
        session.updatedAt = now;
        session.unreadCount = 0;
        session.preview = replyText;
        delete this.state.pendingActions[sessionKey];

        // Decrement active FollowLease turn if present
        const lease = this.state.leases.find((l) => l.sessionKey === sessionKey && l.active);
        if (lease && lease.turnsUsed < lease.maxTurns) {
          lease.turnsUsed += 1;
        }

        // Decrement primary quota bucket
        if (account && account.quotaBuckets[0] && account.quotaBuckets[0].remaining > 0) {
          account.quotaBuckets[0].remaining = Math.max(0, account.quotaBuckets[0].remaining - 1);
          this.recomputeHealth(account);
        }

        this.emitUpdated([sessionKey]);
        return { ok: true, session_key: sessionKey } as T;
      }

      case "agentsrc.mark_read": {
        const sessionKey = String(params.session_key || "");
        const session = this.state.sessions.find((s) => s.sessionKey === sessionKey);
        if (session) {
          session.unreadCount = 0;
          this.emitUpdated([sessionKey]);
        }
        return { ok: true, session_key: sessionKey } as T;
      }

      case "club.sessions.start": {
        const accountId = String(params.account_id || "");
        const text = String(params.text || "").trim();
        const requestedModel = params.model ? String(params.model) : undefined;
        const account = this.state.accounts.find((a) => a.id === accountId);

        if (!account) {
          throw new OfflineRpcError("ACCOUNT_NOT_FOUND", `Unknown account: ${accountId}`);
        }
        if (account.paused) {
          throw new OfflineRpcError("ACCOUNT_PAUSED", `${account.name} is currently paused`);
        }
        if (account.assistantControl === "off" || account.assistantControl === "read") {
          throw new OfflineRpcError(
            "CONTROL_DENIED",
            `${account.name} control gate is '${account.assistantControl}' (cannot dispatch)`,
          );
        }
        if (account.quotaBuckets.some((b) => b.remaining <= 0)) {
          throw new OfflineRpcError(
            "QUOTA_EXHAUSTED",
            `${account.name} quota exhausted (resets in ${account.quotaBuckets[0]?.resetsInMinutes ?? 15}m)`,
          );
        }

        const model = requestedModel || account.defaultModel;
        const sessionKey = `sess:${account.id}:run-${++this.seq}`;
        const now = new Date().toISOString();
        const title = text.length > 52 ? `${text.slice(0, 49)}...` : text || "Dispatched task";

        const newSession: SessionRef = {
          sessionKey,
          accountId: account.id,
          title,
          model,
          unreadCount: 1,
          updatedAt: now,
          status: "running",
          preview: `Dispatched to ${account.name} (${model})`,
        };

        this.state.sessions.unshift(newSession);
        this.state.messagesBySession[sessionKey] = [
          {
            id: `m-${++this.seq}`,
            role: "user",
            text,
            createdAt: now,
          },
          {
            id: `m-${++this.seq}`,
            role: "assistant",
            text: `Accepted dispatch on ${account.name} (${model}). Gate=${account.assistantControl}. Starting execution pipeline.`,
            createdAt: now,
            latencyMs: 510,
            quotaCost: "1 req",
            toolCalls: ["session.init", "dispatch.verify"],
          },
        ];

        if (account.quotaBuckets[0] && account.quotaBuckets[0].remaining > 0) {
          account.quotaBuckets[0].remaining -= 1;
          this.recomputeHealth(account);
        }

        // List changed -> emit empty session_keys payload per Ensemble SSE spec
        this.emitUpdated(undefined);
        return { session_key: sessionKey, session: structuredClone(newSession) } as T;
      }

      case "club.sessions.refresh": {
        this.emitUpdated(undefined);
        return { ok: true } as T;
      }

      case "club.accounts.models": {
        const accountId = String(params.account_id || "");
        const account = this.state.accounts.find((a) => a.id === accountId);
        return {
          account_id: accountId,
          default_model: account?.defaultModel || "",
          models: account ? [...account.availableModels] : [],
        } as T;
      }

      case "club.accounts.update": {
        const accountId = String(params.account_id || "");
        const account = this.state.accounts.find((a) => a.id === accountId);
        if (!account) {
          throw new OfflineRpcError("ACCOUNT_NOT_FOUND", `Unknown account: ${accountId}`);
        }

        if (typeof params.paused === "boolean") {
          account.paused = params.paused;
        }
        if (typeof params.default_model === "string" && params.default_model) {
          account.defaultModel = params.default_model;
        }
        if (typeof params.show_quota === "boolean") {
          account.showQuota = params.show_quota;
        }

        let autoRevokedLeases = 0;
        if (typeof params.assistant_control === "string") {
          const nextControl = params.assistant_control as ControlLevel;
          account.assistantControl = nextControl;
          // Mirror real Go core.Club behavior: downgrading to off/read/confirm auto-revokes FollowLeases
          if (nextControl === "off" || nextControl === "read" || nextControl === "confirm") {
            for (const lease of this.state.leases) {
              if (lease.accountId === accountId && lease.active) {
                lease.active = false;
                autoRevokedLeases += 1;
              }
            }
          }
        }

        this.recomputeHealth(account);
        this.emitUpdated(undefined);
        return {
          ok: true,
          account: structuredClone(account),
          auto_revoked_leases: autoRevokedLeases,
        } as T;
      }

      case "club.accounts.sync": {
        const accountId = String(params.account_id || "");
        const account = this.state.accounts.find((a) => a.id === accountId);
        if (account) {
          for (const bucket of account.quotaBuckets) {
            if (bucket.resetsInMinutes > 1) {
              bucket.resetsInMinutes -= 1;
            }
          }
          this.recomputeHealth(account);
          this.emitUpdated(undefined);
        }
        return { ok: true, account: account ? structuredClone(account) : null } as T;
      }

      case "club.leases.list": {
        const accountId = params.account_id ? String(params.account_id) : undefined;
        const leases = this.state.leases.filter(
          (l) => l.active && (!accountId || l.accountId === accountId),
        );
        return { leases: structuredClone(leases) } as T;
      }

      case "club.leases.grant": {
        const sessionKey = String(params.session_key || "");
        const ttl = params.ttl_ms ? Math.round(Number(params.ttl_ms) / 60_000) : Number(params.ttl || 360);
        const maxTurns = Number(params.max_turns || 10);
        const allowBackground = Boolean(params.allow_background ?? true);
        const session = this.state.sessions.find((s) => s.sessionKey === sessionKey);
        if (!session) {
          throw new OfflineRpcError("SESSION_NOT_FOUND", `Unknown session: ${sessionKey}`);
        }

        const existing = this.state.leases.find(
          (l) => l.sessionKey === sessionKey && l.active,
        );
        if (existing) {
          existing.maxTurns = maxTurns;
          existing.ttlMinutes = ttl;
          existing.allowBackground = allowBackground;
          this.emitUpdated([sessionKey]);
          return { lease: structuredClone(existing) } as T;
        }

        const lease: FollowLease = {
          id: `lease-${++this.seq}`,
          sessionKey,
          accountId: session.accountId,
          turnsUsed: 0,
          maxTurns,
          ttlMinutes: ttl,
          allowBackground,
          expiresAt: new Date(Date.now() + ttl * 60_000).toISOString(),
          active: true,
        };
        this.state.leases.push(lease);
        this.emitUpdated([sessionKey]);
        return { lease: structuredClone(lease) } as T;
      }

      case "club.leases.revoke": {
        const leaseId = params.lease_id ? String(params.lease_id) : undefined;
        const sessionKey = params.session_key ? String(params.session_key) : undefined;
        const accountId = params.account_id ? String(params.account_id) : undefined;
        let revoked = 0;

        for (const lease of this.state.leases) {
          if (!lease.active) continue;
          const match =
            (leaseId && lease.id === leaseId) ||
            (sessionKey && lease.sessionKey === sessionKey) ||
            (accountId && lease.accountId === accountId);
          if (match) {
            lease.active = false;
            revoked += 1;
          }
        }

        this.emitUpdated(sessionKey ? [sessionKey] : undefined);
        return { ok: true, revoked } as T;
      }

      default:
        throw new OfflineRpcError("METHOD_NOT_FOUND", `Unsupported RPC method: ${method}`);
    }
  }
}
