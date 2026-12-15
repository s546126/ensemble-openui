import { describe, expect, it } from "vitest";
import { createInitialDemoFleet } from "../fixtures/demoFleet";
import type { SseUpdatedPayload } from "../protocol/types";
import { OfflineFleetEngine, OfflineRpcError } from "./offlineEngine";

describe("OfflineFleetEngine state machine & sanitization", () => {
  it("uses strictly sanitized *.example endpoints and synth-cred-* refs", () => {
    const fixture = createInitialDemoFleet();
    expect(fixture.accounts).toHaveLength(6);
    for (const acc of fixture.accounts) {
      expect(acc.endpoint).toMatch(/^https:\/\/[a-z0-9.-]+\.example\//);
      expect(acc.credentialRef).toMatch(/^synth-cred-/);
    }
  });

  it("enforces TOCTOU card_fingerprint on club.actions.resolve and emits SSE", async () => {
    const engine = new OfflineFleetEngine();
    const events: SseUpdatedPayload[] = [];
    engine.subscribe((p) => events.push(p));

    const sk = "sess:muse:unit-test-gate";
    const before = (await engine.rpc("club.actions.read", {
      session_key: sk,
    })) as { action: { cardFingerprint: string; safeEligible: boolean } };
    expect(before.action.safeEligible).toBe(true);

    // Wrong fingerprint -> FINGERPRINT_MISMATCH
    await expect(
      engine.rpc("club.actions.resolve", {
        session_key: sk,
        decision: "allow",
        card_fingerprint: "fp-stale-wrong",
      }),
    ).rejects.toThrowError(OfflineRpcError);

    // Correct fingerprint -> resolves and emits agentsrc.updated[sk]
    await engine.rpc("club.actions.resolve", {
      session_key: sk,
      decision: "allow",
      card_fingerprint: before.action.cardFingerprint,
    });

    await Promise.resolve();
    expect(events.some((e) => e.session_keys?.includes(sk))).toBe(true);

    const after = (await engine.rpc("club.actions.read", {
      session_key: sk,
    })) as { action: unknown };
    expect(after.action).toBeNull();
  });

  it("undo restores the denied card and refuses a second undo", async () => {
    const engine = new OfflineFleetEngine();
    const sk = "sess:claude_duet:release-push";
    const before = (await engine.rpc("club.actions.read", {
      session_key: sk,
    })) as { action: { cardFingerprint: string } };

    await engine.rpc("club.actions.resolve", {
      session_key: sk,
      decision: "deny",
      card_fingerprint: before.action.cardFingerprint,
    });

    expect(engine.undoLastResolution(sk)).toBe(true);
    const restored = (await engine.rpc("club.actions.read", {
      session_key: sk,
    })) as { action: { cardFingerprint: string } | null };
    expect(restored.action?.cardFingerprint).toBe(before.action.cardFingerprint);

    const sessions = (await engine.rpc("agentsrc.sessions")) as {
      sessions: Array<{ sessionKey: string; status?: string }>;
    };
    expect(sessions.sessions.find((session) => session.sessionKey === sk)?.status).toBe("waiting");
    expect(engine.undoLastResolution(sk)).toBe(false);
  });

  it("auto-revokes FollowLeases when downgrading assistant_control to read/confirm/off", async () => {
    const engine = new OfflineFleetEngine();
    const before = (await engine.rpc("club.leases.list", {
      account_id: "gemini_tasks",
    })) as { leases: unknown[] };
    expect(before.leases.length).toBe(1);

    const res = (await engine.rpc("club.accounts.update", {
      account_id: "gemini_tasks",
      assistant_control: "read",
    })) as { auto_revoked_leases: number };
    expect(res.auto_revoked_leases).toBe(1);

    const after = (await engine.rpc("club.leases.list", {
      account_id: "gemini_tasks",
    })) as { leases: unknown[] };
    expect(after.leases.length).toBe(0);
  });

  it("rejects dispatch on exhausted or off/read accounts", async () => {
    const engine = new OfflineFleetEngine();
    await expect(
      engine.rpc("club.sessions.start", {
        account_id: "groq",
        text: "Run suite",
      }),
    ).rejects.toThrowError(/control gate|exhausted/i);

    await expect(
      engine.rpc("club.sessions.start", {
        account_id: "dots",
        text: "Run suite",
      }),
    ).rejects.toThrowError(/read/i);
  });
});
