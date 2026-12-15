import { useState } from "react";
import { KeyRound, ShieldCheck, Trash2, X } from "lucide-react";
import {
  clearByokConfig,
  loadByokConfig,
  saveByokConfig,
  type ByokConfig,
} from "../engine/screenStreamer";

interface ByokDrawerProps {
  open: boolean;
  onClose: () => void;
  onConfigChange: (cfg: ByokConfig) => void;
}

export function ByokDrawer({ open, onClose, onConfigChange }: ByokDrawerProps) {
  const [cfg, setCfg] = useState<ByokConfig>(() => loadByokConfig());
  const [savedNotice, setSavedNotice] = useState(false);

  if (!open) return null;

  const handleSave = () => {
    saveByokConfig(cfg);
    onConfigChange(cfg);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleClear = () => {
    clearByokConfig();
    const empty: ByokConfig = {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o-mini",
      apiKey: "",
    };
    setCfg(empty);
    onConfigChange(empty);
  };

  return (
    <div className="fb-drawer-backdrop" onClick={onClose}>
      <aside
        className="fb-drawer"
        onClick={(e) => e.stopPropagation()}
        data-testid="byok-drawer"
      >
        <div className="fb-drawer-header">
          <div className="fb-drawer-title">
            <KeyRound size={16} />
            <h3>BYOK LLM Settings (Optional)</h3>
          </div>
          <button
            type="button"
            className="fb-btn fb-btn-ghost fb-btn-xs"
            onClick={onClose}
            aria-label="Close BYOK drawer"
          >
            <X size={15} />
          </button>
        </div>

        <p className="fb-subtle">
          Fleet Bridge works out of the box with zero API key using deterministic
          token-by-token OpenUI Lang streaming. Optionally supply an
          OpenAI-compatible key to generate live OpenUI Lang layouts from natural
          language prompts.
        </p>

        <div className="fb-security-callout">
          <ShieldCheck size={14} />
          <span>
            Stored in <code>sessionStorage</code> only. Never persisted to
            localStorage, disk, or git.
          </span>
        </div>

        <div className="fb-form-stack">
          <label className="fb-label">
            Endpoint URL
            <input
              type="url"
              className="fb-input"
              value={cfg.endpoint}
              onChange={(e) => setCfg({ ...cfg, endpoint: e.target.value })}
            />
          </label>

          <label className="fb-label">
            Model
            <input
              type="text"
              className="fb-input"
              value={cfg.model}
              onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
            />
          </label>

          <label className="fb-label">
            API Key (sessionStorage only)
            <input
              type="password"
              className="fb-input"
              placeholder="Optional — leave blank for zero-key sandbox"
              value={cfg.apiKey}
              onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
            />
          </label>
        </div>

        <div className="fb-drawer-actions">
          <button
            type="button"
            className="fb-btn fb-btn-primary"
            onClick={handleSave}
          >
            {savedNotice ? "Saved to sessionStorage" : "Save Session Key"}
          </button>
          <button
            type="button"
            className="fb-btn fb-btn-ghost"
            onClick={handleClear}
          >
            <Trash2 size={13} /> Clear
          </button>
        </div>
      </aside>
    </div>
  );
}
