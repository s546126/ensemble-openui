export type ControlLevel = "off" | "read" | "confirm" | "follow" | "auto";

export const CONTROL_LEVELS: readonly ControlLevel[] = [
  "off",
  "read",
  "confirm",
  "follow",
  "auto",
] as const;

export const CONTROL_RANK: Record<ControlLevel, number> = {
  off: 0,
  read: 1,
  confirm: 2,
  follow: 3,
  auto: 4,
};

export interface QuotaBucket {
  id: string;
  label: string;
  window: "5h" | "day" | "week" | "month";
  unit: "requests" | "credits";
  remaining: number;
  limit: number;
  resetsInMinutes: number;
}

export interface AccountStatus {
  id: string;
  name: string;
  provider: string;
  endpoint: string;
  credentialRef: string;
  assistantControl: ControlLevel;
  paused: boolean;
  defaultModel: string;
  availableModels: string[];
  showQuota: boolean;
  health: "healthy" | "degraded" | "exhausted" | "paused";
  quotaBuckets: QuotaBucket[];
}

export interface SessionRef {
  sessionKey: string;
  accountId: string;
  title: string;
  model: string;
  unreadCount: number;
  updatedAt: string;
  status?: "idle" | "running" | "waiting" | "done";
  preview?: string;
  /** Upstream Ref `pending_action_fingerprint` while a card is pending (live hub only). */
  pendingActionFingerprint?: string;
}

export interface SessionMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  createdAt: string;
  latencyMs?: number;
  quotaCost?: string;
  toolCalls?: string[];
  options?: Array<{ key: string; label: string; description?: string }>;
}

export interface PendingActionSnapshot {
  sessionKey: string;
  kind: "command" | "tool" | "choice";
  title: string;
  command: string;
  /** Choice-card question (upstream `prompt`). */
  prompt?: string;
  /** Upstream one-line card summary. */
  summary?: string;
  /** Answer ids: "option:N", 1-based, as club.actions.resolve expects. */
  options: Array<{ id: string; label: string }>;
  cardFingerprint: string;
  safeEligible: boolean;
  safeReason: string;
  /** true when an auto-confirm red line was HIT (upstream `auto_confirm_redline.pass === false`). */
  autoConfirmRedline: boolean;
  redlineReason?: string;
  createdAt: string;
}

export interface FollowLease {
  id: string;
  sessionKey: string;
  accountId: string;
  turnsUsed: number;
  maxTurns: number;
  ttlMinutes: number;
  allowBackground: boolean;
  expiresAt: string;
  active: boolean;
  /** Upstream revokeReason, e.g. "control_read" when a gate downgrade auto-revoked the lease. */
  revokeReason?: string;
}

export interface LiveSessionState {
  sessionKey: string;
  waitingForUser: boolean;
  running: boolean;
  lastEventAt: string;
}

export interface ClubLiveState {
  sessions: Record<string, LiveSessionState>;
  pendingActionSupported: boolean;
}

export interface RpcErrorShape {
  code: string;
  message: string;
  reason?: string;
}

export interface RpcEnvelope<T = unknown> {
  result?: T;
  error?: RpcErrorShape;
}

export interface SseUpdatedPayload {
  session_keys?: string[];
}

export type FleetMode = "live" | "offline";

export interface FleetTransport {
  readonly mode: FleetMode;
  rpc<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: { viewOpen?: boolean },
  ): Promise<T>;
  subscribe(onUpdate: (payload: SseUpdatedPayload) => void): () => void;
}
