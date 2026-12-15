import { describe, expect, it } from "vitest";
import {
  activityForAccount,
  buildApprovalEntry,
  canUndoEntry,
  cardVisualPhase,
  decisionHeadline,
  decisionKind,
  latestAuditForSession,
  type ApprovalAuditEntry,
} from "./approvalPhase";

function entry(partial: Partial<ApprovalAuditEntry> & Pick<ApprovalAuditEntry, "id" | "decision">): ApprovalAuditEntry {
  return buildApprovalEntry({
    sessionKey: "sess:muse:unit-test-gate",
    accountId: "muse",
    agentName: "Muse Architect",
    summary: "go test ./...",
    fingerprint: "fp-safe-3a48b1",
    at: "2026-12-15T05:01:00Z",
    undoable: true,
    ...partial,
  });
}

describe("approval card phases", () => {
  it("moves pending cards to approved, denied, or chosen", () => {
    expect(cardVisualPhase({ hasPending: true, latest: null })).toBe("pending");
    expect(cardVisualPhase({ hasPending: false, latest: entry({ id: "a1", decision: "allow" }) })).toBe("approved");
    expect(cardVisualPhase({ hasPending: false, latest: entry({ id: "a2", decision: "deny" }) })).toBe("denied");
    expect(cardVisualPhase({ hasPending: false, latest: entry({ id: "a3", decision: "option:2" }) })).toBe("chosen");
    expect(cardVisualPhase({ hasPending: false, latest: null })).toBe("settled");
    expect(
      cardVisualPhase({
        hasPending: false,
        latest: { ...entry({ id: "a4", decision: "allow" }), undone: true },
      }),
    ).toBe("settled");
  });

  it("labels decisions and only undoes the latest live entry", () => {
    expect(decisionHeadline("allow")).toBe("Approved");
    expect(decisionHeadline("deny")).toBe("Denied");
    expect(decisionHeadline("option:1")).toBe("Choice recorded");
    expect(decisionKind("option:1")).toBe("choice");

    const trail = [
      entry({ id: "newer", decision: "deny", sessionKey: "sess:claude_duet:release-push" }),
      entry({ id: "older", decision: "allow", sessionKey: "sess:claude_duet:release-push" }),
      entry({ id: "other", decision: "allow" }),
    ];
    expect(canUndoEntry(trail, "newer")).toBe(true);
    expect(canUndoEntry(trail, "older")).toBe(false);
    expect(canUndoEntry(trail, "missing")).toBe(false);
    expect(latestAuditForSession(trail, "sess:muse:unit-test-gate")?.id).toBe("other");
    expect(canUndoEntry([{ ...trail[2], undoable: false }], "other")).toBe(false);
  });

  it("counts waiting, running, and idle sessions per agent", () => {
    const counts = activityForAccount(
      [
        { accountId: "muse", status: "waiting" },
        { accountId: "muse", status: "running" },
        { accountId: "groq", status: "idle" },
        { accountId: "muse" },
      ],
      "muse",
    );
    expect(counts).toEqual({ waiting: 1, running: 1, idle: 1 });
  });
});
