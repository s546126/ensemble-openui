#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/opt/google/chrome/chrome",
].filter(Boolean);

const executablePath = BROWSER_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!executablePath) {
  console.error("No Chromium or Chrome binary found for Playwright.");
  process.exit(1);
}

const PORT = 5188;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ARTIFACTS_DIR = path.join(process.cwd(), "artifacts");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

async function assertNoPageOverflow(page, label) {
  const delta = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (delta > 1) {
    throw new Error(`${label} horizontal overflow ${delta}px`);
  }
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

const server = spawn(process.execPath, ["./node_modules/vite/bin/vite.js", "--port", String(PORT), "--strictPort"], {
  cwd: process.cwd(),
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, ENSEMBLE_LIVE: "0" },
});

const consoleErrors = [];
const pageErrors = [];

try {
  await waitForServer(BASE_URL);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(BASE_URL, { waitUntil: "networkidle" });

  // S1: Blocker Triage
  await page.waitForSelector('[data-testid="triage-queue"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="badge-unsafe"]');
  await page.waitForSelector('[data-testid="badge-safe"]');
  const sseBeforeS1 = Number(await page.textContent('[data-testid="sse-pulse-count"]'));

  await page.click('[data-testid="btn-allow-sess:muse:unit-test-gate"]');
  await page.waitForFunction(
    (prev) =>
      Number(document.querySelector('[data-testid="sse-pulse-count"]')?.textContent || "0") > prev,
    sseBeforeS1,
  );
  await page.waitForSelector('[data-testid="blocker-card-sess:muse:unit-test-gate"][data-phase="approved"]');
  await page.waitForSelector('[data-testid="stamp-approved"]');
  await page.waitForSelector('[data-testid="approval-audit"]');
  await assertNoPageOverflow(page, "desktop S1");
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "s1-triage.png"), fullPage: false });

  await page.click('[data-testid="btn-deny-sess:claude_duet:release-push"]');
  await page.waitForSelector('[data-testid="blocker-card-sess:claude_duet:release-push"][data-phase="denied"]');
  await page.waitForSelector('[data-testid="stamp-denied"]');
  await page.click('[data-testid="btn-undo-sess:claude_duet:release-push"]');
  await page.waitForSelector('[data-testid="btn-allow-sess:claude_duet:release-push"]');
  await page.waitForSelector('[data-testid="blocker-card-sess:claude_duet:release-push"][data-phase="pending"]');

  const tourStep = await page.getAttribute('[data-testid="demo-tour"]', "data-step");
  if (tourStep !== "1") throw new Error(`Expected judge tour on step 1, got ${tourStep}`);
  await page.click('[data-testid="btn-tour-next"]');
  await page.waitForSelector('[data-testid="verdict-matrix"]', { timeout: 10000 });
  await page.click('[data-testid="tab-s1_triage"]');
  await page.waitForSelector('[data-testid="triage-queue"]', { timeout: 10000 });
  console.log("E2E S1 PASSED: Safe card Allow -> RPC -> SSE -> in-place update");

  // S2: Verdict Matrix
  await page.click('[data-testid="tab-s2_verdict"]');
  await page.waitForSelector('[data-testid="verdict-matrix"]', { timeout: 10000 });
  const sseBeforeS2 = Number(await page.textContent('[data-testid="sse-pulse-count"]'));

  await page.click('[data-testid="btn-adopt-sess:gemini_tasks:verdict-sse"]');
  await page.waitForFunction(
    (prev) =>
      Number(document.querySelector('[data-testid="sse-pulse-count"]')?.textContent || "0") > prev,
    sseBeforeS2,
  );
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "s2-verdict.png"), fullPage: false });
  console.log("E2E S2 PASSED: VerdictMatrix Adopt Winner -> RPC -> SSE -> in-place update");

  // S3: Quota Preflight & Dispatch Planner
  await page.click('[data-testid="tab-s3_dispatch"]');
  await page.waitForSelector('[data-testid="dispatch-planner"]', { timeout: 10000 });
  const groqEligible = await page.getAttribute('[data-testid="dispatch-row-groq"]', "data-eligible");
  const dotsEligible = await page.getAttribute('[data-testid="dispatch-row-dots"]', "data-eligible");
  if (groqEligible !== "false" || dotsEligible !== "false") {
    throw new Error(`Expected groq/dots ineligible, got groq=${groqEligible}, dots=${dotsEligible}`);
  }
  const sseBeforeS3 = Number(await page.textContent('[data-testid="sse-pulse-count"]'));
  await page.click('[data-testid="btn-dispatch-confirm"]');
  await page.waitForFunction(
    (prev) =>
      Number(document.querySelector('[data-testid="sse-pulse-count"]')?.textContent || "0") > prev,
    sseBeforeS3,
  );
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "s3-dispatch.png"), fullPage: false });
  console.log("E2E S3 PASSED: DispatchPlanner preflight greyout + Confirm Dispatch -> SSE");

  // S4: Circuit Breaker & Auto-Revoke Lease
  await page.click('[data-testid="tab-s4_breaker"]');
  await page.waitForSelector('[data-testid="breaker-panel-groq"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="lease-ledger"]');
  const sseBeforeS4 = Number(await page.textContent('[data-testid="sse-pulse-count"]'));

  await page.click('[data-testid="btn-pause-groq"]');
  await page.waitForFunction(
    (prev) =>
      Number(document.querySelector('[data-testid="sse-pulse-count"]')?.textContent || "0") > prev,
    sseBeforeS4,
  );

  // Downgrade gemini_tasks from follow -> read to trigger auto-revoke of FollowLease
  await page.click('[data-testid="gate-step-gemini_tasks-read"]');
  await page.waitForSelector('[data-testid="lease-ledger-empty"]', { timeout: 5000 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "s4-breaker.png"), fullPage: false });
  console.log("E2E S4 PASSED: Breaker pause + GateDial downgrade auto-revoked FollowLease in-place");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await assertNoPageOverflow(page, "mobile S4");
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "mobile-s4.png"), fullPage: false });
  await page.click('[data-testid="tab-s1_triage"]');
  await page.waitForSelector('[data-testid="triage-queue"]', { timeout: 10000 });
  await assertNoPageOverflow(page, "mobile S1");
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, "mobile-s1.png"), fullPage: false });
  console.log("E2E VIEWPORT PASSED: desktop and mobile have no page overflow");

  await browser.close();

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    console.error("Console errors:", consoleErrors);
    console.error("Page errors:", pageErrors);
    process.exit(1);
  }

  console.log("ALL PLAYWRIGHT E2E CHECKS PASSED WITH 0 CONSOLE ERRORS.");
} finally {
  server.kill("SIGTERM");
}
process.exit(0);
