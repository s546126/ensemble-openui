import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { CONTROL_LEVELS, type ControlLevel } from "../../protocol/types";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const GateDialSchema = z.object({
  accountId: z.string(),
});

const LEVEL_HINTS: Record<ControlLevel, string> = {
  off: "Blocked",
  read: "Observe only",
  confirm: "Ask each step",
  follow: "FollowLease OK",
  auto: "Autonomous",
};

export const GateDialComponent = defineComponent({
  name: "GateDial",
  props: GateDialSchema,
  description:
    "5-level tactile permission gate dial (off/read/confirm/follow/auto) for an Ensemble account. Downgrading to off/read/confirm auto-revokes active FollowLeases.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const account = useFleetStore((s) =>
      s.accounts.find((a) => a.id === props.accountId),
    );
    const activeLeaseCount = useFleetStore(
      (s) =>
        s.leases.filter((l) => l.accountId === props.accountId && l.active)
          .length,
    );
    const busy = useFleetStore((s) => Boolean(s.busyKeys[`control:${props.accountId}`]));

    if (!account) {
      return (
        <div className="fb-panel fb-empty">
          Account <code>{props.accountId}</code> not found.
        </div>
      );
    }

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-gate-dial"
        data-testid={`gate-dial-${account.id}`}
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">CONTROL GATE</span>
            <h4 className="fb-card-title">{account.name}</h4>
          </div>
          <span className={`fb-gate-pill fb-gate-${account.assistantControl}`}>
            {account.assistantControl.toUpperCase()}
          </span>
        </div>

        <div className="fb-gate-steps" role="radiogroup" aria-label={`Control gate for ${account.name}`}>
          {CONTROL_LEVELS.map((level) => {
            const active = account.assistantControl === level;
            const willRevoke =
              activeLeaseCount > 0 &&
              (account.assistantControl === "follow" || account.assistantControl === "auto") &&
              (level === "off" || level === "read" || level === "confirm");

            return (
              <button
                key={level}
                type="button"
                disabled={busy || active}
                className={`fb-gate-step ${active ? "is-active" : ""} fb-gate-step-${level}`}
                data-testid={`gate-step-${account.id}-${level}`}
                onClick={() => {
                  void triggerAction(
                    `Set ${account.id} control to ${level}`,
                    undefined,
                    buildCustomActionPlan("SetControl", {
                      accountId: account.id,
                      control: level,
                    }),
                  );
                }}
              >
                <span className="fb-gate-step-name">{level.toUpperCase()}</span>
                <span className="fb-gate-step-hint">
                  {willRevoke ? "Auto-revokes lease" : LEVEL_HINTS[level]}
                </span>
              </button>
            );
          })}
        </div>

        {activeLeaseCount > 0 && (
          <div className="fb-note-inline">
            {activeLeaseCount} active FollowLease(s). Downgrading to{" "}
            <code>off / read / confirm</code> triggers hub-side auto-revocation.
          </div>
        )}
      </div>
    );
  },
});
