import { beforeEach, describe, expect, it } from "vitest";
import { useFleetStore } from "./fleetStore";

const SAFE = "sess:muse:unit-test-gate";
const REDLINE = "sess:claude_duet:release-push";

async function flush() {
  for (let i = 0; i < 30; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("offline approval audit and undo", () => {
  beforeEach(async () => {
    useFleetStore.getState()._unsubscribe?.();
    await useFleetStore.getState().init("offline");
  });

  it("records an allow, then undo returns the card to pending", async () => {
    const pending = useFleetStore.getState().pendingActionsBySession[SAFE];
    expect(pending?.safeEligible).toBe(true);

    await useFleetStore.getState().resolveAction(SAFE, "allow", pending!.cardFingerprint);
    await flush();

    let state = useFleetStore.getState();
    expect(state.pendingActionsBySession[SAFE]).toBeUndefined();
    expect(state.approvalAudit[0]?.decision).toBe("allow");
    expect(state.approvalAudit[0]?.agentName).toBe("Muse Architect");
    expect(state.approvalAudit[0]?.undoable).toBe(true);
    expect(state.sessions.find((session) => session.sessionKey === SAFE)?.status).toBe("running");

    await useFleetStore.getState().undoApproval(state.approvalAudit[0]!.id);
    await flush();

    state = useFleetStore.getState();
    expect(state.approvalAudit[0]?.undone).toBe(true);
    expect(state.pendingActionsBySession[SAFE]?.cardFingerprint).toBe(pending!.cardFingerprint);
    expect(state.sessions.find((session) => session.sessionKey === SAFE)?.status).toBe("waiting");
    expect(state.toast?.title).toBe("Decision undone");
  });

  it("records a deny without treating a fingerprint mismatch as a decision", async () => {
    await useFleetStore.getState().resolveAction(REDLINE, "deny", "fp-stale-wrong");
    expect(useFleetStore.getState().approvalAudit).toEqual([]);
    expect(useFleetStore.getState().toast?.title).toBe("TOCTOU Fingerprint Mismatch");

    const pending = useFleetStore.getState().pendingActionsBySession[REDLINE];
    await useFleetStore.getState().resolveAction(REDLINE, "deny", pending!.cardFingerprint);
    await flush();
    const state = useFleetStore.getState();
    expect(state.approvalAudit[0]?.decision).toBe("deny");
    expect(state.sessions.find((session) => session.sessionKey === REDLINE)?.status).toBe("idle");
  });
});
