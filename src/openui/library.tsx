import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { FLEET_ACTIONS } from "./actions";
import { BlockerCardComponent } from "./components/BlockerCard";
import { BreakerPanelComponent } from "./components/BreakerPanel";
import { DispatchPlannerComponent } from "./components/DispatchPlanner";
import { FleetPulseComponent } from "./components/FleetPulse";
import { GateDialComponent } from "./components/GateDial";
import { LeaseLedgerComponent } from "./components/LeaseLedger";
import { QuotaGaugeComponent } from "./components/QuotaGauge";
import { SessionPeekComponent } from "./components/SessionPeek";
import { TriageQueueComponent } from "./components/TriageQueue";
import { VerdictMatrixComponent } from "./components/VerdictMatrix";

const SectionUnion = z.union([
  FleetPulseComponent.ref,
  GateDialComponent.ref,
  QuotaGaugeComponent.ref,
  TriageQueueComponent.ref,
  BlockerCardComponent.ref,
  LeaseLedgerComponent.ref,
  DispatchPlannerComponent.ref,
  VerdictMatrixComponent.ref,
  BreakerPanelComponent.ref,
  SessionPeekComponent.ref,
]);

const FleetScreenSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  sections: z.array(SectionUnion),
});

export const FleetScreenComponent = defineComponent({
  name: "FleetScreen",
  props: FleetScreenSchema,
  description:
    "Root cockpit screen layout emitted by OpenUI Lang. Holds only screen title/subtitle and ID-bound child components so SSE updates refresh data in-place without re-parsing.",
  component: ({ props, renderNode, bindSource }) => {
    return (
      <section
        {...(bindSource ? bindSource() : {})}
        className="fb-screen"
        data-testid="fleet-screen"
      >
        <header className="fb-screen-header">
          <h2 className="fb-screen-title">{props.title}</h2>
          {props.subtitle && (
            <p className="fb-screen-subtitle">{props.subtitle}</p>
          )}
        </header>
        <div className="fb-screen-sections">{renderNode(props.sections)}</div>
      </section>
    );
  },
});

export const CUSTOM_FLEET_COMPONENT_NAMES = [
  "FleetPulse",
  "GateDial",
  "QuotaGauge",
  "TriageQueue",
  "BlockerCard",
  "LeaseLedger",
  "DispatchPlanner",
  "VerdictMatrix",
  "BreakerPanel",
  "SessionPeek",
] as const;

export const fleetLibrary = createLibrary({
  id: "ensemble-fleet-bridge",
  root: "FleetScreen",
  components: [
    FleetScreenComponent,
    FleetPulseComponent,
    GateDialComponent,
    QuotaGaugeComponent,
    TriageQueueComponent,
    BlockerCardComponent,
    LeaseLedgerComponent,
    DispatchPlannerComponent,
    VerdictMatrixComponent,
    BreakerPanelComponent,
    SessionPeekComponent,
  ],
  componentGroups: [
    {
      name: "Fleet Telemetry",
      components: ["FleetPulse", "QuotaGauge", "LeaseLedger", "SessionPeek"],
    },
    {
      name: "Command & Control",
      components: ["TriageQueue", "BlockerCard", "GateDial", "DispatchPlanner", "VerdictMatrix", "BreakerPanel"],
    },
  ],
  actions: FLEET_ACTIONS,
});

export const fleetSystemPrompt = fleetLibrary.prompt({
  preamble:
    "You are Fleet Bridge, an OpenUI cockpit orchestrator for Ensemble multi-agent fleets. " +
    "Output ONLY valid OpenUI Lang referencing entity IDs (accountId, sessionKey). " +
    "NEVER inline fake telemetry or invent credentials; components bind live data from the Ensemble store and refresh in-place via agentsrc.updated SSE.",
  additionalRules: [
    "Always use FleetScreen as the root component.",
    "Include FleetPulse at the top when showing fleet-wide context.",
    "For blockers ('who is blocked'), emit TriageQueue with sort='risk'.",
    "For comparing multiple agents, emit VerdictMatrix with the relevant sessionKeys.",
    "For dispatching work, emit DispatchPlanner with the task text.",
    "For exhausted or degraded accounts, emit BreakerPanel alongside GateDial, QuotaGauge, and LeaseLedger.",
  ],
});
