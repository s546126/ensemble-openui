import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { createInitialDemoFleet } from "../fixtures/demoFleet";
import { buildOpenUILangProgram, type ScreenIntentId } from "../engine/screenStreamer";
import { CUSTOM_FLEET_COMPONENT_NAMES, fleetLibrary, fleetSystemPrompt } from "./library";

describe("Fleet Bridge OpenUI library & S1-S4 Lang programs", () => {
  it("registers all 10 custom OpenUI components plus root FleetScreen", () => {
    expect(CUSTOM_FLEET_COMPONENT_NAMES).toHaveLength(10);
    for (const name of CUSTOM_FLEET_COMPONENT_NAMES) {
      expect(fleetLibrary.components[name]).toBeDefined();
    }
    expect(fleetLibrary.components.FleetScreen).toBeDefined();
    expect(fleetSystemPrompt).toContain("FleetScreen");
    expect(fleetSystemPrompt).toContain("TriageQueue");
  });

  it("parses all 4 scenario OpenUI Lang programs with zero validation errors", () => {
    const parser = createParser(fleetLibrary.toJSONSchema(), "FleetScreen");
    const fixture = createInitialDemoFleet();
    const intents: ScreenIntentId[] = [
      "s1_triage",
      "s2_verdict",
      "s3_dispatch",
      "s4_breaker",
    ];

    for (const intent of intents) {
      const program = buildOpenUILangProgram(intent, {
        accounts: fixture.accounts,
        sessions: fixture.sessions,
      });
      const result = parser.parse(program);
      expect(result.root).not.toBeNull();
      expect(result.meta.errors).toEqual([]);
    }
  });
});
