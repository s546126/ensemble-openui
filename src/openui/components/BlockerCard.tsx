import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { AlertTriangle, CheckCircle2, Eye, KeyRound, RotateCcw, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";
import { canUndoEntry, cardVisualPhase, decisionHeadline, latestAuditForSession } from "../approvalPhase";

const BlockerCardSchema = z.object({
  sessionKey: z.string(),
});

export const BlockerCardComponent = defineComponent({
  name: "BlockerCard",
  props: BlockerCardSchema,
  description:
    "Interactive approval card for a blocked agent session: supports PendingAction safe/redline cards with TOCTOU fingerprint validation, A/B/C text option fallback, and FollowLease session continuation grant.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const session = useFleetStore((s) =>
      s.sessions.find((x) => x.sessionKey === props.sessionKey),
    );
    const account = useFleetStore((s) =>
      session ? s.accounts.find((a) => a.id === session.accountId) : undefined,
    );
    const pendingAction = useFleetStore(
      (s) => s.pendingActionsBySession[props.sessionKey],
    );
    const messages = useFleetStore(
      (s) => s.messagesBySession[props.sessionKey] ?? [],
    );
    const leases = useFleetStore((s) =>
      s.leases.filter((l) => l.sessionKey === props.sessionKey && l.active),
    );
    const shaking = useFleetStore(
      (s) => s.toctouShakeSessionKey === props.sessionKey,
    );
    const mode = useFleetStore((s) => s.mode);
    const setPeekSessionKey = useFleetStore((s) => s.setPeekSessionKey);
    const simulateToctouDrift = useFleetStore((s) => s.simulateToctouDrift);
    const probeLiveToctou = useFleetStore((s) => s.probeLiveToctou);
    const busy = useFleetStore(
      (s) =>
        Boolean(s.busyKeys[`resolve:${props.sessionKey}`]) ||
        Boolean(s.busyKeys[`reply:${props.sessionKey}`]) ||
        Boolean(s.busyKeys[`lease:${props.sessionKey}`]),
    );
    const auditTrail = useFleetStore((s) => s.approvalAudit);
    const undoApproval = useFleetStore((s) => s.undoApproval);

    if (!session) {
      return (
        <div className="fb-empty fb-empty-error" data-testid={`blocker-missing-${props.sessionKey}`}>
          Session <code>{props.sessionKey}</code> is not in the fleet.
        </div>
      );
    }

    const latestMsg = messages[messages.length - 1];
    const textOptions = latestMsg?.options ?? [];
    const isChoice = pendingAction?.kind === "choice";
    // A choice card has no command: it is never "safe", and its red-line note is just "needs the owner".
    const isRedline = Boolean(pendingAction?.autoConfirmRedline) && !isChoice;
    const isSafe = Boolean(pendingAction?.safeEligible && !isRedline && !isChoice);
    const latestAudit = latestAuditForSession(auditTrail, props.sessionKey);
    const phase = cardVisualPhase({
      hasPending: Boolean(pendingAction),
      latest: latestAudit,
    });
    const showUndo = Boolean(
      latestAudit && mode === "offline" && canUndoEntry(auditTrail, latestAudit.id) && phase !== "pending",
    );
    const railDecision =
      phase === "denied" ? "Denied" : phase === "approved" ? "Approved" : phase === "chosen" ? "Chosen" : "Decision";

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className={`fb-blocker-card is-${phase} ${isRedline && phase === "pending" ? "is-redline" : ""} ${isSafe && phase === "pending" ? "is-safe" : ""} ${shaking ? "fb-shake" : ""} ${busy && phase === "pending" ? "is-resolving" : ""}`}
        data-testid={`blocker-card-${props.sessionKey}`}
        data-phase={phase}
      >
        <div className="fb-blocker-top">
          <div className="fb-blocker-title-wrap">
            <span className="fb-agent-chip">
              {account?.name || session.accountId}
            </span>
            <span className={`fb-status-pill fb-status-${session.status || "idle"}`}>
              {(session.status || "idle").toUpperCase()}
            </span>
            {isRedline && (
              <span className="fb-badge-unsafe" data-testid="badge-unsafe">
                <ShieldAlert size={12} /> UNSAFE REDLINE
              </span>
            )}
            {isSafe && (
              <span className="fb-badge-safe" data-testid="badge-safe">
                <ShieldCheck size={12} /> SAFE ELIGIBLE
              </span>
            )}
            {leases.length > 0 && (
              <span className="fb-badge-lease">
                <KeyRound size={11} /> FollowLease {leases[0].turnsUsed}/{leases[0].maxTurns}
              </span>
            )}
          </div>

          <button
            type="button"
            className="fb-btn fb-btn-ghost fb-btn-xs"
            onClick={() => void setPeekSessionKey(session.sessionKey)}
          >
            <Eye size={12} /> Peek
          </button>
        </div>

        <h4 className="fb-blocker-heading">{session.title}</h4>
        <ol className="fb-card-rail" data-testid={`card-rail-${session.sessionKey}`}>
          <li className={phase === "pending" ? "is-current" : "is-done"}>Pending</li>
          <li className={phase === "pending" ? "" : phase === "settled" ? "is-done" : "is-current"}>{railDecision}</li>
          <li className={phase === "pending" ? "" : "is-done"}>Synced</li>
        </ol>
        <p className="fb-blocker-preview">{session.preview || latestMsg?.text}</p>
        {busy && phase === "pending" && (
          <div className="fb-resolving-note" data-testid={`resolving-${session.sessionKey}`}>
            Writing decision to the fleet…
          </div>
        )}

        {pendingAction ? (
          <div className="fb-pending-box">
            <div className="fb-command-line" data-testid={`card-kind-${pendingAction.kind}`}>
              <code>
                {isChoice
                  ? `? ${pendingAction.prompt || pendingAction.title}`
                  : `$ ${pendingAction.command}`}
              </code>
              <span className="fb-fp-tag" title="TOCTOU card_fingerprint">
                fp:{pendingAction.cardFingerprint}
              </span>
            </div>
            <div className={`fb-policy-note ${isRedline ? "is-redline" : ""}`}>
              {isChoice ? (
                <>
                  <AlertTriangle size={13} /> Owner decision required · {pendingAction.summary || pendingAction.title}
                </>
              ) : isRedline ? (
                <>
                  <AlertTriangle size={13} />{" "}
                  {pendingAction.redlineReason || pendingAction.safeReason}
                </>
              ) : (
                <>
                  <CheckCircle2 size={13} /> {pendingAction.safeReason}
                </>
              )}
            </div>

            <div className="fb-action-row">
              {!isChoice && (
              <button
                type="button"
                disabled={busy}
                className={`fb-btn ${isRedline ? "fb-btn-danger" : "fb-btn-primary"}`}
                data-testid={`btn-allow-${session.sessionKey}`}
                onClick={() => {
                  void triggerAction(
                    `Allow ${pendingAction.command}`,
                    undefined,
                    buildCustomActionPlan("ResolveCard", {
                      sessionKey: session.sessionKey,
                      decision: "allow",
                      cardFingerprint: pendingAction.cardFingerprint,
                    }),
                  );
                }}
              >
                <CheckCircle2 size={14} />
                {isRedline ? "Allow Anyway (Explicit)" : "Allow"}
              </button>
              )}

              <button
                type="button"
                disabled={busy}
                className="fb-btn fb-btn-secondary"
                data-testid={`btn-deny-${session.sessionKey}`}
                onClick={() => {
                  void triggerAction(
                    `Deny ${pendingAction.command}`,
                    undefined,
                    buildCustomActionPlan("ResolveCard", {
                      sessionKey: session.sessionKey,
                      decision: "deny",
                      cardFingerprint: pendingAction.cardFingerprint,
                    }),
                  );
                }}
              >
                <XCircle size={14} /> Deny
              </button>

              {pendingAction.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  className={`fb-btn ${isChoice ? "fb-btn-primary" : "fb-btn-ghost"}`}
                  data-testid={`btn-choice-${session.sessionKey}-${opt.id}`}
                  onClick={() => {
                    void triggerAction(
                      `Choose ${opt.label}`,
                      undefined,
                      buildCustomActionPlan("ResolveCard", {
                        sessionKey: session.sessionKey,
                        decision: opt.id,
                        cardFingerprint: pendingAction.cardFingerprint,
                      }),
                    );
                  }}
                >
                  {opt.label}
                </button>
              ))}

              {mode === "offline" ? (
                <button
                  type="button"
                  className="fb-btn fb-btn-ghost fb-btn-xs"
                  title="Simulate external fingerprint change to test TOCTOU protection"
                  onClick={() => simulateToctouDrift(session.sessionKey)}
                >
                  Test TOCTOU Drift
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className="fb-btn fb-btn-ghost fb-btn-xs"
                  data-testid={`btn-toctou-probe-${session.sessionKey}`}
                  title="Send deny with a stale card_fingerprint: the live hub must refuse with 409 FINGERPRINT_MISMATCH"
                  onClick={() => void probeLiveToctou(session.sessionKey)}
                >
                  Probe TOCTOU (stale fp)
                </button>
              )}
            </div>
          </div>
        ) : textOptions.length > 0 && session.status === "waiting" ? (
          <div className="fb-options-box">
            <div className="fb-subtle">
              A/B/C Option Reply (via <code>agentsrc.send</code>)
            </div>
            <div className="fb-action-row">
              {textOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={busy}
                  className="fb-btn fb-btn-primary"
                  data-testid={`btn-option-${session.sessionKey}-${opt.key}`}
                  onClick={() => {
                    void triggerAction(
                      `Reply ${opt.key} to ${session.sessionKey}`,
                      undefined,
                      buildCustomActionPlan("ReplyOption", {
                        sessionKey: session.sessionKey,
                        text: `${opt.key}：${opt.label}`,
                      }),
                    );
                  }}
                >
                  {opt.label.trim().toUpperCase().startsWith(`${opt.key.toUpperCase()}:`) ||
                  opt.label.trim().toUpperCase().startsWith(`${opt.key.toUpperCase()}：`)
                    ? opt.label
                    : `${opt.key}: ${opt.label}`}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div
            className={`fb-decision-banner is-${phase}`}
            data-testid={`decision-banner-${session.sessionKey}`}
          >
            {phase === "denied" ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
            <div className="fb-decision-copy">
              <strong>{latestAudit ? decisionHeadline(latestAudit.decision) : "Synced in-place"}</strong>
              <span>
                {latestAudit
                  ? latestAudit.summary
                  : <>via <code>agentsrc.updated</code> · {session.status}</>}
              </span>
            </div>
            {phase === "approved" && (
              <span className="fb-stamp is-approved" data-testid="stamp-approved">APPROVED</span>
            )}
            {phase === "denied" && (
              <span className="fb-stamp is-denied" data-testid="stamp-denied">DENIED</span>
            )}
            {phase === "chosen" && (
              <span className="fb-stamp is-chosen" data-testid="stamp-chosen">CHOICE</span>
            )}
            {showUndo && latestAudit && (
              <button
                type="button"
                className="fb-btn fb-btn-secondary fb-btn-xs"
                data-testid={`btn-undo-${session.sessionKey}`}
                onClick={() => void undoApproval(latestAudit.id)}
              >
                <RotateCcw size={12} /> Undo
              </button>
            )}
          </div>
        )}

        <div className="fb-blocker-footer">
          <button
            type="button"
            disabled={busy}
            className="fb-btn fb-btn-ghost fb-btn-xs"
            data-testid={`btn-grant-lease-${session.sessionKey}`}
            onClick={() => {
              void triggerAction(
                `Grant FollowLease for ${session.sessionKey}`,
                undefined,
                buildCustomActionPlan("GrantFollow", {
                  sessionKey: session.sessionKey,
                  ttl: 360,
                  maxTurns: 10,
                  allowBackground: true,
                }),
              );
            }}
          >
            <KeyRound size={12} />
            Grant FollowLease (Session Continuation · 10 turns / 6h)
          </button>
          <span className="fb-mono fb-subtle">{session.sessionKey}</span>
        </div>
      </div>
    );
  },
});
