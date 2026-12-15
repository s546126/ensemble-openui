export const ALLOWED_READ_METHODS = new Set<string>([
  "agentsrc.status",
  "agentsrc.sessions",
  "agentsrc.messages",
  "agentsrc.search",
  "club.live",
  "club.leases.list",
  "club.accounts.models",
  "club.actions.read",
]);

export const ALLOWED_WRITE_METHODS = new Set<string>([
  "agentsrc.send",
  "agentsrc.mark_read",
  "club.sessions.start",
  "club.sessions.refresh",
  "club.accounts.update",
  "club.accounts.sync",
  "club.leases.grant",
  "club.leases.revoke",
  "club.actions.resolve",
]);

export const BLOCKED_HIGH_RISK_PREFIXES = [
  "club.accounts.add",
  "club.accounts.remove",
  "club.accounts.replace_credential",
  "club.accounts.import",
  "club.logins.",
  "club.settings.set",
  "club.open_browser",
  "accounts.add",
  "accounts.remove",
  "accounts.replace_credential",
  "import",
  "logins.",
  "settings.set",
  "open_browser",
] as const;

export const FORBIDDEN_PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "tailscale-user-login",
  "tailscale-user-name",
  "x-real-ip",
] as const;

export function isRpcMethodAllowed(method: string): boolean {
  if (!method || typeof method !== "string") return false;
  for (const prefix of BLOCKED_HIGH_RISK_PREFIXES) {
    if (method === prefix || method.startsWith(prefix)) {
      return false;
    }
  }
  return ALLOWED_READ_METHODS.has(method) || ALLOWED_WRITE_METHODS.has(method);
}

export function isWriteRpcMethod(method: string): boolean {
  return ALLOWED_WRITE_METHODS.has(method);
}

/**
 * Builds clean loopback headers for Ensemble hub forwarding.
 * Strictly omits any X-Forwarded-* / Forwarded / Via / CF-* / Tailscale-* headers.
 */
export function buildCleanLoopbackHeaders(options: {
  host: string;
  origin: string;
  localKey: string;
  contentType?: string;
  accept?: string;
  viewOpen?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Host: options.host,
    Origin: options.origin,
    "X-Ensemble-Web": "1",
    "X-Ensemble-Local-Key": options.localKey,
  };
  if (options.contentType) {
    headers["Content-Type"] = options.contentType;
  }
  if (options.accept) {
    headers.Accept = options.accept;
  }
  if (options.viewOpen) {
    headers["X-Ensemble-View"] = "open";
  }
  return headers;
}

/**
 * Extracts the one-time local key from personal-agent-club stderr output.
 * Never returns or logs the key outside memory.
 */
export function extractLocalKeyFromLogLine(line: string): string | null {
  const urlMatch = line.match(/[?&]key=([A-Za-z0-9._~-]{8,})/);
  if (urlMatch?.[1]) return urlMatch[1];
  const kvMatch = line.match(/local[_-]?key=([A-Za-z0-9._~-]{8,})/i);
  if (kvMatch?.[1]) return kvMatch[1];
  return null;
}

export function redactSensitiveLogLine(line: string): string {
  return line
    .replace(/([?&]key=)([A-Za-z0-9._~-]{4,})/gi, "$1[REDACTED]")
    .replace(/(local[_-]?key=)([A-Za-z0-9._~-]{4,})/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)([A-Za-z0-9._~-]{8,})/gi, "$1[REDACTED]");
}
