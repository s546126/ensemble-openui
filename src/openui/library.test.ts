import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { createInitialDemoFleet } from "../fixtures/demoFleet";
import {
  buildOpenUILangProgram,
  matchIntentFromPrompt,
  nextScenario,
  SCREEN_PRESETS,
  type ScreenIntentId,
} from "../engine/screenStreamer";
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

  it("switches scenarios from judge prompts and cycles the tour", () => {
    expect(matchIntentFromPrompt("Who's blocked?")).toBe("s1_triage");
    expect(matchIntentFromPrompt("Compare Claude and Gemini verdicts")).toBe("s2_verdict");
    expect(matchIntentFromPrompt("Dispatch the regression suite")).toBe("s3_dispatch");
    expect(matchIntentFromPrompt("Groq is exhausted, open the breaker")).toBe("s4_breaker");
    expect(matchIntentFromPrompt("something else")).toBe("s1_triage");

    expect(nextScenario("s1_triage").id).toBe("s2_verdict");
    expect(nextScenario("s4_breaker").id).toBe("s1_triage");
    expect(SCREEN_PRESETS.every((preset) => preset.cue.length > 0 && preset.watchFor.length > 0)).toBe(true);

    const fixture = createInitialDemoFleet();
    const s1 = buildOpenUILangProgram("s1_triage", {
      accounts: fixture.accounts,
      sessions: fixture.sessions,
    });
    const s2 = buildOpenUILangProgram("s2_verdict", {
      accounts: fixture.accounts,
      sessions: fixture.sessions,
    });
    expect(s1).toContain("TriageQueue");
    expect(s1).not.toContain("VerdictMatrix");
    expect(s2).toContain("VerdictMatrix");
    expect(s2).not.toContain("TriageQueue");
  });
});
