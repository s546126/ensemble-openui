import { useState } from "react";
import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { ArrowRightLeft, PauseCircle, PlayCircle, Repeat } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const BreakerPanelSchema = z.object({
  accountId: z.string(),
});

export const BreakerPanelComponent = defineComponent({
  name: "BreakerPanel",
  props: BreakerPanelSchema,
  description:
    "Circuit breaker & reroute panel for an account: pause/resume, switch default model, and reroute workload to a healthy backup account via a new handoff session.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const accounts = useFleetStore((s) => s.accounts);
    const account = accounts.find((a) => a.id === props.accountId);
    const busyPause = useFleetStore((s) => Boolean(s.busyKeys[`pause:${props.accountId}`]));
    const busyModel = useFleetStore((s) => Boolean(s.busyKeys[`model:${props.accountId}`]));
    const busyReroute = useFleetStore((s) => Boolean(s.busyKeys[`reroute:${props.accountId}`]));

    const backups = accounts.filter(
      (a) =>
        a.id !== props.accountId &&
        !a.paused &&
        a.assistantControl !== "off" &&
        a.assistantControl !== "read" &&
        a.quotaBuckets.every((b) => b.remaining > 0),
    );

    const [selectedModel, setSelectedModel] = useState(
      account?.availableModels[1] || account?.defaultModel || "",
    );
    const [backupId, setBackupId] = useState(backups[0]?.id || "");
    const [handoffSummary, setHandoffSummary] = useState(
      `Continue regression triage from ${props.accountId} (quota exhausted / breaker active). Preserve test scope and report anomalies.`,
    );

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
        className="fb-panel fb-breaker-panel"
        data-testid={`breaker-panel-${account.id}`}
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">S4 · CIRCUIT BREAKER & REROUTE</span>
            <h3 className="fb-section-title">
              {account.name} ({account.provider})
            </h3>
          </div>
          <span className={`fb-status-pill fb-health-${account.health}`}>
            {account.health.toUpperCase()}
          </span>
        </div>

        <div className="fb-breaker-grid">
          <div className="fb-breaker-box">
            <div className="fb-kicker">1. ISOLATE ACCOUNT</div>
            <p className="fb-subtle">
              Pause immediately stops new dispatches via{" "}
              <code>club.accounts.update&#123;paused&#125;</code>.
            </p>
            <button
              type="button"
              disabled={busyPause}
              className={`fb-btn ${account.paused ? "fb-btn-primary" : "fb-btn-danger"}`}
              data-testid={`btn-pause-${account.id}`}
              onClick={() => {
                void triggerAction(
                  `${account.paused ? "Resume" : "Pause"} ${account.id}`,
                  undefined,
                  buildCustomActionPlan("Pause", {
                    accountId: account.id,
                    paused: !account.paused,
                  }),
                );
              }}
            >
              {account.paused ? (
                <>
                  <PlayCircle size={14} /> Resume {account.name}
                </>
              ) : (
                <>
                  <PauseCircle size={14} /> Pause {account.name}
                </>
              )}
            </button>
          </div>

          <div className="fb-breaker-box">
            <div className="fb-kicker">2. SWITCH DEFAULT MODEL</div>
            <p className="fb-subtle">
              Fetches <code>club.accounts.models</code> then updates{" "}
              <code>default_model</code>.
            </p>
            <div className="fb-inline-form">
              <select
                className="fb-select"
                value={selectedModel || account.defaultModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                data-testid={`select-model-${account.id}`}
              >
                {account.availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busyModel}
                className="fb-btn fb-btn-secondary"
                data-testid={`btn-switch-model-${account.id}`}
                onClick={() => {
                  void triggerAction(
                    `Switch model for ${account.id}`,
                    undefined,
                    buildCustomActionPlan("SwitchModel", {
                      accountId: account.id,
                      model: selectedModel || account.defaultModel,
                    }),
                  );
                }}
              >
                <Repeat size={14} /> Apply
              </button>
            </div>
          </div>

          <div className="fb-breaker-box fb-breaker-reroute">
            <div className="fb-kicker">3. REROUTE TO BACKUP ACCOUNT</div>
            <p className="fb-subtle">
              Opens a fresh session on a healthy backup via{" "}
              <code>club.sessions.start</code> with handoff context (Ensemble
              has no in-place session account swap).
            </p>
            {backups.length === 0 ? (
              <div className="fb-empty" data-testid="reroute-empty">
                <p className="fb-empty-title">No healthy backup is free.</p>
                <p className="fb-subtle">Resume a confirm, follow, or auto account with quota left, then reroute.</p>
              </div>
            ) : (
            <div className="fb-inline-form">
              <select
                className="fb-select"
                value={backupId}
                onChange={(e) => setBackupId(e.target.value)}
                data-testid={`select-backup-${account.id}`}
              >
                {backups.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.assistantControl} · {b.quotaBuckets[0]?.remaining ?? "∞"} left)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busyReroute || !backupId || !handoffSummary.trim()}
                className="fb-btn fb-btn-primary"
                data-testid={`btn-reroute-${account.id}`}
                onClick={() => {
                  void triggerAction(
                    `Reroute ${account.id} to ${backupId}`,
                    undefined,
                    buildCustomActionPlan("Reroute", {
                      fromAccountId: account.id,
                      toAccountId: backupId,
                      handoffSummary,
                    }),
                  );
                }}
              >
                <ArrowRightLeft size={14} /> Reroute & Handoff
              </button>
            </div>
            )}
            <textarea
              className="fb-textarea"
              rows={2}
              value={handoffSummary}
              onChange={(e) => setHandoffSummary(e.target.value)}
              aria-label="Handoff summary"
            />
          </div>
        </div>
      </div>
    );
  },
});
