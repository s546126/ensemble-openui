import { useMemo, useState } from "react";
import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { Ban, Check, Send } from "lucide-react";
import { z } from "zod/v4";
import { CONTROL_RANK, type AccountStatus } from "../../protocol/types";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const DispatchPlannerSchema = z.object({
  text: z.string(),
  candidateIds: z.array(z.string()).optional(),
  model: z.string().optional(),
});

export function evaluateDispatchEligibility(acc: AccountStatus): {
  eligible: boolean;
  reason: string;
  score: number;
} {
  if (acc.paused) {
    return { eligible: false, reason: "Account paused by circuit breaker", score: -30 };
  }
  if (acc.assistantControl === "off") {
    const exhaustedBucket = acc.quotaBuckets.find((b) => b.remaining <= 0);
    if (exhaustedBucket) {
      return {
        eligible: false,
        reason: `Gate OFF · Quota exhausted (${exhaustedBucket.remaining}/${exhaustedBucket.limit}, resets in ${exhaustedBucket.resetsInMinutes}m)`,
        score: -50,
      };
    }
    return { eligible: false, reason: "Gate OFF — dispatch disabled", score: -40 };
  }
  if (acc.assistantControl === "read") {
    return { eligible: false, reason: "Gate READ — observe-only, cannot execute tasks", score: -20 };
  }
  const exhausted = acc.quotaBuckets.find((b) => b.remaining <= 0);
  if (exhausted) {
    return {
      eligible: false,
      reason: `Quota exhausted (${exhausted.remaining}/${exhausted.limit} ${exhausted.window}, resets in ${exhausted.resetsInMinutes}m)`,
      score: -10,
    };
  }

  const primary = acc.quotaBuckets[0];
  const quotaRatio = primary && primary.limit > 0 ? primary.remaining / primary.limit : 1;
  const score = CONTROL_RANK[acc.assistantControl] * 25 + Math.round(quotaRatio * 100);
  return {
    eligible: true,
    reason:
      quotaRatio < 0.25
        ? `Eligible (low quota: ${primary.remaining}/${primary.limit})`
        : `Ready (${Math.round(quotaRatio * 100)}% quota)`,
    score,
  };
}

export const DispatchPlannerComponent = defineComponent({
  name: "DispatchPlanner",
  props: DispatchPlannerSchema,
  description:
    "Quota & control-gate preflight planner ranking candidate accounts for safe task dispatch via club.sessions.start. Greys out off/read and exhausted accounts with explicit reasons.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const accounts = useFleetStore((s) => s.accounts);
    const busy = useFleetStore((s) => Boolean(s.busyKeys.dispatch));

    const ranked = useMemo(() => {
      const pool =
        props.candidateIds && props.candidateIds.length > 0
          ? accounts.filter((a) => props.candidateIds!.includes(a.id))
          : accounts;
      return pool
        .map((acc) => ({ acc, eval: evaluateDispatchEligibility(acc) }))
        .sort((a, b) => b.eval.score - a.eval.score);
    }, [accounts, props.candidateIds]);

    const defaultSelected = useMemo(() => {
      const firstEligible = ranked.find((r) => r.eval.eligible);
      return firstEligible ? [firstEligible.acc.id] : [];
    }, [ranked]);

    const [selectedIds, setSelectedIds] = useState<string[]>(defaultSelected);
    const [taskText, setTaskText] = useState<string>(props.text);
    const [modelByAccount, setModelByAccount] = useState<Record<string, string>>({});

    const toggleId = (id: string) => {
      setSelectedIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    };

    const effectiveSelected = selectedIds.filter((id) =>
      ranked.some((r) => r.acc.id === id && r.eval.eligible),
    );

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-dispatch-planner"
        data-testid="dispatch-planner"
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">S3 · QUOTA PREFLIGHT & DISPATCH PLANNER</span>
            <h3 className="fb-section-title">Select Eligible Agent(s) to Dispatch</h3>
          </div>
          <span className="fb-tag">
            Ranked by 5-level gate + multi-window quota
          </span>
        </div>

        <div className="fb-dispatch-prompt">
          <label className="fb-label" htmlFor="fb-dispatch-input">
            Task Instruction
          </label>
          <textarea
            id="fb-dispatch-input"
            className="fb-textarea"
            rows={2}
            value={taskText}
            onChange={(e) => setTaskText(e.target.value)}
          />
        </div>

        {ranked.length === 0 ? (
          <div className="fb-empty" data-testid="dispatch-empty">
            <p className="fb-empty-title">No candidate accounts are loaded.</p>
            <p className="fb-subtle">Replay the dispatch scenario once the fleet is online.</p>
          </div>
        ) : (
        <div className="fb-dispatch-list">
          {ranked.map(({ acc, eval: ev }) => {
            const checked = effectiveSelected.includes(acc.id);
            const primary = acc.quotaBuckets[0];
            const selectedModel =
              modelByAccount[acc.id] || props.model || acc.defaultModel;

            return (
              <div
                key={acc.id}
                className={`fb-dispatch-row ${ev.eligible ? "is-eligible" : "is-disabled"} ${checked ? "is-selected" : ""}`}
                data-testid={`dispatch-row-${acc.id}`}
                data-eligible={String(ev.eligible)}
              >
                <button
                  type="button"
                  disabled={!ev.eligible}
                  className="fb-dispatch-check"
                  aria-label={`Select ${acc.name}`}
                  onClick={() => toggleId(acc.id)}
                >
                  {ev.eligible ? (
                    checked ? <Check size={14} /> : null
                  ) : (
                    <Ban size={14} />
                  )}
                </button>

                <div className="fb-dispatch-info">
                  <div className="fb-dispatch-top">
                    <span className="fb-pulse-name">{acc.name}</span>
                    <span className={`fb-gate-pill fb-gate-${acc.assistantControl}`}>
                      {acc.assistantControl.toUpperCase()}
                    </span>
                    {primary && (
                      <span className="fb-mono fb-subtle">
                        {primary.remaining}/{primary.limit} ({primary.window})
                      </span>
                    )}
                  </div>
                  <div className={`fb-dispatch-reason ${!ev.eligible ? "is-blocked" : ""}`}>
                    {ev.reason}
                  </div>
                </div>

                <div className="fb-dispatch-model">
                  <select
                    disabled={!ev.eligible}
                    className="fb-select"
                    value={selectedModel}
                    onChange={(e) =>
                      setModelByAccount((prev) => ({
                        ...prev,
                        [acc.id]: e.target.value,
                      }))
                    }
                  >
                    {acc.availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
        )}

        {ranked.length > 0 && (
        <div className="fb-dispatch-footer">
          <span className="fb-subtle">
            {effectiveSelected.length} target(s) selected · triggers{" "}
            <code>club.sessions.start</code>
          </span>
          <button
            type="button"
            disabled={busy || effectiveSelected.length === 0 || !taskText.trim()}
            className="fb-btn fb-btn-primary"
            data-testid="btn-dispatch-confirm"
            onClick={() => {
              const targets = effectiveSelected.map((id) => {
                const acc = accounts.find((a) => a.id === id);
                return {
                  accountId: id,
                  model: modelByAccount[id] || props.model || acc?.defaultModel,
                };
              });
              void triggerAction(
                `Dispatch task to ${effectiveSelected.join(", ")}`,
                undefined,
                buildCustomActionPlan("Dispatch", {
                  targets,
                  text: taskText.trim(),
                }),
              );
            }}
          >
            <Send size={14} />
            Confirm Dispatch ({effectiveSelected.length})
          </button>
        </div>
        )}
      </div>
    );
  },
});
