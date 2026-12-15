import { defineComponent } from "@openuidev/react-lang";
import { RotateCcw } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { canUndoEntry, decisionHeadline, decisionKind } from "../approvalPhase";
import { BlockerCardComponent } from "./BlockerCard";

const TriageQueueSchema = z.object({
  sessionKeys: z.array(z.string()).optional(),
  sort: z.enum(["risk", "recent"]).optional(),
});

export const TriageQueueComponent = defineComponent({
  name: "TriageQueue",
  props: TriageQueueSchema,
  description:
    "Risk-sorted triage queue of blocked agent sessions combining sessions, club.live waitingForUser, and club.actions.read.",
  component: ({ props, bindSource }) => {
    const sessions = useFleetStore((s) => s.sessions);
    const pendingActions = useFleetStore((s) => s.pendingActionsBySession);
    const liveState = useFleetStore((s) => s.liveState);
    const focusedAccountId = useFleetStore((s) => s.focusedAccountId);
    const setFocusedAccountId = useFleetStore((s) => s.setFocusedAccountId);
    const pendingActionSupported = useFleetStore((s) => s.pendingActionSupported);
    const approvalAudit = useFleetStore((s) => s.approvalAudit);
    const undoApproval = useFleetStore((s) => s.undoApproval);
    const mode = useFleetStore((s) => s.mode);

    const candidateKeys =
      props.sessionKeys && props.sessionKeys.length > 0
        ? props.sessionKeys
        : sessions
            .filter(
              (s) =>
                s.status === "waiting" ||
                Boolean(pendingActions[s.sessionKey]) ||
                Boolean(liveState.sessions[s.sessionKey]?.waitingForUser),
            )
            .map((s) => s.sessionKey);

    const filtered = candidateKeys
      .map((sk) => sessions.find((s) => s.sessionKey === sk))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .filter((s) => !focusedAccountId || s.accountId === focusedAccountId);

    const sorted = [...filtered].sort((a, b) => {
      if (props.sort === "recent") {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      const riskScore = (sk: string) => {
        const pa = pendingActions[sk];
        if (pa?.autoConfirmRedline) return 3;
        if (pa) return 2;
        return 1;
      };
      return riskScore(b.sessionKey) - riskScore(a.sessionKey);
    });

    const InnerBlocker = BlockerCardComponent.component;
    const pendingCount = sorted.filter((session) => pendingActions[session.sessionKey]).length;
    const approvedCount = approvalAudit.filter((entry) => !entry.undone && entry.decision === "allow").length;
    const deniedCount = approvalAudit.filter((entry) => !entry.undone && entry.decision === "deny").length;
    const missingKeys = candidateKeys.filter((key) => !sessions.some((session) => session.sessionKey === key));

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-triage-queue"
        data-testid="triage-queue"
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">S1 · BLOCKER TRIAGE QUEUE</span>
            <h3 className="fb-section-title">
              {sorted.length} Session(s) in Triage
            </h3>
          </div>
          <div className="fb-status-badges" data-testid="triage-status-badges">
            <span className="fb-status-pill fb-status-waiting">{pendingCount} pending</span>
            <span className="fb-badge-safe">{approvedCount} approved</span>
            <span className="fb-badge-denied">{deniedCount} denied</span>
            <span className="fb-tag">
              {pendingActionSupported
                ? "club.actions.read + A/B/C"
                : "Fallback: A/B/C + FollowLease"}
            </span>
          </div>
        </div>

        {sorted.length === 0 ? (
          <div className="fb-empty" data-testid="triage-empty">
            <p className="fb-empty-title">
              {focusedAccountId
                ? `No blocked sessions for ${focusedAccountId}.`
                : missingKeys.length > 0
                  ? "Those session ids are not in this fleet."
                  : "All sessions clear — no blocked agents right now."}
            </p>
            <p className="fb-subtle">
              {focusedAccountId
                ? "Clear the fleet filter to see every waiting card."
                : "Pick another scenario, or wait for an agent to ask for approval."}
            </p>
            {focusedAccountId && (
              <button
                type="button"
                className="fb-btn fb-btn-secondary fb-btn-xs"
                data-testid="btn-clear-triage-filter"
                onClick={() => setFocusedAccountId(null)}
              >
                Show every agent
              </button>
            )}
          </div>
        ) : (
          <div className="fb-triage-list">
            {sorted.map((s) => (
              <InnerBlocker
                key={s.sessionKey}
                props={{ sessionKey: s.sessionKey }}
                renderNode={() => null}
              />
            ))}
          </div>
        )}

        <div className="fb-audit" data-testid="approval-audit">
          <div className="fb-panel-title-row">
            <span className="fb-kicker">DECISION TRAIL</span>
            <span className="fb-subtle">
              {mode === "offline"
                ? "Undo restores the card in this sandbox."
                : "Live hub receipts stay settled."}
            </span>
          </div>
          {approvalAudit.length === 0 ? (
            <div className="fb-empty fb-audit-empty" data-testid="approval-audit-empty">
              No decisions yet. Approve, deny, or pick an option and it will land here.
            </div>
          ) : (
            <ol className="fb-audit-list">
              {approvalAudit.slice(0, 6).map((entry) => {
                const kind = decisionKind(entry.decision);
                const undoable = mode === "offline" && canUndoEntry(approvalAudit, entry.id);
                return (
                  <li
                    key={entry.id}
                    className={`fb-audit-item is-${kind} ${entry.undone ? "is-undone" : ""}`}
                    data-testid={`audit-entry-${entry.sessionKey}`}
                  >
                    <span className="fb-agent-chip">{entry.agentName}</span>
                    <span className={`fb-decision-pill is-${kind}`}>
                      {entry.undone ? "Undone" : decisionHeadline(entry.decision)}
                    </span>
                    <span className="fb-audit-summary">{entry.summary}</span>
                    {undoable && (
                      <button
                        type="button"
                        className="fb-btn fb-btn-ghost fb-btn-xs"
                        data-testid={`btn-audit-undo-${entry.sessionKey}`}
                        onClick={() => void undoApproval(entry.id)}
                      >
                        <RotateCcw size={12} /> Undo
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    );
  },
});
