/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialDemoFleet } from "../../fixtures/demoFleet";
import type { ApprovalAuditEntry } from "../approvalPhase";
import { useFleetStore } from "../../store/fleetStore";

vi.mock("@openuidev/react-lang", async () => {
  const actual = await vi.importActual<typeof import("@openuidev/react-lang")>("@openuidev/react-lang");
  return {
    ...actual,
    useTriggerAction: () => () => undefined,
  };
});

import { BlockerCardComponent } from "./BlockerCard";
import { FleetPulseComponent } from "./FleetPulse";
import { TriageQueueComponent } from "./TriageQueue";

const SAFE = "sess:muse:unit-test-gate";
const REDLINE = "sess:claude_duet:release-push";

afterEach(() => {
  cleanup();
});

describe("custom OpenUI approval components", () => {
  beforeEach(() => {
    const fixture = createInitialDemoFleet();
    useFleetStore.setState({
      mode: "offline",
      accounts: fixture.accounts,
      sessions: fixture.sessions,
      messagesBySession: fixture.messagesBySession,
      pendingActionsBySession: fixture.pendingActions,
      leases: fixture.leases,
      approvalAudit: [],
      busyKeys: {},
      focusedAccountId: null,
      toctouShakeSessionKey: null,
      pendingActionSupported: true,
      liveState: { sessions: {}, pendingActionSupported: true },
    });
  });

  it("renders a pending safe card, then an approved stamp with undo", () => {
    const Blocker = BlockerCardComponent.component;
    const { rerender } = render(<Blocker props={{ sessionKey: SAFE }} renderNode={() => null} />);
    const card = screen.getByTestId(`blocker-card-${SAFE}`);
    expect(card.getAttribute("data-phase")).toBe("pending");
    expect(card.textContent).toContain("SAFE ELIGIBLE");
    expect(card.textContent).toContain("go test ./...");
    expect(screen.getByTestId(`btn-allow-${SAFE}`)).toBeTruthy();

    const audit: ApprovalAuditEntry = {
      id: "audit-safe",
      sessionKey: SAFE,
      accountId: "muse",
      agentName: "Muse Architect",
      decision: "allow",
      summary: "go test ./...",
      fingerprint: "fp-safe-3a48b1",
      at: "2026-12-15T05:02:00Z",
      undone: false,
      undoable: true,
    };
    useFleetStore.setState({
      pendingActionsBySession: {},
      approvalAudit: [audit],
      sessions: useFleetStore.getState().sessions.map((session) =>
        session.sessionKey === SAFE ? { ...session, status: "running" } : session,
      ),
    });
    rerender(<Blocker props={{ sessionKey: SAFE }} renderNode={() => null} />);

    expect(screen.getByTestId(`blocker-card-${SAFE}`).getAttribute("data-phase")).toBe("approved");
    expect(screen.getByTestId("stamp-approved").textContent).toContain("APPROVED");
    expect(screen.getByTestId(`btn-undo-${SAFE}`)).toBeTruthy();
    expect(screen.queryByTestId(`btn-allow-${SAFE}`)).toBeNull();
  });

  it("renders a denied redline card and an empty filtered triage queue", () => {
    const Blocker = BlockerCardComponent.component;
    const Triage = TriageQueueComponent.component;
    useFleetStore.setState({
      pendingActionsBySession: {},
      approvalAudit: [
        {
          id: "audit-deny",
          sessionKey: REDLINE,
          accountId: "claude_duet",
          agentName: "Claude Duet",
          decision: "deny",
          summary: "git push --force origin release/0.7",
          fingerprint: "fp-redline-7c91e2",
          at: "2026-12-15T05:03:00Z",
          undone: false,
          undoable: true,
        },
      ],
      sessions: useFleetStore.getState().sessions.map((session) =>
        session.sessionKey === REDLINE ? { ...session, status: "idle" } : session,
      ),
    });

    render(<Blocker props={{ sessionKey: REDLINE }} renderNode={() => null} />);
    expect(screen.getByTestId(`blocker-card-${REDLINE}`).getAttribute("data-phase")).toBe("denied");
    expect(screen.getByTestId("stamp-denied").textContent).toContain("DENIED");
    cleanup();

    useFleetStore.setState({ focusedAccountId: "groq" });
    render(<Triage props={{ sessionKeys: [SAFE, REDLINE], sort: "risk" }} renderNode={() => null} />);
    expect(screen.getByTestId("triage-empty").textContent).toContain("No blocked sessions for groq");
    expect(screen.getByTestId("btn-clear-triage-filter")).toBeTruthy();
    expect(screen.getByTestId(`audit-entry-${REDLINE}`).textContent).toContain("Denied");
  });

  it("shows multi-agent waiting and idle badges on FleetPulse", () => {
    const Pulse = FleetPulseComponent.component;
    render(<Pulse props={{}} renderNode={() => null} />);
    expect(screen.getByTestId("fleet-pulse")).toBeTruthy();
    expect(screen.getByTestId("badge-waiting-muse").textContent).toContain("WAIT");
    expect(screen.getByTestId("badge-waiting-claude_duet").textContent).toContain("WAIT");
    expect(screen.getByTestId("badge-idle-groq").textContent).toContain("IDLE");
  });

  it("explains a missing blocker session instead of rendering a blank card", () => {
    const Blocker = BlockerCardComponent.component;
    render(<Blocker props={{ sessionKey: "sess:missing:none" }} renderNode={() => null} />);
    expect(screen.getByTestId("blocker-missing-sess:missing:none").textContent).toContain("not in the fleet");
  });
});
