import type {
  FleetTransport,
  RpcEnvelope,
  SseUpdatedPayload,
} from "../protocol/types";
import { isRpcMethodAllowed } from "../protocol/whitelist";

export class LiveRpcError extends Error {
  code: string;
  reason?: string;

  constructor(code: string, message: string, reason?: string) {
    super(message);
    this.name = "LiveRpcError";
    this.code = code;
    this.reason = reason;
  }
}

export class LiveBffTransport implements FleetTransport {
  readonly mode = "live" as const;

  async rpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options?: { viewOpen?: boolean },
  ): Promise<T> {
    if (!isRpcMethodAllowed(method)) {
      throw new LiveRpcError(
        "RPC_METHOD_BLOCKED",
        `RPC method '${method}' is blocked by Fleet Bridge security whitelist`,
      );
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (options?.viewOpen) {
      headers["X-Ensemble-View"] = "open";
    }

    const res = await fetch("/api/ensemble/rpc", {
      method: "POST",
      headers,
      body: JSON.stringify({ method, params }),
    });

    const data = (await res.json()) as RpcEnvelope<T>;
    if (!res.ok || data.error) {
      throw new LiveRpcError(
        data.error?.code || `HTTP_${res.status}`,
        data.error?.message || `RPC ${method} failed with HTTP ${res.status}`,
        data.error?.reason,
      );
    }

    return data.result as T;
  }

  subscribe(onUpdate: (payload: SseUpdatedPayload) => void): () => void {
    const es = new EventSource("/api/ensemble/events");
    const handler = (event: MessageEvent) => {
      try {
        const parsed = event.data ? (JSON.parse(event.data) as SseUpdatedPayload) : {};
        onUpdate(parsed);
      } catch {
        onUpdate({});
      }
    };
    es.addEventListener("agentsrc.updated", handler as EventListener);
    return () => {
      es.removeEventListener("agentsrc.updated", handler as EventListener);
      es.close();
    };
  }
}

export async function probeLiveBffMode(): Promise<{
  mode: "live" | "offline";
  connected: boolean;
  error?: string | null;
}> {
  try {
    const res = await fetch("/api/ensemble/mode", { cache: "no-store" });
    if (!res.ok) return { mode: "offline", connected: false };
    const data = (await res.json()) as {
      mode?: "live" | "offline";
      connected?: boolean;
      error?: string | null;
    };
    return {
      mode: data.mode === "live" && data.connected ? "live" : "offline",
      connected: Boolean(data.connected),
      error: data.error ?? null,
    };
  } catch {
    return { mode: "offline", connected: false };
  }
}
