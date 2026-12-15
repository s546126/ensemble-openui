import { useCallback, useEffect, useRef, useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { ThemeProvider } from "@openuidev/react-ui";
import {
  Activity,
  Code2,
  KeyRound,
  Radio,
  Send,
  Shield,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { ByokDrawer } from "./components/ByokDrawer";
import {
  loadByokConfig,
  matchIntentFromPrompt,
  SCREEN_PRESETS,
  streamOpenUIScreen,
  type ByokConfig,
  type ScreenIntentId,
} from "./engine/screenStreamer";
import { handleFleetOpenUIAction } from "./openui/actions";
import { fleetLibrary } from "./openui/library";
import { useFleetStore } from "./store/fleetStore";

export function App() {
  const init = useFleetStore((s) => s.init);
  const initialized = useFleetStore((s) => s.initialized);
  const mode = useFleetStore((s) => s.mode);
  const switchMode = useFleetStore((s) => s.switchMode);
  const accounts = useFleetStore((s) => s.accounts);
  const sessions = useFleetStore((s) => s.sessions);
  const ssePulseCount = useFleetStore((s) => s.ssePulseCount);
  const lastSseKeys = useFleetStore((s) => s.lastSseKeys);
  const peekSessionKey = useFleetStore((s) => s.peekSessionKey);
  const setPeekSessionKey = useFleetStore((s) => s.setPeekSessionKey);
  const toast = useFleetStore((s) => s.toast);
  const clearToast = useFleetStore((s) => s.clearToast);

  const [activeIntent, setActiveIntent] = useState<ScreenIntentId>("s1_triage");
  const [promptInput, setPromptInput] = useState("");
  const [openuiResponse, setOpenuiResponse] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showLangSource, setShowLangSource] = useState(false);
  const [byokOpen, setByokOpen] = useState(false);
  const [byokCfg, setByokCfg] = useState<ByokConfig>(() => loadByokConfig());
  const [pulseFlash, setPulseFlash] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const bootedRef = useRef(false);

  const triggerScreen = useCallback(
    async (intent: ScreenIntentId, promptText: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setActiveIntent(intent);
      setIsStreaming(true);

      const store = useFleetStore.getState();
      await streamOpenUIScreen({
        intent,
        prompt: promptText,
        accounts: store.accounts,
        sessions: store.sessions,
        byok: byokCfg,
        signal: ctrl.signal,
        onChunk: (acc) => setOpenuiResponse(acc),
      });

      if (!ctrl.signal.aborted) {
        setIsStreaming(false);
      }
    },
    [byokCfg],
  );

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    if (initialized && !bootedRef.current) {
      bootedRef.current = true;
      void triggerScreen("s1_triage", SCREEN_PRESETS[0].prompt);
    }
  }, [initialized, triggerScreen]);

  useEffect(() => {
    if (ssePulseCount === 0) return;
    setPulseFlash(true);
    const t = setTimeout(() => setPulseFlash(false), 900);
    return () => clearTimeout(t);
  }, [ssePulseCount]);

  const handlePromptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = promptInput.trim();
    if (!text) return;
    const intent = matchIntentFromPrompt(text);
    setPromptInput("");
    void triggerScreen(intent, text);
  };

  const blockedCount = sessions.filter((s) => s.status === "waiting").length;

  return (
    <ThemeProvider mode="dark">
      <div className="fb-app">
        <header className="fb-topbar">
          <div className="fb-brand">
            <div className="fb-logo-mark">
              <Shield size={18} />
            </div>
            <div>
              <div className="fb-brand-name">
                Fleet Bridge <span className="fb-brand-sep">×</span> OpenUI
              </div>
              <div className="fb-brand-sub">
                Every answer is a cockpit · Ensemble Multi-Agent Command
              </div>
            </div>
          </div>

          <div className="fb-topbar-controls">
            <div
              className={`fb-sse-pill ${pulseFlash ? "is-pulsing" : ""}`}
              data-testid="sse-pulse-indicator"
              title="Real-time agentsrc.updated SSE counter (in-place store refetch)"
            >
              <Radio size={13} />
              <span>SSE</span>
              <strong data-testid="sse-pulse-count">{ssePulseCount}</strong>
              {lastSseKeys.length > 0 && (
                <span className="fb-mono fb-sse-key">
                  {lastSseKeys[0].split(":").slice(-1)[0]}
                </span>
              )}
            </div>

            <button
              type="button"
              className={`fb-mode-pill ${mode === "live" ? "is-live" : "is-offline"}`}
              data-testid="mode-toggle"
              onClick={() => void switchMode(mode === "live" ? "offline" : "live")}
              title="Toggle between Local Live Hub (npm run live) and Offline Sandbox"
            >
              {mode === "live" ? <Wifi size={13} /> : <WifiOff size={13} />}
              {mode === "live" ? "LIVE HUB (127.0.0.1:7655)" : "OFFLINE SANDBOX"}
            </button>

            <button
              type="button"
              className={`fb-btn fb-btn-ghost fb-btn-xs ${showLangSource ? "is-active-toggle" : ""}`}
              data-testid="btn-toggle-lang"
              onClick={() => setShowLangSource((v) => !v)}
            >
              <Code2 size={13} /> OpenUI Lang
            </button>

            <button
              type="button"
              className="fb-btn fb-btn-ghost fb-btn-xs"
              data-testid="btn-open-byok"
              onClick={() => setByokOpen(true)}
            >
              <KeyRound size={13} />
              {byokCfg.apiKey ? "BYOK Active" : "BYOK"}
            </button>
          </div>
        </header>

        <nav className="fb-command-bar">
          <div className="fb-scenario-tabs" role="tablist" aria-label="Fleet Bridge Screens">
            {SCREEN_PRESETS.map((preset) => {
              const active = activeIntent === preset.id;
              const badge =
                preset.id === "s1_triage"
                  ? `${blockedCount} waiting`
                  : preset.badge;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`fb-scenario-tab ${active ? "is-active" : ""}`}
                  data-testid={`tab-${preset.id}`}
                  onClick={() => void triggerScreen(preset.id, preset.prompt)}
                >
                  <span>{preset.shortLabel}</span>
                  <span className="fb-tab-badge">{badge}</span>
                </button>
              );
            })}
          </div>

          <form className="fb-prompt-form" onSubmit={handlePromptSubmit}>
            <Sparkles size={15} className="fb-prompt-icon" />
            <input
              type="text"
              className="fb-prompt-input"
              data-testid="command-input"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Command Fleet Bridge... e.g. 'Who's blocked?' · 'Compare Claude/Gemini/Grok' · 'Groq is exhausted'"
            />
            <button
              type="submit"
              className="fb-btn fb-btn-primary fb-btn-xs"
              data-testid="btn-command-submit"
            >
              <Send size={13} /> Run
            </button>
          </form>
        </nav>

        <main className="fb-workspace">
          {showLangSource && (
            <section className="fb-lang-inspector" data-testid="lang-inspector">
              <div className="fb-lang-header">
                <div className="fb-panel-title-row">
                  <Activity size={13} />
                  <span className="fb-kicker">
                    STREAMED OPENUI LANG (LAYOUT + ENTITY IDs ONLY)
                  </span>
                </div>
                <span className="fb-subtle">
                  {isStreaming ? "Streaming tokens..." : "Mounted — SSE updates bind in-place"}
                </span>
              </div>
              <pre className="fb-lang-code">{openuiResponse || "// Waiting..."}</pre>
            </section>
          )}

          <div className="fb-renderer-stage" data-testid="renderer-stage">
            {!initialized ? (
              <div className="fb-loading-state">
                Initializing Fleet Bridge transport &amp; SSE store...
              </div>
            ) : (
              <Renderer
                response={openuiResponse}
                library={fleetLibrary}
                isStreaming={isStreaming}
                onAction={(event) => {
                  void handleFleetOpenUIAction(event);
                }}
              />
            )}
          </div>
        </main>

        {peekSessionKey && (
          <div
            className="fb-drawer-backdrop"
            onClick={() => void setPeekSessionKey(null)}
          >
            <aside
              className="fb-drawer fb-drawer-wide"
              onClick={(e) => e.stopPropagation()}
              data-testid="peek-drawer"
            >
              <div className="fb-drawer-header">
                <span className="fb-kicker">INSPECTOR</span>
                <button
                  type="button"
                  className="fb-btn fb-btn-ghost fb-btn-xs"
                  onClick={() => void setPeekSessionKey(null)}
                >
                  <X size={15} /> Close
                </button>
              </div>
              <Renderer
                response={`peek = SessionPeek(${JSON.stringify(peekSessionKey)})\nroot = FleetScreen("Session Inspector", "Loaded with X-Ensemble-View: open", [peek])`}
                library={fleetLibrary}
                isStreaming={false}
                onAction={(event) => {
                  void handleFleetOpenUIAction(event);
                }}
              />
            </aside>
          </div>
        )}

        {toast && (
          <div
            className={`fb-toast fb-toast-${toast.tone}`}
            data-testid="fleet-toast"
            role="status"
          >
            <div>
              <div className="fb-toast-title">{toast.title}</div>
              {toast.detail && (
                <div className="fb-toast-detail">{toast.detail}</div>
              )}
            </div>
            <button
              type="button"
              className="fb-btn fb-btn-ghost fb-btn-xs"
              onClick={clearToast}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        )}

        <footer className="fb-footer">
          <span>
            {accounts.length} fleet accounts · {sessions.length} sessions ·
            Explicit RPC write whitelist enforced
          </span>
          <span>
            OpenUI <code>@openuidev/react-lang</code> + Ensemble JSON-RPC/SSE
          </span>
        </footer>

        <ByokDrawer
          open={byokOpen}
          onClose={() => setByokOpen(false)}
          onConfigChange={setByokCfg}
        />
      </div>
    </ThemeProvider>
  );
}

export default App;
