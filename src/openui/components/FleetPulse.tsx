import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { activityForAccount } from "../approvalPhase";

const FleetPulseSchema = z.object({
  accountIds: z.array(z.string()).optional(),
});

export const FleetPulseComponent = defineComponent({
  name: "FleetPulse",
  props: FleetPulseSchema,
  description:
    "Live fleet status strip showing agent accounts, 5-level control gates, and quota health. Clicking an account focuses/filters the cockpit.",
  component: ({ props, bindSource }) => {
    const accounts = useFleetStore((s) => s.accounts);
    const focusedAccountId = useFleetStore((s) => s.focusedAccountId);
    const setFocusedAccountId = useFleetStore((s) => s.setFocusedAccountId);
    const leases = useFleetStore((s) => s.leases);
    const sessions = useFleetStore((s) => s.sessions);

    const visible =
      props.accountIds && props.accountIds.length > 0
        ? accounts.filter((a) => props.accountIds!.includes(a.id))
        : accounts;

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-pulse-strip"
        data-testid="fleet-pulse"
      >
        <div className="fb-panel-header">
          <div className="fb-panel-title-row">
            <span className="fb-dot fb-dot-live" />
            <span className="fb-kicker">FLEET PULSE</span>
            <span className="fb-subtle">
              {visible.length} agents · click to filter
            </span>
          </div>
          {focusedAccountId && (
            <button
              type="button"
              className="fb-btn fb-btn-ghost fb-btn-xs"
              onClick={() => setFocusedAccountId(null)}
            >
              Clear Filter ({focusedAccountId})
            </button>
          )}
        </div>

        <div className="fb-pulse-grid">
          {visible.map((acc) => {
            const primary = acc.quotaBuckets[0];
            const pct =
              primary && primary.limit > 0
                ? Math.round((primary.remaining / primary.limit) * 100)
                : 100;
            const activeLeases = leases.filter(
              (l) => l.accountId === acc.id && l.active,
            ).length;
            const isFocused = focusedAccountId === acc.id;
            const activity = activityForAccount(sessions, acc.id);

            return (
              <button
                key={acc.id}
                type="button"
                className={`fb-pulse-card ${isFocused ? "is-focused" : ""} fb-health-${acc.health}`}
                data-testid={`fleet-pulse-${acc.id}`}
                onClick={() =>
                  setFocusedAccountId(isFocused ? null : acc.id)
                }
              >
                <div className="fb-pulse-card-top">
                  <span className="fb-pulse-name">{acc.name}</span>
                  <span className={`fb-gate-pill fb-gate-${acc.assistantControl}`}>
                    {acc.assistantControl.toUpperCase()}
                  </span>
                </div>

                <div className="fb-pulse-meta">
                  <span className="fb-mono">{acc.defaultModel}</span>
                  {activity.waiting > 0 && (
                    <span className="fb-status-pill fb-status-waiting" data-testid={`badge-waiting-${acc.id}`}>
                      {activity.waiting} WAIT
                    </span>
                  )}
                  {activity.running > 0 && (
                    <span className="fb-status-pill fb-status-running" data-testid={`badge-running-${acc.id}`}>
                      {activity.running} RUN
                    </span>
                  )}
                  {activity.waiting === 0 && activity.running === 0 && (
                    <span className="fb-status-pill fb-status-idle" data-testid={`badge-idle-${acc.id}`}>
                      IDLE
                    </span>
                  )}
                  {acc.paused && <span className="fb-badge-warn">PAUSED</span>}
                  {activeLeases > 0 && (
                    <span className="fb-badge-lease">{activeLeases} LEASE</span>
                  )}
                </div>

                {primary && (
                  <div className="fb-mini-quota">
                    <div className="fb-mini-quota-bar">
                      <div
                        className={`fb-mini-quota-fill ${pct === 0 ? "is-empty" : pct < 25 ? "is-low" : ""}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="fb-mono fb-mini-quota-label">
                      {primary.remaining}/{primary.limit} ({primary.window})
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
        {visible.length === 0 && (
          <div className="fb-empty" data-testid="fleet-pulse-empty">
            <p className="fb-empty-title">No agents match this view.</p>
            <p className="fb-subtle">The fleet has not reported any accounts yet.</p>
          </div>
        )}
      </div>
    );
  },
});
