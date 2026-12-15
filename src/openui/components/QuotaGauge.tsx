import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { RefreshCw } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const QuotaGaugeSchema = z.object({
  accountId: z.string(),
  bucketId: z.string().optional(),
});

export const QuotaGaugeComponent = defineComponent({
  name: "QuotaGauge",
  props: QuotaGaugeSchema,
  description:
    "Multi-window quota gauge (5h / day / week / month × requests / credits) with reset countdown and club.accounts.sync refresh.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const account = useFleetStore((s) =>
      s.accounts.find((a) => a.id === props.accountId),
    );
    const busy = useFleetStore((s) => Boolean(s.busyKeys[`sync:${props.accountId}`]));

    if (!account) {
      return (
        <div className="fb-panel fb-empty">
          Account <code>{props.accountId}</code> not found.
        </div>
      );
    }

    const buckets = props.bucketId
      ? account.quotaBuckets.filter((b) => b.id === props.bucketId)
      : account.quotaBuckets;

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-quota-gauge"
        data-testid={`quota-gauge-${account.id}`}
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">QUOTA BUCKETS</span>
            <h4 className="fb-card-title">{account.name}</h4>
          </div>
          <button
            type="button"
            className="fb-btn fb-btn-ghost fb-btn-xs"
            disabled={busy}
            data-testid={`quota-sync-${account.id}`}
            onClick={() => {
              void triggerAction(
                `Sync quota for ${account.id}`,
                undefined,
                buildCustomActionPlan("RefreshQuota", { accountId: account.id }),
              );
            }}
          >
            <RefreshCw size={12} className={busy ? "fb-spin" : ""} />
            Sync
          </button>
        </div>

        {buckets.length === 0 ? (
          <div className="fb-empty" data-testid="quota-empty">
            <p className="fb-empty-title">No quota buckets reported.</p>
            <p className="fb-subtle">Sync the account once the hub publishes a window.</p>
          </div>
        ) : (
        <div className="fb-quota-list">
          {buckets.map((b) => {
            const ratio = b.limit > 0 ? Math.max(0, Math.min(1, b.remaining / b.limit)) : 0;
            const pct = Math.round(ratio * 100);
            const circumference = 2 * Math.PI * 22;
            const dashOffset = circumference * (1 - ratio);
            const tone = pct === 0 ? "danger" : pct < 25 ? "warn" : "ok";

            return (
              <div key={b.id} className={`fb-quota-item fb-tone-${tone}`}>
                <svg className="fb-ring" width="54" height="54" viewBox="0 0 54 54">
                  <circle className="fb-ring-bg" cx="27" cy="27" r="22" />
                  <circle
                    className={`fb-ring-fg fb-ring-${tone}`}
                    cx="27"
                    cy="27"
                    r="22"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                  />
                  <text x="27" y="31" textAnchor="middle" className="fb-ring-text">
                    {pct}%
                  </text>
                </svg>

                <div className="fb-quota-details">
                  <div className="fb-quota-label-row">
                    <span className="fb-quota-label">{b.label}</span>
                    <span className="fb-tag">{b.window} · {b.unit}</span>
                  </div>
                  <div className="fb-mono fb-quota-numbers">
                    {b.remaining.toLocaleString()} / {b.limit.toLocaleString()} remaining
                  </div>
                  <div className="fb-subtle">
                    Resets in {b.resetsInMinutes}m
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>
    );
  },
});
