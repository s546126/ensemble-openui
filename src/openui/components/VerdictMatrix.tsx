import { useState } from "react";
import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { Award, Eye, MessageSquarePlus } from "lucide-react";
import { z } from "zod/v4";
import { useFleetStore } from "../../store/fleetStore";
import { buildCustomActionPlan } from "../actions";

const VerdictMatrixSchema = z.object({
  sessionKeys: z.array(z.string()),
  criteria: z.array(z.string()).optional(),
});

function parseSection(text: string, prefix: string, fallback: string): string {
  const regex = new RegExp(`${prefix}:\\s*([^\\n]+)`, "i");
  const match = text.match(regex);
  return match?.[1]?.trim() || fallback;
}

export const VerdictMatrixComponent = defineComponent({
  name: "VerdictMatrix",
  props: VerdictMatrixSchema,
  description:
    "Side-by-side multi-agent comparison matrix (Verdict, Evidence, Risk, Latency, Quota Cost, Tool Calls) with one-click Adopt Winner and Ask All follow-up.",
  component: ({ props, bindSource }) => {
    const triggerAction = useTriggerAction();
    const sessions = useFleetStore((s) => s.sessions);
    const accounts = useFleetStore((s) => s.accounts);
    const messagesBySession = useFleetStore((s) => s.messagesBySession);
    const setPeekSessionKey = useFleetStore((s) => s.setPeekSessionKey);
    const busyAdopt = useFleetStore((s) => Boolean(s.busyKeys.adopt));
    const busyAskAll = useFleetStore((s) => Boolean(s.busyKeys.askAll));

    const [followUp, setFollowUp] = useState(
      "Verify edge case when two SSE agentsrc.updated bursts arrive within 50ms.",
    );
    const [adoptedKey, setAdoptedKey] = useState<string | null>(null);

    const columns = props.sessionKeys
      .map((sk) => {
        const session = sessions.find((s) => s.sessionKey === sk);
        if (!session) return null;
        const account = accounts.find((a) => a.id === session.accountId);
        const msgs = messagesBySession[sk] ?? [];
        const assistantMsgs = msgs.filter((m) => m.role === "assistant");
        const latest = assistantMsgs[assistantMsgs.length - 1] ?? msgs[msgs.length - 1];
        const rawText = latest?.text || session.preview || "";

        return {
          sessionKey: sk,
          session,
          account,
          verdict: parseSection(rawText, "Verdict", rawText.slice(0, 96)),
          evidence: parseSection(rawText, "Evidence", "See session transcript for full trace"),
          risk: parseSection(rawText, "Risk", "Standard review recommended"),
          latency: latest?.latencyMs ? `${latest.latencyMs}ms` : "—",
          quotaCost: latest?.quotaCost || "1 req",
          toolCalls: latest?.toolCalls?.join(", ") || "none",
        };
      })
      .filter((c): c is NonNullable<typeof c> => Boolean(c));

    const rows: Array<{ key: string; label: string; getValue: (c: (typeof columns)[number]) => string }> = [
      { key: "verdict", label: "Verdict", getValue: (c) => c.verdict },
      { key: "evidence", label: "Evidence", getValue: (c) => c.evidence },
      { key: "risk", label: "Risk", getValue: (c) => c.risk },
      { key: "latency", label: "Latency", getValue: (c) => c.latency },
      { key: "quota", label: "Quota Cost", getValue: (c) => c.quotaCost },
      { key: "tools", label: "Tool Calls", getValue: (c) => c.toolCalls },
    ];

    return (
      <div
        {...(bindSource ? bindSource() : {})}
        className="fb-panel fb-verdict-matrix"
        data-testid="verdict-matrix"
      >
        <div className="fb-panel-header">
          <div>
            <span className="fb-kicker">S2 · MULTI-AGENT VERDICT MATRIX</span>
            <h3 className="fb-section-title">
              Side-by-Side Comparison ({columns.length} Agents)
            </h3>
          </div>
          <span className="fb-tag">
            Adopt sends next step + marks others read
          </span>
        </div>

        {columns.length === 0 ? (
          <div className="fb-empty" data-testid="verdict-empty">
            <p className="fb-empty-title">No agents to compare yet.</p>
            <p className="fb-subtle">
              Replay the verdict scenario once those sessions are in the fleet.
            </p>
          </div>
        ) : (
        <div className="fb-matrix-scroll">
          <table className="fb-matrix-table">
            <thead>
              <tr>
                <th className="fb-matrix-axis">Dimension</th>
                {columns.map((col) => (
                  <th
                    key={col.sessionKey}
                    className={adoptedKey === col.sessionKey ? "is-winner" : ""}
                  >
                    <div className="fb-matrix-col-head">
                      <div>
                        <div className="fb-pulse-name">
                          {col.account?.name || col.session.accountId}
                        </div>
                        <div className="fb-mono fb-subtle">
                          {col.session.model}
                        </div>
                      </div>
                      <div className="fb-matrix-col-badges">
                        <span className={`fb-status-pill fb-status-${col.session.status || "idle"}`}>
                          {(col.session.status || "idle").toUpperCase()}
                        </span>
                        {col.session.unreadCount > 0 && (
                          <span className="fb-unread-dot">
                            {col.session.unreadCount} unread
                          </span>
                        )}
                      </div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td className="fb-matrix-row-label">{row.label}</td>
                  {columns.map((col) => (
                    <td
                      key={`${row.key}-${col.sessionKey}`}
                      className={adoptedKey === col.sessionKey ? "is-winner" : ""}
                    >
                      {row.getValue(col)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="fb-matrix-row-label">Action</td>
                {columns.map((col) => {
                  const others = columns
                    .filter((o) => o.sessionKey !== col.sessionKey)
                    .map((o) => o.sessionKey);
                  const isAdopted = adoptedKey === col.sessionKey;
                  return (
                    <td key={`act-${col.sessionKey}`}>
                      <div className="fb-action-row">
                        <button
                          type="button"
                          disabled={busyAdopt}
                          className={`fb-btn ${isAdopted ? "fb-btn-success" : "fb-btn-primary"} fb-btn-xs`}
                          data-testid={`btn-adopt-${col.sessionKey}`}
                          onClick={() => {
                            setAdoptedKey(col.sessionKey);
                            void triggerAction(
                              `Adopt ${col.account?.name || col.sessionKey}`,
                              undefined,
                              buildCustomActionPlan("Adopt", {
                                winnerSessionKey: col.sessionKey,
                                otherSessionKeys: others,
                                nextInstruction:
                                  "Adopted your architecture proposal. Implement the normalized store patch and run unit tests.",
                              }),
                            );
                          }}
                        >
                          <Award size={13} />
                          {isAdopted ? "Adopted" : "Adopt Winner"}
                        </button>
                        <button
                          type="button"
                          className="fb-btn fb-btn-ghost fb-btn-xs"
                          onClick={() => void setPeekSessionKey(col.sessionKey)}
                        >
                          <Eye size={12} /> Peek
                        </button>
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
        )}

        {columns.length > 0 && (
        <div className="fb-askall-bar">
          <input
            type="text"
            className="fb-input"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            placeholder="Ask all compared agents a follow-up question..."
          />
          <button
            type="button"
            disabled={busyAskAll || !followUp.trim()}
            className="fb-btn fb-btn-secondary"
            data-testid="btn-ask-all"
            onClick={() => {
              void triggerAction(
                "Ask all agents follow-up",
                undefined,
                buildCustomActionPlan("AskAll", {
                  sessionKeys: columns.map((c) => c.sessionKey),
                  question: followUp.trim(),
                }),
              );
            }}
          >
            <MessageSquarePlus size={14} /> Ask All ({columns.length})
          </button>
        </div>
        )}
      </div>
    );
  },
});
