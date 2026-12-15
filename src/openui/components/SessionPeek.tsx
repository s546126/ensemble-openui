import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { CheckCheck, Terminal } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const SessionPeekSchema = z.object({
  sessionKey: z.string(),
});

export const SessionPeekComponent = defineComponent({
  name: "SessionPeek",
  props: SessionPeekSchema,
  description:
    "Session transcript preview fetched with X-Ensemble-View: open and mark-read action via agentsrc.mark_read.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const session = useFleetStore((s) =>
      s.sessions.find((x) => x.sessionKey === props.sessionKey),
    );
    const messages = useFleetStore(
      (s) => s.messagesBySession[props.sessionKey] ?? [],
    );

    if (!session) {
      return (
        <div className="fb-panel fb-empty">
          Session <code>{props.sessionKey}</code> not found.
        </div>
      );
    }

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-session-peek"
        data-testid={`session-peek-${session.sessionKey}`}
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">SESSION PEEK · X-Ensemble-View: open</span>
            <h4 className="fb-card-title">{session.title}</h4>
          </div>
          <button
            type="button"
            className="fb-btn fb-btn-ghost fb-btn-xs"
            data-testid={`btn-mark-read-${session.sessionKey}`}
            onClick={() => {
              void triggerAction(
                `Mark ${session.sessionKey} read`,
                undefined,
                buildCustomActionPlan("MarkRead", {
                  sessionKey: session.sessionKey,
                }),
              );
            }}
          >
            <CheckCheck size={13} />
            {session.unreadCount > 0
              ? `Mark Read (${session.unreadCount})`
              : "Read"}
          </button>
        </div>

        <div className="fb-msg-list">
          {messages.length === 0 && (
            <div className="fb-empty" data-testid="session-peek-empty">
              <p className="fb-empty-title">No transcript yet.</p>
              <p className="fb-subtle">Messages show up here after the agent replies.</p>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`fb-msg fb-msg-${m.role}`}>
              <div className="fb-msg-meta">
                <span className="fb-msg-role">{m.role.toUpperCase()}</span>
                {m.latencyMs && <span className="fb-mono">{m.latencyMs}ms</span>}
                {m.quotaCost && <span className="fb-mono">{m.quotaCost}</span>}
              </div>
              <div className="fb-msg-text">{m.text}</div>
              {m.toolCalls && m.toolCalls.length > 0 && (
                <div className="fb-tool-pills">
                  {m.toolCalls.map((tc, i) => (
                    <span key={i} className="fb-tool-pill">
                      <Terminal size={11} /> {tc}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  },
});
