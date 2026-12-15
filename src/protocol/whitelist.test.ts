import { describe, expect, it } from "vitest";
import {
  buildCleanLoopbackHeaders,
  extractLocalKeyFromLogLine,
  FORBIDDEN_PROXY_HEADERS,
  isRpcMethodAllowed,
  redactSensitiveLogLine,
} from "./whitelist";

describe("RPC whitelist & loopback security boundaries", () => {
  it("allows documented read and write RPC methods", () => {
    const allowed = [
      "agentsrc.status",
      "agentsrc.sessions",
      "agentsrc.messages",
      "agentsrc.send",
      "agentsrc.mark_read",
      "club.live",
      "club.sessions.start",
      "club.accounts.update",
      "club.accounts.sync",
      "club.accounts.models",
      "club.leases.list",
      "club.leases.grant",
      "club.leases.revoke",
      "club.actions.read",
      "club.actions.resolve",
    ];
    for (const method of allowed) {
      expect(isRpcMethodAllowed(method)).toBe(true);
    }
  });

  it("blocks all high-risk management and credential RPC methods", () => {
    const blocked = [
      "club.accounts.add",
      "club.accounts.remove",
      "club.accounts.replace_credential",
      "club.accounts.import",
      "club.logins.browser.start",
      "club.settings.set",
      "club.open_browser",
      "accounts.add",
      "settings.set",
      "unknown.method",
    ];
    for (const method of blocked) {
      expect(isRpcMethodAllowed(method)).toBe(false);
    }
  });

  it("builds loopback headers with X-Ensemble-Web & local key and ZERO proxy headers", () => {
    const headers = buildCleanLoopbackHeaders({
      host: "127.0.0.1:7655",
      origin: "http://127.0.0.1:7655",
      localKey: "synth-local-key-test-001",
      contentType: "application/json",
      viewOpen: true,
    });

    expect(headers["X-Ensemble-Web"]).toBe("1");
    expect(headers["X-Ensemble-Local-Key"]).toBe("synth-local-key-test-001");
    expect(headers.Host).toBe("127.0.0.1:7655");
    expect(headers.Origin).toBe("http://127.0.0.1:7655");
    expect(headers["X-Ensemble-View"]).toBe("open");

    const lowerKeys = Object.keys(headers).map((k) => k.toLowerCase());
    for (const forbidden of FORBIDDEN_PROXY_HEADERS) {
      expect(lowerKeys).not.toContain(forbidden);
    }
  });

  it("extracts one-time local key and redacts sensitive log lines", () => {
    const line =
      "level=INFO msg=listening url=http://127.0.0.1:7655/?key=abc123456789xyz";
    expect(extractLocalKeyFromLogLine(line)).toBe("abc123456789xyz");
    const redacted = redactSensitiveLogLine(line);
    expect(redacted).not.toContain("abc123456789xyz");
    expect(redacted).toContain("?key=[REDACTED]");
  });
});
