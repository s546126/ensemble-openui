import type {
  AccountStatus,
  ClubLiveState,
  ControlLevel,
  FollowLease,
  PendingActionSnapshot,
  QuotaBucket,
  SessionMessage,
  SessionRef,
} from "../protocol/types";

type UnknownRecord = Record<string, unknown>;

function asRecord(v: unknown): UnknownRecord {
  return v && typeof v === "object" ? (v as UnknownRecord) : {};
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function normalizeControl(v: unknown): ControlLevel {
  const s = String(v || "confirm").toLowerCase();
  if (s === "off" || s === "read" || s === "confirm" || s === "follow" || s === "auto") {
    return s;
  }
  return "confirm";
}

function normalizeBuckets(rawAccount: UnknownRecord): QuotaBucket[] {
  const direct = rawAccount.quotaBuckets;
  if (Array.isArray(direct)) {
    return direct as QuotaBucket[];
  }
  const quotaObj = asRecord(rawAccount.quota);
  const buckets = Array.isArray(quotaObj.buckets)
    ? quotaObj.buckets
    : Array.isArray(quotaObj.details)
      ? quotaObj.details
      : [];
  if (buckets.length === 0 && typeof quotaObj.percent === "number") {
    const selected = asString(quotaObj.selected, "requests:5h").toLowerCase();
    const resetsAt = asNumber(quotaObj.resetsAt, 0);
    const resetsInMinutes = resetsAt
      ? Math.max(1, Math.round((resetsAt - Date.now()) / 60_000))
      : 30;
    return [
      {
        id: selected,
        label: asString(quotaObj.label, `${quotaObj.percent}% left`),
        window: selected.includes("month")
          ? "month"
          : selected.includes("week")
            ? "week"
            : selected.includes("day")
              ? "day"
              : "5h",
        unit: selected.includes("credit") ? "credits" : "requests",
        remaining: Math.round(quotaObj.percent),
        limit: 100,
        resetsInMinutes,
      },
    ];
  }
  return buckets.map((b, idx) => {
    const rec = asRecord(b);
    const hasPct = typeof rec.percent === "number";
    const limit = asNumber(rec.limit ?? rec.max ?? rec.total, hasPct ? 100 : 100);
    const used = asNumber(rec.used, 0);
    // Upstream `remaining` is a 0..1 fraction and `percent` is 0..100; absolute counts come from limit - used.
    const hasCounts = typeof rec.limit === "number" && typeof rec.used === "number";
    const remaining =
      typeof rec.remaining === "number" && rec.remaining > 1
        ? rec.remaining
        : hasCounts
          ? Math.max(0, limit - used)
          : hasPct
            ? Math.round(((rec.percent as number) / 100) * limit)
            : Math.max(0, limit - used);
    const windowRaw = asString(rec.window ?? rec.period ?? rec.selected, "5h").toLowerCase();
    const win: QuotaBucket["window"] =
      windowRaw.includes("month")
        ? "month"
        : windowRaw.includes("week")
          ? "week"
          : windowRaw.includes("day") || windowRaw.includes("24h")
            ? "day"
            : "5h";
    const unitRaw = asString(rec.unit ?? rec.kind, "requests").toLowerCase();
    const unit: QuotaBucket["unit"] = unitRaw.includes("credit") ? "credits" : "requests";
    const resetsAt = asNumber(rec.resetsAt, 0);
    const resetsInMinutes =
      typeof rec.resets_in_minutes === "number"
        ? rec.resets_in_minutes
        : typeof rec.resetsInMinutes === "number"
          ? rec.resetsInMinutes
          : resetsAt
            ? Math.max(1, Math.round((resetsAt - Date.now()) / 60_000))
            : 30;
    return {
      id: asString(rec.id ?? rec.selected, `bucket-${idx}`),
      label: asString(rec.label ?? rec.name, `${win} ${unit}`),
      window: win,
      unit,
      remaining,
      limit,
      resetsInMinutes,
    };
  });
}

export function normalizeAccounts(raw: unknown): AccountStatus[] {
  const rec = asRecord(raw);
  const list = Array.isArray(rec.accounts) ? rec.accounts : Array.isArray(raw) ? raw : [];
  return list.map((item, idx) => {
    const a = asRecord(item);
    const id = asString(a.accountId ?? a.id ?? a.account_id ?? a.name, `account-${idx}`);
    const paused = asBool(a.paused, asString(a.status, "").toLowerCase() === "paused");
    const buckets = normalizeBuckets(a);
    const exhausted = buckets.some((b) => b.limit > 0 && b.remaining <= 0);
    const low = buckets.some((b) => b.limit > 0 && b.remaining / b.limit < 0.25);
    const health: AccountStatus["health"] = paused
      ? "paused"
      : exhausted
        ? "exhausted"
        : low
          ? "degraded"
          : "healthy";

    const modelsRaw = a.availableModels ?? a.available_models ?? a.models;
    const defaultModel = asString(a.defaultModel ?? a.default_model ?? a.currentModel ?? a.model, "default");
    const availableModels = Array.isArray(modelsRaw)
      ? modelsRaw.map((m) => (typeof m === "string" ? m : asString(asRecord(m).id ?? asRecord(m).name, String(m))))
      : [defaultModel];

    return {
      id,
      name: asString(a.displayNameEn ?? a.displayName ?? a.name ?? a.display_name ?? a.label, id),
      provider: asString(a.provider ?? a.platform ?? a.kind, "agent"),
      endpoint: asString(a.endpoint, `https://${id}.fleet.example/v1`),
      credentialRef: asString(a.credentialRef ?? a.credential_ref, `synth-cred-${id}`),
      assistantControl: normalizeControl(a.assistantControl ?? a.assistant_control),
      paused,
      defaultModel,
      availableModels,
      showQuota: asBool(a.showQuota ?? a.show_quota, true),
      health: (a.health as AccountStatus["health"]) || health,
      quotaBuckets: buckets,
    };
  });
}

export function normalizeSessions(raw: unknown): SessionRef[] {
  const rec = asRecord(raw);
  const list = Array.isArray(rec.sessions) ? rec.sessions : Array.isArray(raw) ? raw : [];
  return list.map((item, idx) => {
    const s = asRecord(item);
    const sessionKey = asString(s.sessionKey ?? s.session_key ?? s.key ?? s.id, `sess-${idx}`);
    const accountId = asString(s.accountId ?? s.account_id ?? s.account, "unknown");
    return {
      sessionKey,
      accountId,
      title: asString(s.title ?? s.name ?? s.summary, sessionKey),
      model: asString(s.model, "default"),
      unreadCount: asNumber(s.unreadCount ?? s.unread_count ?? s.unread, 0),
      updatedAt: asString(
        s.updatedAt ?? s.updated_at,
        typeof s.rankTimeMs === "number" ? new Date(s.rankTimeMs).toISOString() : new Date().toISOString(),
      ),
      status: s.status as SessionRef["status"],
      pendingActionFingerprint:
        asString(s.pendingActionFingerprint ?? s.pending_action_fingerprint, "") || undefined,
      preview: asString(s.previewText ?? s.preview ?? s.last_message ?? s.snippet, ""),
    };
  });
}

export function extractTextOptions(text: string): Array<{ key: string; label: string }> {
  const options: Array<{ key: string; label: string }> = [];
  const regex = /(?:^|\n)\s*([ABC])[：:.)]\s*(.+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    options.push({ key: match[1].toUpperCase(), label: match[2].trim() });
  }
  return options;
}

export function normalizeMessages(raw: unknown): SessionMessage[] {
  const rec = asRecord(raw);
  const list = Array.isArray(rec.messages) ? rec.messages : Array.isArray(raw) ? raw : [];
  return list.map((item, idx) => {
    const m = asRecord(item);
    // Upstream agentsrc.messages carries `blocks[]` (text / tool-call); fixtures carry flat `text`.
    const blocks = Array.isArray(m.blocks) ? m.blocks.map(asRecord) : [];
    const blockText = blocks
      .filter((b) => b.type === "text")
      .map((b) => asString(b.text, ""))
      .filter(Boolean)
      .join("\n");
    const blockTools = blocks
      .filter((b) => b.type === "tool-call")
      .map((b) => {
        const summary = asString(b.summary, asString(b.name, "tool"));
        const status = asString(b.status, "");
        return status ? `${summary} [${status}]` : summary;
      });
    const text = asString(m.text ?? m.content ?? m.body, "") || blockText;
    const existingOpts = Array.isArray(m.options)
      ? (m.options as Array<{ key: string; label: string }>)
      : extractTextOptions(text);
    const roleRaw = asString(m.role ?? m.sender, "assistant").toLowerCase();
    const role: SessionMessage["role"] =
      roleRaw === "user" || roleRaw === "human"
        ? "user"
        : roleRaw === "tool"
          ? "tool"
          : "assistant";
    return {
      id: asString(m.id ?? m.externalId ?? m.external_id, `msg-${idx}`),
      role,
      text,
      createdAt: asString(
        m.createdAt ?? m.created_at ?? m.timestamp,
        typeof m.createTimeMs === "number" ? new Date(m.createTimeMs).toISOString() : new Date().toISOString(),
      ),
      latencyMs: typeof m.latencyMs === "number" ? m.latencyMs : undefined,
      quotaCost: typeof m.quotaCost === "string" ? m.quotaCost : undefined,
      toolCalls: Array.isArray(m.toolCalls)
        ? m.toolCalls.map(String)
        : blockTools.length > 0
          ? blockTools
          : undefined,
      options: existingOpts.length > 0 ? existingOpts : undefined,
    };
  });
}

export function normalizeLiveState(raw: unknown): ClubLiveState {
  const rec = asRecord(raw);
  const sessions: ClubLiveState["sessions"] = {};
  const rawSessions = rec.sessions ?? rec.turns ?? rec;
  if (rawSessions && typeof rawSessions === "object" && !Array.isArray(rawSessions)) {
    for (const [key, val] of Object.entries(rawSessions as UnknownRecord)) {
      if (key === "pendingActionSupported") continue;
      const v = asRecord(val);
      const sk = asString(v.sessionKey ?? v.session_key, key);
      sessions[sk] = {
        sessionKey: sk,
        waitingForUser: asBool(v.waitingForUser ?? v.waiting_for_user, false),
        running: asBool(v.running ?? v.active, false),
        lastEventAt: asString(v.lastEventAt ?? v.last_event_at, new Date().toISOString()),
      };
    }
  }
  return {
    sessions,
    pendingActionSupported: asBool(rec.pendingActionSupported, true),
  };
}

function normalizeActionKind(v: unknown): PendingActionSnapshot["kind"] {
  const k = asString(v, "command").toLowerCase();
  if (k === "choice") return "choice";
  if (k === "tool" || k === "tool_call") return "tool";
  // Upstream PR #146 uses "run_command"; older fixtures use "command".
  return "command";
}

/**
 * Maps club.actions.read (`{action: PendingActionSnapshot | null}`, ensemble PR #146) to the cockpit's card.
 *
 * Upstream `auto_confirm_redline` is `{pass, reason}` where pass=true means the red-line filter is clear.
 * The cockpit's `autoConfirmRedline` flag means "a red line was HIT" (UNSAFE badge), so it is `!pass`.
 * Choice-card options are answered with 1-based `option:N`.
 */
export function normalizePendingAction(raw: unknown): PendingActionSnapshot | null {
  const rec = asRecord(raw);
  const act = asRecord(rec.action ?? (rec.card_fingerprint || rec.cardFingerprint ? rec : null));
  const fp = asString(act.cardFingerprint ?? act.card_fingerprint, "");
  if (!fp) return null;
  const rawOpts = Array.isArray(act.options) ? act.options : [];

  const redlineRaw = act.autoConfirmRedline ?? act.auto_confirm_redline;
  let redlineHit = false;
  let redlineReason = asString(act.redlineReason ?? act.redline_reason, "");
  if (redlineRaw && typeof redlineRaw === "object") {
    const rv = asRecord(redlineRaw);
    redlineHit = rv.pass === false;
    if (redlineHit && !redlineReason) redlineReason = asString(rv.reason, "");
  } else {
    redlineHit = asBool(redlineRaw, false);
  }

  const summary = asString(act.summary, "");
  const prompt = asString(act.prompt, "");
  const rawTitle = asString(act.title, "");
  const genericTitle = !rawTitle || /^run command$/i.test(rawTitle);

  return {
    sessionKey: asString(act.sessionKey ?? act.session_key, ""),
    kind: normalizeActionKind(act.kind),
    title: genericTitle ? summary || rawTitle || "Pending Action" : rawTitle,
    command: asString(act.command ?? act.tool_name, ""),
    prompt: prompt || undefined,
    summary: summary || undefined,
    options: rawOpts.map((o, idx) => {
      if (typeof o === "string") return { id: `option:${idx + 1}`, label: o };
      const ro = asRecord(o);
      return {
        id: asString(ro.id, `option:${idx + 1}`),
        label: asString(ro.label ?? ro.text, `Option ${idx + 1}`),
      };
    }),
    cardFingerprint: fp,
    safeEligible: asBool(act.safeEligible ?? act.safe_eligible, false),
    safeReason: asString(act.safeReason ?? act.safe_reason, ""),
    autoConfirmRedline: redlineHit,
    redlineReason: redlineReason || undefined,
    createdAt: asString(act.createdAt ?? act.created_at, new Date().toISOString()),
  };
}

/**
 * club.leases.list. Upstream FollowLease is camelCase `{leaseId, usedTurns, status: "active" | "revoked" | ...,
 * createdAt/expiresAt (ms), revokeReason}`; fixtures use `{id, turnsUsed, active, ttlMinutes}`.
 */
export function normalizeLeases(raw: unknown): FollowLease[] {
  const rec = asRecord(raw);
  const list = Array.isArray(rec.leases) ? rec.leases : Array.isArray(raw) ? raw : [];
  return list.map((item, idx) => {
    const l = asRecord(item);
    const createdMs = asNumber(l.createdAt, 0);
    const expiresMs = asNumber(l.expiresAt, 0);
    const ttlFromMs = createdMs && expiresMs ? Math.round((expiresMs - createdMs) / 60_000) : 0;
    const status = asString(l.status, "");
    const active = status ? status === "active" : asBool(l.active, true);
    return {
      id: asString(l.id ?? l.leaseId ?? l.lease_id, `lease-${idx}`),
      sessionKey: asString(l.sessionKey ?? l.session_key, ""),
      accountId: asString(l.accountId ?? l.account_id, ""),
      turnsUsed: asNumber(l.turnsUsed ?? l.usedTurns ?? l.turns_used, 0),
      maxTurns: asNumber(l.maxTurns ?? l.max_turns, 10),
      ttlMinutes: asNumber(l.ttlMinutes ?? l.ttl_minutes ?? l.ttl, ttlFromMs || 360),
      allowBackground: asBool(l.allowBackground ?? l.allow_background, true),
      expiresAt: expiresMs ? new Date(expiresMs).toISOString() : asString(l.expiresAt ?? l.expires_at, new Date().toISOString()),
      active,
      revokeReason: asString(l.revokeReason ?? l.revoke_reason, "") || undefined,
    };
  });
}
