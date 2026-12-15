#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", "dist", ".git", "artifacts"]);
const IGNORE_FILES = new Set(["package-lock.json", "scan-secrets.mjs"]);

const DENY_PATTERNS = [
  { name: "OpenAI/Anthropic/Sk key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: "GitHub PAT", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: "Private key block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Tailscale internal host", regex: /\.ts\.net\b/i },
  { name: "Hardcoded local key query", regex: /\?key=(?!\[REDACTED\]|abc123456789xyz)[A-Za-z0-9._~-]{12,}/ },
  { name: "Real personal email", regex: /[A-Za-z0-9._%+-]+@(?!example\.com\b|fleet\.example\b|users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      if (IGNORE_FILES.has(entry.name)) continue;
      if (/\.(png|jpg|jpeg|webp|gif|ico|woff2?)$/i.test(entry.name)) continue;
      const content = fs.readFileSync(full, "utf8");
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const pat of DENY_PATTERNS) {
          if (pat.regex.test(line)) {
            findings.push({
              file: path.relative(ROOT, full),
              line: idx + 1,
              rule: pat.name,
            });
          }
        }
      });
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error("SECRET/PRIVACY SCAN FAILED:");
  for (const f of findings) {
    console.error(`  - ${f.file}:${f.line} [${f.rule}]`);
  }
  process.exit(1);
}

console.log("SECRET/PRIVACY SCAN PASSED: 0 hits across repository.");
