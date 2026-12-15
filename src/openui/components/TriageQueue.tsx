import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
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
    const pendingActionSupported = useFleetStore((s) => s.pendingActionSupported);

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
          <span className="fb-tag">
            {pendingActionSupported
              ? "club.actions.read + A/B/C"
              : "Fallback: A/B/C + FollowLease"}
          </span>
        </div>

        {sorted.length === 0 ? (
          <div className="fb-empty">
            All sessions clear — no blocked agents right now.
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
      </div>
    );
  },
});
