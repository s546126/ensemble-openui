export interface ApprovalAuditEntry {
  id: string;
  sessionKey: string;
  accountId: string;
  agentName: string;
  decision: string;
  summary: string;
  fingerprint: string;
  at: string;
  undone: boolean;
  /** Offline sandbox can restore the card. Live hub receipts stay settled. */
  undoable: boolean;
}

export type CardVisualPhase = "pending" | "approved" | "denied" | "chosen" | "settled";

export function buildApprovalEntry(
  input: Omit<ApprovalAuditEntry, "undone">,
): ApprovalAuditEntry {
  return { ...input, undone: false };
}

export function decisionKind(decision: string): "allow" | "deny" | "choice" {
  if (decision === "allow") return "allow";
  if (decision === "deny") return "deny";
  return "choice";
}

export function decisionHeadline(decision: string): string {
  if (decision === "allow") return "Approved";
  if (decision === "deny") return "Denied";
  if (decision.startsWith("option:")) return "Choice recorded";
  return "Resolved";
}

export function cardVisualPhase(input: {
  hasPending: boolean;
  latest: Pick<ApprovalAuditEntry, "decision" | "undone"> | null;
}): CardVisualPhase {
  if (input.hasPending) return "pending";
  if (!input.latest || input.latest.undone) return "settled";
  if (input.latest.decision === "allow") return "approved";
  if (input.latest.decision === "deny") return "denied";
  return "chosen";
}

/** Newest-first trail. Only the latest live decision for a session can be undone. */
export function canUndoEntry(trail: ApprovalAuditEntry[], entryId: string): boolean {
  const entry = trail.find((item) => item.id === entryId);
  if (!entry || entry.undone || !entry.undoable) return false;
  const latest = trail.find((item) => item.sessionKey === entry.sessionKey && !item.undone);
  return latest?.id === entry.id;
}

export function latestAuditForSession(
  trail: ApprovalAuditEntry[],
  sessionKey: string,
): ApprovalAuditEntry | null {
  return trail.find((item) => item.sessionKey === sessionKey && !item.undone) ?? null;
}

export interface AgentActivityCounts {
  waiting: number;
  running: number;
  idle: number;
}

export function activityForAccount(
  sessions: Array<{ accountId: string; status?: string }>,
  accountId: string,
): AgentActivityCounts {
  const counts: AgentActivityCounts = { waiting: 0, running: 0, idle: 0 };
  for (const session of sessions) {
    if (session.accountId !== accountId) continue;
    if (session.status === "waiting") counts.waiting += 1;
    else if (session.status === "running") counts.running += 1;
    else counts.idle += 1;
  }
  return counts;
}
