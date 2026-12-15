import { describe, expect, it } from "vitest";
import {
  normalizeMessages,
  normalizePendingAction,
  normalizeSessions,
} from "./liveNormalizer";
import { errorIs, extractErr, shouldReadPendingAction } from "../store/fleetStore";
import { LiveRpcError } from "./liveTransport";

// Payloads captured verbatim from `personal-agent-club serve -demo` built from nwverse/ensemble main 8861f34 (PR #146).
const SAFE_CARD = {
  action: {
    session_key: "agent:gemini_tasks:a9825f7c91c3b:task-cjk-bench",
    session_title: "SQLite CJK 双字分词检索基准压测",
    provider: "gemini_tasks",
    kind: "run_command",
    title: "Run command",
    command: "go test ./...",
    summary: "在云端沙箱运行 go test ./...，确认 CJK 分词改动未破坏其余包",
    allow_label: "Allow",
    deny_label: "Don't allow",
    card_fingerprint: "demo-a8eaddcc09deb25b",
    safe_eligible: true,
    safe_reason: "dev_build_whitelisted_command",
    auto_confirm_redline: { pass: true, reason: "redline_clear" },
  },
};

const REDLINE_CARD = {
  action: {
    session_key: "agent:claude_duet:aceb9bbc9efb6:duet-standalone-arch",
    provider: "claude_duet",
    kind: "run_command",
    title: "Run command",
    command: "git push --force origin main",
    summary: "强制推送本地审阅修订到 origin/main（会改写远端主干历史）",
    card_fingerprint: "demo-4aeb400c1259e529",
    safe_eligible: false,
    safe_reason: "git_subcommand_not_whitelisted",
    auto_confirm_redline: { pass: false, reason: "remote_publish_forbidden" },
  },
};

const CHOICE_CARD = {
  action: {
    session_key: "agent:muse:ad025db49cf60:muse-ui-spec",
    provider: "muse",
    kind: "choice",
    title: "选择配色基调",
    prompt: "你更倾向哪种配色基调？",
    summary: "在两种统一对话台配色基调中选择一种",
    options: ["深邃石板侧栏 + 高对比暖白阅读画布", "全暗色终端指挥台风格"],
    card_fingerprint: "demo-496950fea7e916d9",
    safe_eligible: false,
    safe_reason: "non_command_action",
    auto_confirm_redline: { pass: false, reason: "non_command_card_requires_owner" },
  },
};

describe("normalizePendingAction (PR #146 wire shape)", () => {
  it("maps the safe go test card: run_command -> command, redline clear", () => {
    const pa = normalizePendingAction(SAFE_CARD)!;
    expect(pa.kind).toBe("command");
    expect(pa.command).toBe("go test ./...");
    expect(pa.cardFingerprint).toBe("demo-a8eaddcc09deb25b");
    expect(pa.safeEligible).toBe(true);
    expect(pa.safeReason).toBe("dev_build_whitelisted_command");
    expect(pa.autoConfirmRedline).toBe(false);
    expect(pa.redlineReason).toBeUndefined();
    // generic "Run command" title falls back to the summary
    expect(pa.title).toContain("go test");
  });

  it("maps the force-push card: auto_confirm_redline.pass=false -> UNSAFE with reason", () => {
    const pa = normalizePendingAction(REDLINE_CARD)!;
    expect(pa.kind).toBe("command");
    expect(pa.safeEligible).toBe(false);
    expect(pa.autoConfirmRedline).toBe(true);
    expect(pa.redlineReason).toBe("remote_publish_forbidden");
  });

  it("maps choice options to 1-based option:N decisions", () => {
    const pa = normalizePendingAction(CHOICE_CARD)!;
    expect(pa.kind).toBe("choice");
    expect(pa.prompt).toBe("你更倾向哪种配色基调？");
    expect(pa.options.map((o) => o.id)).toEqual(["option:1", "option:2"]);
    expect(pa.options[0].label).toContain("深邃石板");
  });

  it("returns null for {action: null}", () => {
    expect(normalizePendingAction({ action: null })).toBeNull();
  });

  it("still accepts the legacy boolean fixture shape", () => {
    const pa = normalizePendingAction({
      action: { card_fingerprint: "fp", kind: "command", command: "x", autoConfirmRedline: true },
    })!;
    expect(pa.autoConfirmRedline).toBe(true);
  });
});

describe("live sessions / messages", () => {
  it("keeps status and pendingActionFingerprint from agentsrc.sessions", () => {
    const [s] = normalizeSessions({
      sessions: [
        {
          sessionKey: "agent:x:1:a",
          accountId: "1",
          title: "t",
          rankTimeMs: 1797316089581,
          status: "waiting",
          pendingActionFingerprint: "demo-a",
        },
      ],
    });
    expect(s.status).toBe("waiting");
    expect(s.pendingActionFingerprint).toBe("demo-a");
    expect(s.updatedAt).toBe(new Date(1797316089581).toISOString());
  });

  it("flattens upstream blocks[] into text and tool calls", () => {
    const [m] = normalizeMessages({
      messages: [
        {
          externalId: "gemini_tasks-r-1",
          role: "assistant",
          createTimeMs: 1797316089581,
          blocks: [
            {
              type: "tool-call",
              name: "computer.bash",
              status: "completed",
              summary: "go test ./... (exit 0, synthetic demo receipt)",
            },
            { type: "text", text: "已获准并执行 `go test ./...`" },
          ],
        },
      ],
    });
    expect(m.id).toBe("gemini_tasks-r-1");
    expect(m.text).toContain("已获准并执行");
    expect(m.toolCalls?.[0]).toContain("[completed]");
  });
});

describe("live error + probing policy", () => {
  it("recognises FINGERPRINT_MISMATCH carried in reason (upstream) or code (offline)", () => {
    const live = extractErr(
      new LiveRpcError("conflict", "pending action card changed", "FINGERPRINT_MISMATCH"),
    );
    expect(errorIs(live, "FINGERPRINT_MISMATCH")).toBe(true);
    expect(errorIs(live, "NO_PENDING_ACTION")).toBe(false);
    expect(errorIs({ code: "FINGERPRINT_MISMATCH", reason: "" }, "FINGERPRINT_MISMATCH")).toBe(true);
  });

  it("only probes waiting / fingerprinted sessions against the live hub", () => {
    expect(shouldReadPendingAction("live", { status: "idle" })).toBe(false);
    expect(shouldReadPendingAction("live", { status: "waiting" })).toBe(true);
    expect(shouldReadPendingAction("live", { status: "idle", pendingActionFingerprint: "x" })).toBe(true);
    expect(shouldReadPendingAction("offline", { status: "idle" })).toBe(true);
  });
});

describe("live quota buckets (agentsrc.status)", () => {
  it("never reports more remaining than the limit when percent and limit coexist", async () => {
    const { normalizeAccounts } = await import("./liveNormalizer");
    const [a] = normalizeAccounts({
      accounts: [
        {
          accountId: "a1",
          quota: {
            percent: 78,
            remaining: 0.78,
            selected: "requests:5h",
            details: [
              { kind: "requests", selected: "requests:5h", percent: 78, remaining: 0.78, limit: 50, used: 11 },
              { kind: "credits", selected: "credits:day", percent: 40, remaining: 0.4, limit: 200 },
            ],
          },
        },
      ],
    });
    expect(a.quotaBuckets[0]).toMatchObject({ remaining: 39, limit: 50, unit: "requests", window: "5h" });
    expect(a.quotaBuckets[1]).toMatchObject({ remaining: 80, limit: 200, unit: "credits", window: "day" });
  });
});

describe("live FollowLease (club.leases.list)", () => {
  it("maps leaseId/usedTurns/status and treats revoked leases as inactive", async () => {
    const { normalizeLeases } = await import("./liveNormalizer");
    const [active, revoked] = normalizeLeases({
      leases: [
        { leaseId: "fl_a", accountId: "acc", sessionKey: "s1", status: "active", createdAt: 0, expiresAt: 21_600_000, maxTurns: 10, usedTurns: 4, allowBackground: true },
        { leaseId: "fl_b", accountId: "acc", sessionKey: "s2", status: "revoked", createdAt: 1_000, expiresAt: 21_601_000, maxTurns: 10, usedTurns: 0, revokeReason: "control_read" },
      ],
    });
    expect(active).toMatchObject({ id: "fl_a", turnsUsed: 4, active: true, ttlMinutes: 360 });
    expect(revoked).toMatchObject({ id: "fl_b", active: false, revokeReason: "control_read" });
  });
});
