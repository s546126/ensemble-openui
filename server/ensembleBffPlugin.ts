import http from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import type { Plugin, ViteDevServer } from "vite";
import {
  buildCleanLoopbackHeaders,
  extractLocalKeyFromLogLine,
  isRpcMethodAllowed,
  redactSensitiveLogLine,
} from "../src/protocol/whitelist";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 7655;
const DEFAULT_SPACE = "default";

interface BffState {
  liveEnabled: boolean;
  connected: boolean;
  localKey: string;
  host: string;
  port: number;
  space: string;
  child: ChildProcess | null;
  lastError: string | null;
}

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function writeJson(
  res: http.ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function ensembleBffPlugin(): Plugin {
  const state: BffState = {
    liveEnabled: process.env.ENSEMBLE_LIVE === "1",
    connected: false,
    localKey: process.env.ENSEMBLE_LOCAL_KEY || "",
    host: DEFAULT_HOST,
    port: Number(process.env.ENSEMBLE_PORT || DEFAULT_PORT),
    space: process.env.ENSEMBLE_SPACE || DEFAULT_SPACE,
    child: null,
    lastError: null,
  };

  function cleanupChild() {
    if (state.child && !state.child.killed) {
      state.child.kill("SIGTERM");
      state.child = null;
    }
  }

  function startDemoHub() {
    if (!state.liveEnabled) return;
    if (state.localKey && process.env.ENSEMBLE_ATTACH_ONLY === "1") {
      state.connected = true;
      console.log(
        `[Fleet Bridge BFF] Attached to existing local hub at http://${state.host}:${state.port} (local key loaded, redacted)`,
      );
      return;
    }

    const bin = process.env.ENSEMBLE_BIN || "personal-agent-club";
    const listenAddr = `${state.host}:${state.port}`;
    const args = ["serve", "-demo", "-listen", listenAddr];

    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });
    state.child = child;

    const handleLogChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      for (const rawLine of text.split(/\r?\n/)) {
        if (!rawLine.trim()) continue;
        const captured = extractLocalKeyFromLogLine(rawLine);
        if (captured && !state.localKey) {
          state.localKey = captured;
          state.connected = true;
          state.lastError = null;
          console.log(
            `[Fleet Bridge BFF] Local hub ready at http://${listenAddr} (one-time local key captured in memory, redacted)`,
          );
        }
        // Always redact before printing any hub diagnostic line
        const safeLine = redactSensitiveLogLine(rawLine);
        if (safeLine.includes("error") || safeLine.includes("listen")) {
          console.log(`[ensemble-hub] ${safeLine}`);
        }
      }
    };

    child.stderr.on("data", handleLogChunk);
    child.stdout.on("data", handleLogChunk);

    child.on("error", (err) => {
      state.connected = false;
      state.lastError = `Failed to spawn ${bin}: ${err.message}`;
      console.warn(`[Fleet Bridge BFF] ${state.lastError}`);
    });

    child.on("exit", (code) => {
      state.connected = false;
      state.child = null;
      if (code !== 0 && code !== null) {
        state.lastError = `personal-agent-club exited with code ${code}`;
      }
    });

    process.once("SIGINT", cleanupChild);
    process.once("SIGTERM", cleanupChild);
    process.once("exit", cleanupChild);
  }

  return {
    name: "ensemble-fleet-bridge-bff",
    configureServer(server: ViteDevServer) {
      if (state.liveEnabled) {
        startDemoHub();
      }

      server.httpServer?.once("close", cleanupChild);

      server.middlewares.use("/api/ensemble/mode", (_req, res) => {
        writeJson(res, 200, {
          mode: state.liveEnabled && state.connected ? "live" : "offline",
          liveRequested: state.liveEnabled,
          connected: state.connected,
          space: state.space,
          error: state.lastError,
        });
      });

      server.middlewares.use("/api/ensemble/rpc", async (req, res) => {
        if (req.method !== "POST") {
          writeJson(res, 405, {
            error: { code: "METHOD_NOT_ALLOWED", message: "Use POST for /api/ensemble/rpc" },
          });
          return;
        }

        if (!state.liveEnabled || !state.connected || !state.localKey) {
          writeJson(res, 503, {
            error: {
              code: "HUB_UNAVAILABLE",
              message: state.lastError || "Local Ensemble hub is not connected",
            },
          });
          return;
        }

        let parsed: { method?: string; params?: Record<string, unknown> };
        try {
          const raw = await readRequestBody(req);
          parsed = JSON.parse(raw || "{}") as {
            method?: string;
            params?: Record<string, unknown>;
          };
        } catch {
          writeJson(res, 400, {
            error: { code: "INVALID_JSON", message: "Malformed JSON body" },
          });
          return;
        }

        const method = parsed.method || "";
        if (!isRpcMethodAllowed(method)) {
          writeJson(res, 403, {
            error: {
              code: "RPC_METHOD_BLOCKED",
              message: `RPC method '${method}' is blocked by Fleet Bridge security whitelist`,
            },
          });
          return;
        }

        const payload = JSON.stringify({
          method,
          params: parsed.params ?? {},
        });
        const hostHeader = `${state.host}:${state.port}`;
        const viewOpen = req.headers["x-ensemble-view"] === "open";
        const cleanHeaders = buildCleanLoopbackHeaders({
          host: hostHeader,
          origin: `http://${hostHeader}`,
          localKey: state.localKey,
          contentType: "application/json",
          viewOpen,
        });
        cleanHeaders["Content-Length"] = String(Buffer.byteLength(payload));

        const upstreamReq = http.request(
          {
            hostname: state.host,
            port: state.port,
            path: `/v1/spaces/${encodeURIComponent(state.space)}/rpc`,
            method: "POST",
            headers: cleanHeaders,
          },
          (upstreamRes) => {
            res.statusCode = upstreamRes.statusCode || 502;
            res.setHeader(
              "Content-Type",
              upstreamRes.headers["content-type"] || "application/json",
            );
            res.setHeader("Cache-Control", "no-store");
            upstreamRes.pipe(res);
          },
        );

        upstreamReq.on("error", (err) => {
          writeJson(res, 502, {
            error: { code: "UPSTREAM_ERROR", message: err.message },
          });
        });

        upstreamReq.write(payload);
        upstreamReq.end();
      });

      server.middlewares.use("/api/ensemble/events", (req, res) => {
        if (!state.liveEnabled || !state.connected || !state.localKey) {
          res.statusCode = 503;
          res.end("Local Ensemble hub is not connected");
          return;
        }

        const hostHeader = `${state.host}:${state.port}`;
        const cleanHeaders = buildCleanLoopbackHeaders({
          host: hostHeader,
          origin: `http://${hostHeader}`,
          localKey: state.localKey,
          accept: "text/event-stream",
        });

        const upstreamReq = http.request(
          {
            hostname: state.host,
            port: state.port,
            path: `/v1/spaces/${encodeURIComponent(state.space)}/events`,
            method: "GET",
            headers: cleanHeaders,
          },
          (upstreamRes) => {
            res.statusCode = upstreamRes.statusCode || 200;
            res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache, no-transform");
            res.setHeader("Connection", "keep-alive");
            res.flushHeaders?.();
            upstreamRes.pipe(res);
          },
        );

        upstreamReq.on("error", () => {
          if (!res.headersSent) {
            res.statusCode = 502;
          }
          res.end();
        });

        req.on("close", () => {
          upstreamReq.destroy();
        });

        upstreamReq.end();
      });
    },
  };
}
