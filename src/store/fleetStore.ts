import { create } from "zustand";
import {
  buildApprovalEntry,
  canUndoEntry,
  type ApprovalAuditEntry,
} from "../openui/approvalPhase";
import { LiveBffTransport, probeLiveBffMode } from "../engine/liveTransport";
import {
  normalizeAccounts,
  normalizeLeases,
  normalizeLiveState,
  normalizeMessages,
  normalizePendingAction,
  normalizeSessions,
} from "../engine/liveNormalizer";
import { OfflineFleetEngine } from "../engine/offlineEngine";
import type {
  AccountStatus,
  ClubLiveState,
  ControlLevel,
  FleetMode,
  FleetTransport,
  FollowLease,
  PendingActionSnapshot,
  SessionMessage,
  SessionRef,
  SseUpdatedPayload,
} from "../protocol/types";

export interface ToastNotice {
  id: number;
  tone: "info" | "success" | "warning" | "error";
  title: string;
  detail?: string;
}

export interface FleetStoreState {
  mode: FleetMode;
  initialized: boolean;
  pendingActionSupported: boolean;
  accounts: AccountStatus[];
  sessions: SessionRef[];
  messagesBySession: Record<string, SessionMessage[]>;
  pendingActionsBySession: Record<string, PendingActionSnapshot>;
  leases: FollowLease[];
  liveState: ClubLiveState;
  focusedAccountId: string | null;
  peekSessionKey: string | null;
  ssePulseCount: number;
  lastSseAt: string | null;
  lastSseKeys: string[];
  toctouShakeSessionKey: string | null;
  toast: ToastNotice | null;
  busyKeys: Record<string, boolean>;
  /** Newest first. Local receipt of card decisions for the on-screen trail. */
  approvalAudit: ApprovalAuditEntry[];

  // Internal handles
  _transport: FleetTransport | null;
  _offlineEngine: OfflineFleetEngine | null;
  _unsubscribe: (() => void) | null;

  // Lifecycle
  init: (forceMode?: FleetMode) => Promise<void>;
  switchMode: (mode: FleetMode) => Promise<void>;
  refetchAll: () => Promise<void>;
  refetchSessionsByKeys: (sessionKeys: string[]) => Promise<void>;

  // UI selection
  setFocusedAccountId: (accountId: string | null) => void;
  setPeekSessionKey: (sessionKey: string | null) => Promise<void>;
  clearToast: () => void;
  undoApproval: (auditId: string) => Promise<void>;

  // Protocol-backed actions (ONLY invoked by user clicks / onAction)
  resolveAction: (
    sessionKey: string,
    decision: string,
    cardFingerprint: string,
  ) => Promise<void>;
  replyToSession: (sessionKey: string, text: string) => Promise<void>;
  markSessionRead: (sessionKey: string) => Promise<void>;
  grantFollowLease: (
    sessionKey: string,
    opts?: { ttl?: number; maxTurns?: number; allowBackground?: boolean },
  ) => Promise<void>;
  revokeLease: (params: {
    leaseId?: string;
    sessionKey?: string;
    accountId?: string;
  }) => Promise<void>;
  updateAccountControl: (accountId: string, control: ControlLevel) => Promise<void>;
  toggleAccountPause: (accountId: string, paused: boolean) => Promise<void>;
  switchAccountModel: (accountId: string, model: string) => Promise<void>;
  syncAccountQuota: (accountId: string) => Promise<void>;
  dispatchTask: (
    targets: Array<{ accountId: string; model?: string }>,
    text: string,
  ) => Promise<string[]>;
  adoptVerdict: (
    winnerSessionKey: string,
    otherSessionKeys: string[],
    nextInstruction: string,
  ) => Promise<void>;
  askAllSessions: (sessionKeys: string[], question: string) => Promise<void>;
  rerouteAccount: (
    fromAccountId: string,
    toAccountId: string,
    handoffSummary: string,
  ) => Promise<string | null>;
  simulateToctouDrift: (sessionKey: string) => void;
  /**
   * Live hub only: answer the card with a deliberately stale fingerprint so the real hub's TOCTOU guard answers
   * 409 FINGERPRINT_MISMATCH. Always decision "deny", so even a broken guard could never execute the command.
   */
  probeLiveToctou: (sessionKey: string) => Promise<void>;
}

let toastSeq = 0;

export function extractErr(err: unknown): { code: string; reason: string; message: string } {
  if (err && typeof err === "object") {
    const e = err as { code?: string; reason?: string; message?: string };
    return {
      code: e.code || "RPC_ERROR",
      reason: e.reason || "",
      message: e.message || "Unexpected RPC failure",
    };
  }
  return { code: "RPC_ERROR", reason: "", message: String(err) };
}

/** agentsrc.send needs a UUID client_id (idempotency key) on the real hub. */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** club.sessions.start answers a camelCase session ref upstream; fixtures answer `session_key`. */
export function startedSessionKey(res: unknown): string | null {
  const r = (res && typeof res === "object" ? res : {}) as { sessionKey?: unknown; session_key?: unknown };
  const k = r.sessionKey ?? r.session_key;
  return typeof k === "string" && k ? k : null;
}

/**
 * Upstream hub answers `{code:"conflict", reason:"FINGERPRINT_MISMATCH"}` (HTTP 409); the offline engine puts
 * the reason in `code`. Match either.
 */
export function errorIs(err: { code: string; reason: string }, reason: string): boolean {
  return err.code === reason || err.reason === reason;
}

/**
 * Whether a session may carry a confirmation card worth reading. Offline sandbox: always read (cheap, in-memory).
 * Live hub: only sessions the listing reports as waiting or with a pending_action_fingerprint, so providers without
 * cards are not probed on every refresh.
 */
export function shouldReadPendingAction(
  mode: FleetMode,
  session: Pick<SessionRef, "status" | "pendingActionFingerprint">,
  waitingForUser = false,
): boolean {
  if (mode !== "live") return true;
  return session.status === "waiting" || Boolean(session.pendingActionFingerprint) || waitingForUser;
}

export const useFleetStore = create<FleetStoreState>((set, get) => {
  const pushToast = (
    tone: ToastNotice["tone"],
    title: string,
    detail?: string,
  ) => {
    set({ toast: { id: ++toastSeq, tone, title, detail } });
  };

  const rememberApproval = (
    sessionKey: string,
    decision: string,
    undoable: boolean,
    pending: PendingActionSnapshot | undefined,
    summaryOverride?: string,
  ) => {
    const session = get().sessions.find((item) => item.sessionKey === sessionKey);
    const account = session
      ? get().accounts.find((item) => item.id === session.accountId)
      : undefined;
    const entry = buildApprovalEntry({
      id: `audit-${++toastSeq}`,
      sessionKey,
      accountId: session?.accountId ?? "",
      agentName: account?.name || session?.accountId || "Agent",
      decision,
      summary: summaryOverride || pending?.command || pending?.prompt || pending?.title || session?.title || decision,
      fingerprint: pending?.cardFingerprint ?? "",
      at: new Date().toISOString(),
      undoable,
    });
    set((s) => ({ approvalAudit: [entry, ...s.approvalAudit].slice(0, 24) }));
  };

  const withBusy = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    set((s) => ({ busyKeys: { ...s.busyKeys, [key]: true } }));
    try {
      return await fn();
    } finally {
      set((s) => {
        const next = { ...s.busyKeys };
        delete next[key];
        return { busyKeys: next };
      });
    }
  };

  const fetchPendingActionSafe = async (
    transport: FleetTransport,
    sessionKey: string,
  ): Promise<{ supported: boolean; action: PendingActionSnapshot | null }> => {
    try {
      const raw = await transport.rpc("club.actions.read", {
        session_key: sessionKey,
      });
      return { supported: true, action: normalizePendingAction(raw) };
    } catch (err) {
      const { code, reason, message } = extractErr(err);
      // Upstream answers 501 {code:"unsupported"} for providers without in-page cards. That is per session /
      // provider, never a reason to stop reading cards on the other sessions.
      if (
        code.toLowerCase().includes("unsupported") ||
        reason.toLowerCase().includes("unsupported") ||
        message.toLowerCase().includes("unsupported")
      ) {
        return { supported: false, action: null };
      }
      return { supported: true, action: null };
    }
  };

  const handleSseUpdate = (payload: SseUpdatedPayload) => {
    const keys = Array.isArray(payload.session_keys) ? payload.session_keys : [];
    set((s) => ({
      ssePulseCount: s.ssePulseCount + 1,
      lastSseAt: new Date().toISOString(),
      lastSseKeys: keys,
    }));

    if (keys.length > 0) {
      void get().refetchSessionsByKeys(keys);
    } else {
      void get().refetchAll();
    }
  };

  return {
    mode: "offline",
    initialized: false,
    pendingActionSupported: true,
    accounts: [],
    sessions: [],
    messagesBySession: {},
    pendingActionsBySession: {},
    leases: [],
    liveState: { sessions: {}, pendingActionSupported: true },
    focusedAccountId: null,
    peekSessionKey: null,
    ssePulseCount: 0,
    lastSseAt: null,
    lastSseKeys: [],
    toctouShakeSessionKey: null,
    toast: null,
    busyKeys: {},
    approvalAudit: [],
    _transport: null,
    _offlineEngine: null,
    _unsubscribe: null,

    init: async (forceMode) => {
      const prevUnsub = get()._unsubscribe;
      if (prevUnsub) prevUnsub();

      let mode: FleetMode = forceMode ?? "offline";
      if (!forceMode) {
        const probe = await probeLiveBffMode();
        mode = probe.mode;
      }

      const offlineEngine =
        mode === "offline" ? new OfflineFleetEngine() : get()._offlineEngine;
      const transport: FleetTransport =
        mode === "live"
          ? new LiveBffTransport()
          : (offlineEngine ?? new OfflineFleetEngine());

      const unsub = transport.subscribe(handleSseUpdate);

      set({
        mode,
        approvalAudit: [],
        _transport: transport,
        _offlineEngine: mode === "offline" ? (transport as OfflineFleetEngine) : offlineEngine,
        _unsubscribe: unsub,
      });

      await get().refetchAll();
      set({ initialized: true });
    },

    switchMode: async (targetMode) => {
      if (targetMode === "live") {
        const probe = await probeLiveBffMode();
        if (!probe.connected) {
          pushToast(
            "warning",
            "Local hub not detected",
            "Run `npm run live` to start personal-agent-club serve -demo. Staying in Offline Sandbox.",
          );
          return;
        }
      }
      await get().init(targetMode);
      pushToast(
        "info",
        targetMode === "live" ? "Connected to Local Hub" : "Switched to Offline Sandbox",
        targetMode === "live"
          ? "Streaming real RPC & SSE via loopback BFF"
          : "Using sanitized synthetic fleet with in-browser SSE",
      );
    },

    refetchAll: async () => {
      const transport = get()._transport;
      if (!transport) return;

      const [statusRaw, sessionsRaw, liveBulkRaw, leasesBulkRaw] = await Promise.all([
        transport.rpc("agentsrc.status"),
        transport.rpc("agentsrc.sessions"),
        // The live hub needs session_key / account_id for these; only the offline sandbox has a bulk form.
        transport.mode === "live" ? null : transport.rpc("club.live").catch(() => null),
        transport.mode === "live" ? null : transport.rpc("club.leases.list").catch(() => null),
      ]);

      const accounts = normalizeAccounts(statusRaw);
      const sessions = normalizeSessions(sessionsRaw);
      let liveState = liveBulkRaw
        ? normalizeLiveState(liveBulkRaw)
        : { sessions: {}, pendingActionSupported: true };
      let leases = leasesBulkRaw ? normalizeLeases(leasesBulkRaw) : [];

      // Real serve -demo requires account_id for club.leases.list and session_key for club.live
      if (!leasesBulkRaw && accounts.length > 0) {
        const perAccountLeases = await Promise.all(
          accounts.map((a) =>
            transport
              .rpc("club.leases.list", { account_id: a.id })
              .then((r) => normalizeLeases(r))
              .catch(() => []),
          ),
        );
        leases = perAccountLeases.flat();
      }
      if (!liveBulkRaw && sessions.length > 0) {
        const perSessionLive = await Promise.all(
          sessions.map(async (s) => {
            const r = await transport
              .rpc("club.live", { session_key: s.sessionKey })
              .catch(() => null);
            return { sk: s.sessionKey, raw: r };
          }),
        );
        const merged: ClubLiveState["sessions"] = {};
        for (const item of perSessionLive) {
          if (item.raw && typeof item.raw === "object") {
            const norm = normalizeLiveState({ [item.sk]: item.raw });
            if (norm.sessions[item.sk]) {
              merged[item.sk] = norm.sessions[item.sk];
            }
          }
        }
        liveState = { sessions: merged, pendingActionSupported: true };
      }

      // Hydrate status from club.live where Ref.status is omitted (serve -demo quirk)
      const hydratedSessions = sessions.map((s) => {
        const live = liveState.sessions[s.sessionKey];
        if (!s.status && live) {
          return {
            ...s,
            status: live.waitingForUser
              ? ("waiting" as const)
              : live.running
                ? ("running" as const)
                : ("idle" as const),
          };
        }
        return s;
      });

      const messagesBySession: Record<string, SessionMessage[]> = {
        ...get().messagesBySession,
      };
      const pendingActionsBySession: Record<string, PendingActionSnapshot> = {};
      let probed = 0;
      let supportedCount = 0;

      await Promise.all(
        hydratedSessions.map(async (s) => {
          const msgRaw = await transport
            .rpc("agentsrc.messages", { session_key: s.sessionKey })
            .catch(() => ({ messages: [] }));
          messagesBySession[s.sessionKey] = normalizeMessages(msgRaw);

          if (
            shouldReadPendingAction(
              transport.mode,
              s,
              liveState.sessions[s.sessionKey]?.waitingForUser,
            )
          ) {
            probed += 1;
            const pa = await fetchPendingActionSafe(transport, s.sessionKey);
            if (pa.supported) supportedCount += 1;
            if (pa.action) pendingActionsBySession[s.sessionKey] = pa.action;
          }
        }),
      );
      // Cards are "unsupported" only when every probed session said so.
      const pendingActionSupported = probed === 0 || supportedCount > 0;

      set({
        accounts,
        sessions: hydratedSessions,
        messagesBySession,
        pendingActionsBySession,
        leases,
        liveState: { ...liveState, pendingActionSupported },
        pendingActionSupported,
      });
    },

    refetchSessionsByKeys: async (sessionKeys) => {
      const transport = get()._transport;
      if (!transport || sessionKeys.length === 0) return;

      const [statusRaw, sessionsRaw, liveBulkRaw, leasesBulkRaw] = await Promise.all([
        transport.rpc("agentsrc.status"),
        transport.rpc("agentsrc.sessions"),
        // The live hub needs session_key / account_id for these; only the offline sandbox has a bulk form.
        transport.mode === "live" ? null : transport.rpc("club.live").catch(() => null),
        transport.mode === "live" ? null : transport.rpc("club.leases.list").catch(() => null),
      ]);

      const accounts = normalizeAccounts(statusRaw);
      const sessions = normalizeSessions(sessionsRaw);
      let liveState = liveBulkRaw
        ? normalizeLiveState(liveBulkRaw)
        : { sessions: {}, pendingActionSupported: true };
      let leases = leasesBulkRaw ? normalizeLeases(leasesBulkRaw) : [];

      // Real serve -demo requires account_id for club.leases.list and session_key for club.live
      if (!leasesBulkRaw && accounts.length > 0) {
        const perAccountLeases = await Promise.all(
          accounts.map((a) =>
            transport
              .rpc("club.leases.list", { account_id: a.id })
              .then((r) => normalizeLeases(r))
              .catch(() => []),
          ),
        );
        leases = perAccountLeases.flat();
      }
      if (!liveBulkRaw && sessions.length > 0) {
        const perSessionLive = await Promise.all(
          sessions.map(async (s) => {
            const r = await transport
              .rpc("club.live", { session_key: s.sessionKey })
              .catch(() => null);
            return { sk: s.sessionKey, raw: r };
          }),
        );
        const merged: ClubLiveState["sessions"] = {};
        for (const item of perSessionLive) {
          if (item.raw && typeof item.raw === "object") {
            const norm = normalizeLiveState({ [item.sk]: item.raw });
            if (norm.sessions[item.sk]) {
              merged[item.sk] = norm.sessions[item.sk];
            }
          }
        }
        liveState = { sessions: merged, pendingActionSupported: true };
      }

      const nextMessages = { ...get().messagesBySession };
      const nextPending = { ...get().pendingActionsBySession };
      let supported = get().pendingActionSupported;

      await Promise.all(
        sessionKeys.map(async (sk) => {
          const msgRaw = await transport
            .rpc("agentsrc.messages", { session_key: sk })
            .catch(() => ({ messages: [] }));
          nextMessages[sk] = normalizeMessages(msgRaw);

          const listed = sessions.find((x) => x.sessionKey === sk);
          const mayHaveCard =
            !listed ||
            shouldReadPendingAction(transport.mode, listed, liveState.sessions[sk]?.waitingForUser);
          if (!mayHaveCard) {
            // The listing says this session is no longer waiting: its card is gone (resolved in place).
            delete nextPending[sk];
            return;
          }
          const pa = await fetchPendingActionSafe(transport, sk);
          if (pa.supported) supported = true;
          if (pa.action) {
            nextPending[sk] = pa.action;
          } else {
            delete nextPending[sk];
          }
        }),
      );

      const hydratedSessions = sessions.map((s) => {
        const live = liveState.sessions[s.sessionKey];
        if (!s.status && live) {
          return {
            ...s,
            status: live.waitingForUser
              ? ("waiting" as const)
              : live.running
                ? ("running" as const)
                : ("idle" as const),
          };
        }
        return s;
      });

      set({
        accounts,
        sessions: hydratedSessions,
        messagesBySession: nextMessages,
        pendingActionsBySession: nextPending,
        leases,
        liveState: { ...liveState, pendingActionSupported: supported },
        pendingActionSupported: supported,
      });
    },

    setFocusedAccountId: (accountId) => set({ focusedAccountId: accountId }),

    setPeekSessionKey: async (sessionKey) => {
      set({ peekSessionKey: sessionKey });
      if (!sessionKey) return;
      const transport = get()._transport;
      if (!transport) return;
      // SessionPeek uses X-Ensemble-View: open per protocol spec
      const raw = await transport
        .rpc("agentsrc.messages", { session_key: sessionKey }, { viewOpen: true })
        .catch(() => null);
      if (raw) {
        set((s) => ({
          messagesBySession: {
            ...s.messagesBySession,
            [sessionKey]: normalizeMessages(raw),
          },
        }));
      }
    },

    clearToast: () => set({ toast: null }),

    undoApproval: async (auditId) => {
      const entry = get().approvalAudit.find((item) => item.id === auditId);
      if (!entry || entry.undone) {
        pushToast("info", "Nothing to undo", "That decision is already settled.");
        return;
      }
      if (get().mode !== "offline" || !entry.undoable) {
        pushToast(
          "info",
          "Live decisions stay settled",
          "This trail is a local receipt. The hub does not rewind a resolved card.",
        );
        return;
      }
      if (!canUndoEntry(get().approvalAudit, auditId)) {
        pushToast("info", "Undo the latest decision first", `${entry.agentName} has a newer card decision.`);
        return;
      }
      const engine = get()._offlineEngine;
      if (!engine || !engine.undoLastResolution(entry.sessionKey)) {
        pushToast("warning", "Card cannot be restored", "The session no longer matches that decision.");
        return;
      }
      set((s) => ({
        approvalAudit: s.approvalAudit.map((item) =>
          item.id === auditId ? { ...item, undone: true } : item,
        ),
      }));
      pushToast("success", "Decision undone", `${entry.agentName} is pending again.`);
    },

    resolveAction: async (sessionKey, decision, cardFingerprint) => {
      const transport = get()._transport;
      if (!transport) return;

      const pending = get().pendingActionsBySession[sessionKey];
      await withBusy(`resolve:${sessionKey}`, async () => {
        try {
          await transport.rpc("club.actions.resolve", {
            session_key: sessionKey,
            decision,
            card_fingerprint: cardFingerprint,
          });
          rememberApproval(sessionKey, decision, transport.mode === "offline", pending);
          const headline =
            decision === "deny" ? "Action denied" : decision === "allow" ? "Action approved" : "Choice recorded";
          pushToast(
            "success",
            headline,
            `Sent '${decision}' with verified fingerprint ${cardFingerprint}`,
          );
        } catch (err) {
          const e = extractErr(err);
          const { code, message } = e;
          if (errorIs(e, "FINGERPRINT_MISMATCH")) {
            set({ toctouShakeSessionKey: sessionKey });
            setTimeout(() => {
              if (get().toctouShakeSessionKey === sessionKey) {
                set({ toctouShakeSessionKey: null });
              }
            }, 1400);
            pushToast("warning", "TOCTOU Fingerprint Mismatch", message);
            await get().refetchSessionsByKeys([sessionKey]);
          } else if (errorIs(e, "NO_PENDING_ACTION")) {
            pushToast("info", "Card already answered", message);
            await get().refetchSessionsByKeys([sessionKey]);
          } else {
            pushToast("error", `Resolve failed (${code})`, message);
          }
        }
      });
    },

    replyToSession: async (sessionKey, text) => {
      const transport = get()._transport;
      if (!transport) return;

      const optionReply = text.match(/^([A-C])[：:\s]/i);
      await withBusy(`reply:${sessionKey}`, async () => {
        try {
          await transport.rpc("agentsrc.send", {
            session_key: sessionKey,
            client_id: newClientId(),
            text,
          });
          if (optionReply) {
            rememberApproval(
              sessionKey,
              `option:${optionReply[1].toUpperCase()}`,
              false,
              undefined,
              text,
            );
          }
          pushToast("success", optionReply ? "Choice recorded" : "Instruction sent", text);
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Send failed (${code})`, message);
        }
      });
    },

    markSessionRead: async (sessionKey) => {
      const transport = get()._transport;
      if (!transport) return;
      await transport.rpc("agentsrc.mark_read", { session_key: sessionKey });
      pushToast("info", "Marked read", sessionKey);
    },

    grantFollowLease: async (sessionKey, opts) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy(`lease:${sessionKey}`, async () => {
        try {
          await transport.rpc("club.leases.grant", {
            session_key: sessionKey,
            // upstream: ttl is a duration string or ttl_ms; the cockpit works in minutes
            ttl_ms: (opts?.ttl ?? 360) * 60_000,
            max_turns: opts?.maxTurns ?? 10,
            allow_background: opts?.allowBackground ?? true,
          });
          pushToast(
            "success",
            "FollowLease granted (Session Continuation)",
            `${opts?.maxTurns ?? 10} turns · ${(opts?.ttl ?? 360) / 60}h TTL`,
          );
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Lease grant failed (${code})`, message);
        }
      });
    },

    revokeLease: async (params) => {
      const transport = get()._transport;
      if (!transport) return;
      await withBusy(`revoke:${params.leaseId || params.accountId || "all"}`, async () => {
        try {
          await transport.rpc("club.leases.revoke", {
            lease_id: params.leaseId,
            session_key: params.sessionKey,
            account_id: params.accountId,
          });
          pushToast("info", "FollowLease revoked", params.leaseId || params.accountId);
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Revoke failed (${code})`, message);
        }
      });
    },

    updateAccountControl: async (accountId, control) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy(`control:${accountId}`, async () => {
        try {
          const activeBefore = get().leases.filter((l) => l.accountId === accountId && l.active).length;
          const res = (await transport.rpc("club.accounts.update", {
            account_id: accountId,
            assistant_control: control,
          })) as { auto_revoked_leases?: number };

          // Always re-verify leases via club.leases.list per protocol spec
          if (transport.mode === "live") {
            // The live hub lists leases per account: replace only this account's rows.
            const leasesRaw = await transport
              .rpc("club.leases.list", { account_id: accountId })
              .catch(() => ({ leases: [] }));
            const fresh = normalizeLeases(leasesRaw);
            set((st) => ({
              leases: [...st.leases.filter((l) => l.accountId !== accountId), ...fresh],
            }));
          } else {
            const leasesRaw = await transport.rpc("club.leases.list").catch(() => ({ leases: [] }));
            set({ leases: normalizeLeases(leasesRaw) });
          }

          // Upstream does not report a count: derive it from the re-listed leases (revoked ones turn inactive).
          const activeAfter = get().leases.filter((l) => l.accountId === accountId && l.active).length;
          const revoked = res?.auto_revoked_leases ?? Math.max(0, activeBefore - activeAfter);
          pushToast(
            revoked > 0 ? "warning" : "success",
            `${accountId} gate -> ${control.toUpperCase()}`,
            revoked > 0
              ? `Hub auto-revoked ${revoked} FollowLease(s) on control downgrade`
              : `Updated assistant_control to '${control}'`,
          );
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Gate update failed (${code})`, message);
        }
      });
    },

    toggleAccountPause: async (accountId, paused) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy(`pause:${accountId}`, async () => {
        try {
          await transport.rpc("club.accounts.update", {
            account_id: accountId,
            paused,
          });
          pushToast(
            paused ? "warning" : "success",
            paused ? `Circuit breaker tripped: ${accountId} paused` : `${accountId} resumed`,
          );
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Pause toggle failed (${code})`, message);
        }
      });
    },

    switchAccountModel: async (accountId, model) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy(`model:${accountId}`, async () => {
        try {
          await transport.rpc("club.accounts.models", { account_id: accountId });
          await transport.rpc("club.accounts.update", {
            account_id: accountId,
            default_model: model,
          });
          pushToast("success", `Model switched for ${accountId}`, `Now using ${model}`);
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Model switch failed (${code})`, message);
        }
      });
    },

    syncAccountQuota: async (accountId) => {
      const transport = get()._transport;
      if (!transport) return;
      await withBusy(`sync:${accountId}`, async () => {
        await transport.rpc("club.accounts.sync", { account_id: accountId });
        pushToast("info", `Quota synced for ${accountId}`);
      });
    },

    dispatchTask: async (targets, text) => {
      const transport = get()._transport;
      if (!transport) return [];

      return withBusy("dispatch", async () => {
        const started: string[] = [];
        const errors: string[] = [];

        for (const t of targets) {
          try {
            const acct = get().accounts.find((a) => a.id === t.accountId);
            // Only ask for a model switch when one was actually picked: providers without model selection
            // answer 501 MODEL_UNAVAILABLE to any `model`.
            const wantsModel = Boolean(t.model) && t.model !== "default" && t.model !== acct?.defaultModel;
            const res = await transport.rpc("club.sessions.start", {
              account_id: t.accountId,
              text,
              ...(wantsModel ? { model: t.model } : {}),
            });
            const sk = startedSessionKey(res);
            if (sk) started.push(sk);
          } catch (err) {
            const { code, message } = extractErr(err);
            errors.push(`${t.accountId}: ${code} (${message})`);
          }
        }

        if (started.length > 0 && errors.length === 0) {
          pushToast(
            "success",
            `Dispatched to ${started.length} agent(s)`,
            `New sessions inserted via SSE: ${started.join(", ")}`,
          );
        } else if (errors.length > 0) {
          pushToast(
            "warning",
            `Dispatched ${started.length}, blocked ${errors.length}`,
            errors.join(" | "),
          );
        }
        return started;
      });
    },

    adoptVerdict: async (winnerSessionKey, otherSessionKeys, nextInstruction) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy("adopt", async () => {
        try {
          await transport.rpc("agentsrc.send", {
            session_key: winnerSessionKey,
            client_id: newClientId(),
            text: nextInstruction,
          });
          await Promise.all(
            otherSessionKeys.map((sk) =>
              transport.rpc("agentsrc.mark_read", { session_key: sk }),
            ),
          );
          pushToast(
            "success",
            "Winner adopted",
            `Sent next step to ${winnerSessionKey}; marked ${otherSessionKeys.length} other(s) read`,
          );
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Adopt failed (${code})`, message);
        }
      });
    },

    askAllSessions: async (sessionKeys, question) => {
      const transport = get()._transport;
      if (!transport) return;

      await withBusy("askAll", async () => {
        await Promise.all(
          sessionKeys.map((sk) =>
            transport.rpc("agentsrc.send", { session_key: sk, client_id: newClientId(), text: question }),
          ),
        );
        pushToast("success", `Broadcast follow-up to ${sessionKeys.length} agents`, question);
      });
    },

    rerouteAccount: async (fromAccountId, toAccountId, handoffSummary) => {
      const transport = get()._transport;
      if (!transport) return null;

      return withBusy(`reroute:${fromAccountId}`, async () => {
        try {
          const res = await transport.rpc("club.sessions.start", {
            account_id: toAccountId,
            text: `[Handoff from ${fromAccountId}] ${handoffSummary}`,
          });
          const handoffKey = startedSessionKey(res);
          pushToast(
            "success",
            `Rerouted ${fromAccountId} -> ${toAccountId}`,
            `Opened new handoff session ${handoffKey || ""}`,
          );
          return handoffKey;
        } catch (err) {
          const { code, message } = extractErr(err);
          pushToast("error", `Reroute failed (${code})`, message);
          return null;
        }
      });
    },

    probeLiveToctou: async (sessionKey) => {
      const pa = get().pendingActionsBySession[sessionKey];
      if (!pa) return;
      await get().resolveAction(sessionKey, "deny", `${pa.cardFingerprint}-stale`);
    },

    simulateToctouDrift: (sessionKey) => {
      const eng = get()._offlineEngine;
      if (!eng) return;
      const nextFp = eng.simulateExternalFingerprintDrift(sessionKey);
      if (nextFp) {
        pushToast(
          "warning",
          "Simulated external hub drift",
          `Hub rotated card fingerprint to ${nextFp}. Clicking Allow now will trigger FINGERPRINT_MISMATCH.`,
        );
      }
    },
  };
});
