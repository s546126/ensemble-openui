import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { KeyRound, Trash2 } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const LeaseLedgerSchema = z.object({
  accountId: z.string().optional(),
});

export const LeaseLedgerComponent = defineComponent({
  name: "LeaseLedger",
  props: LeaseLedgerSchema,
  description:
    "Live ledger of active FollowLeases (session continuation leases) synced with club.leases.list and revocable via club.leases.revoke.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const leases = useFleetStore((s) =>
      s.leases.filter(
        (l) => l.active && (!props.accountId || l.accountId === props.accountId),
      ),
    );
    const busyKeys = useFleetStore((s) => s.busyKeys);

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-lease-ledger"
        data-testid="lease-ledger"
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">FOLLOW LEASE LEDGER</span>
            <h4 className="fb-card-title">
              {leases.length} Active Session Continuation Lease(s)
            </h4>
          </div>
          {leases.length > 0 && props.accountId && (
            <button
              type="button"
              className="fb-btn fb-btn-danger fb-btn-xs"
              data-testid={`btn-revoke-all-${props.accountId}`}
              onClick={() => {
                void triggerAction(
                  `Revoke all leases for ${props.accountId}`,
                  undefined,
                  buildCustomActionPlan("RevokeLease", {
                    accountId: props.accountId,
                  }),
                );
              }}
            >
              <Trash2 size={12} /> Revoke All
            </button>
          )}
        </div>

        {leases.length === 0 ? (
          <div className="fb-empty" data-testid="lease-ledger-empty">
            No active FollowLeases{props.accountId ? ` for ${props.accountId}` : ""}.
          </div>
        ) : (
          <div className="fb-lease-rows">
            {leases.map((lease) => (
              <div
                key={lease.id}
                className="fb-lease-row"
                data-testid={`lease-row-${lease.id}`}
              >
                <div className="fb-lease-info">
                  <div className="fb-lease-title">
                    <KeyRound size={13} />
                    <span className="fb-mono">{lease.sessionKey}</span>
                    <span className="fb-tag">{lease.accountId}</span>
                  </div>
                  <div className="fb-subtle">
                    Turns: <strong>{lease.turnsUsed}/{lease.maxTurns}</strong> · TTL:{" "}
                    {Math.round(lease.ttlMinutes / 60)}h · Background:{" "}
                    {lease.allowBackground ? "allowed" : "foreground only"}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busyKeys[`revoke:${lease.id}`])}
                  className="fb-btn fb-btn-secondary fb-btn-xs"
                  data-testid={`btn-revoke-${lease.id}`}
                  onClick={() => {
                    void triggerAction(
                      `Revoke lease ${lease.id}`,
                      undefined,
                      buildCustomActionPlan("RevokeLease", { leaseId: lease.id }),
                    );
                  }}
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  },
});
