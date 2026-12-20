/**
 * AI Evaluation Script (NOT part of Vitest)
 * Runs 20 deterministic sample boards (8-25 notes each) against the configured LLM_* env vars.
 * Usage: npm run eval:ai
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import "dotenv/config";
import {
  callLLMDetailed,
  diagnoseAndCleanResponse,
  getLlmMaxTokens,
  LLMNetworkError,
  LLMTimeoutError,
  LLMUpstreamStatusError,
  type FailureBucket,
  type OrganizeRequest,
} from "../src/ai.js";

interface SampleBoard {
  name: string;
  notes: OrganizeRequest["notes"];
}

const BOARD_TOPICS: Array<{ name: string; items: string[] }> = [
  {
    name: "Product Roadmap Q1",
    items: [
      "Add SSO login",
      "Improve onboarding checklist",
      "Dark mode support",
      "Export board to PNG",
      "Fix WebSocket reconnect lag",
      "Mobile responsive toolbar",
      "Keyboard shortcuts modal",
      "Analytics funnel tracking",
    ],
  },
  {
    name: "Sprint 14 Retrospective",
    items: [
      "CI build time doubled",
      "Great pair programming on CRDTs",
      "Need clearer PR review SLA",
      "Test coverage improved on AI endpoint",
      "Staging deploy docs outdated",
      "Faster standup kept focus",
      "Flaky E2E timeout on Tuesday",
      "Automate database seed script",
      "Celebrate zero prod incidents",
    ],
  },
  {
    name: "Bug Triage Queue",
    items: [
      "Crash on empty sticky note paste",
      "Cursor label clips at zoom 25%",
      "Duplicate shortcut triggers browser bookmark",
      "MongoDB reconnect backoff too short",
      "Text box loses focus on Safari",
      "Rate limit header missing on 429",
      "Typo in empty state banner",
      "Memory leak on board switch",
      "Grid lines flicker on fractional zoom",
      "Undo skips newly created rectangle",
    ],
  },
  {
    name: "Launch Marketing Plan",
    items: [
      "Write launch blog post",
      "Record 90s demo video",
      "Design Product Hunt thumbnail",
      "Prepare Twitter/X thread",
      "Email beta waitlist users",
      "Update landing page hero copy",
      "Publish technical architecture diagram",
      "Create interactive demo board",
      "Coordinate Discord AMA",
      "Set up UTM campaign links",
      "Draft Hacker News Show HN post",
    ],
  },
  {
    name: "API Redesign",
    items: [
      "Standardize error JSON envelope",
      "Add OpenAPI 3.1 schema",
      "Version endpoints under /api/v1",
      "Implement request ID tracing",
      "Add Zod validation middleware",
      "Rate limit per API key",
      "Deprecate legacy query params",
      "Write migration guide for SDK",
      "Add ETag caching on GET",
      "Support gzip response compression",
      "Document webhook retry policy",
      "Benchmark p99 serialization overhead",
    ],
  },
  {
    name: "UX Research Insights",
    items: [
      "Users struggle to find pan shortcut",
      "Preview modal blocks view of notes",
      "Need visual indicator when offline",
      "Color picker hard to spot on white",
      "Users expect Escape to cancel",
      "Double-click to edit feels natural",
      "Zoom reset button requested",
      "New users unsure what AI button does",
      "Avatar tooltips helpful for identification",
      "Sticky notes overlap when duplicated twice",
      "Selection halo too subtle on yellow notes",
      "Undo confirmation not needed",
      "Loading state needs slow-wait feedback",
    ],
  },
  {
    name: "Security Hardening",
    items: [
      "Restrict CORS to production domain",
      "Validate boardId format with regex",
      "Cap WebSocket payload at 1 MB",
      "Enforce max 5000 objects per board",
      "Rotate MongoDB credentials",
      "Strip stack traces from 500 responses",
      "Audit npm dependencies",
      "Add Content-Security-Policy header",
      "Ensure API keys never reach client bundle",
      "Rate limit AI endpoint by IP",
      "Sanitize exported filenames",
      "Add HSTS header behind proxy",
      "Log auth failures without PII",
      "Timeout idle WebSocket connections",
    ],
  },
  {
    name: "Infrastructure Migration",
    items: [
      "Provision Fly.io app in iad region",
      "Configure health check /health",
      "Set up MongoDB Atlas M10 cluster",
      "Enable Atlas automated backups",
      "Deploy frontend to Vercel",
      "Configure custom WebSocket domain",
      "Add TLS termination check",
      "Test graceful SIGTERM drain",
      "Set production env vars in secrets",
      "Verify zero-downtime rolling deploy",
      "Configure UptimeRobot monitor",
      "Add structured JSON logging",
      "Test cold start latency",
      "Document rollback procedure",
      "Run load test against staging",
    ],
  },
  {
    name: "Design System Tokens",
    items: [
      "Define primary teal palette",
      "Standardize 4px spacing scale",
      "Pick serif font for sticky notes",
      "Set sans-serif UI font stack",
      "Create elevation shadow tokens",
      "Unify button border radii",
      "Define error red and warning amber",
      "Build focus-visible ring style",
      "Standardize icon stroke width 2px",
      "Document z-index layering scale",
      "Add disabled state opacity token",
      "Define canvas grid line colors",
      "Audit contrast ratios for WCAG AA",
      "Create badge pill styles",
      "Align toolbar button padding",
      "Document motion duration tokens",
    ],
  },
  {
    name: "Observability & Alerts",
    items: [
      "Track WebSocket active connections",
      "Measure Y.Doc update broadcast latency",
      "Alert when MongoDB store fails",
      "Log AI endpoint upstream status codes",
      "Track AI schema validation retry rate",
      "Monitor Node heap usage",
      "Add slow query logging > 200ms",
      "Alert on 5xx spike > 2%",
      "Dashboard for board sizes",
      "Track daily active boards",
      "Measure IndexedDB hydrate time",
      "Correlate client errors with release",
      "Add synthetic WebSocket ping probe",
      "Set alert routing to Slack",
      "Track LLM timeout rate",
      "Monitor CPU utilization",
      "Retain logs for 30 days",
    ],
  },
  {
    name: "Developer Experience",
    items: [
      "Add root typecheck script",
      "Provide complete .env.example",
      "Add check-connections script",
      "Improve Vitest startup speed",
      "Document Yjs nested map pattern",
      "Add pre-commit lint hook",
      "Create board inspection CLI",
      "Standardize Prettier formatting",
      "Add CONTRIBUTING.md setup guide",
      "Provide Docker Compose for local Mongo",
      "Add seed script for demo boards",
      "Document CRDT conflict semantics",
      "Add VS Code launch config",
      "Auto-restart server on tsx watch",
      "Ensure zero unhandled test rejections",
      "Add test helper for Hocuspocus cleanup",
      "Clarify PRD vs TASKS scope",
      "Add architecture diagram source file",
    ],
  },
  {
    name: "Mobile & Tablet Support",
    items: [
      "Improve two-finger pinch zoom",
      "Support single-finger canvas pan",
      "Increase resize handle touch targets",
      "Prevent browser pull-to-refresh",
      "Collapse toolbar labels on narrow screens",
      "Keep AI action bar above keyboard",
      "Fix double-tap zoom conflict",
      "Make name modal fit 320px width",
      "Test iOS Safari WebSocket resume",
      "Test Android Chrome IndexedDB quota",
      "Add responsive status bar wrapping",
      "Debounce touchmove pointer updates",
      "Hide remote hover tooltips on touch",
      "Test virtual keyboard viewport resize",
      "Support long-press context action",
      "Optimize SVG filter performance on mobile",
      "Add viewport meta tag check",
      "Ensure buttons meet 44px min height",
      "Test portrait/landscape orientation switch",
    ],
  },
  {
    name: "Customer Onboarding Flow",
    items: [
      "Show display name modal once",
      "Prefill name across tabs",
      "Create unique board URL on /",
      "Add Copy Share Link button",
      "Show sample board for first-time visitor",
      "Display subtle tool shortcut hints",
      "Highlight double-click to edit",
      "Explain Organize with AI tooltip",
      "Show clear Connected/Offline badge",
      "Handle server cold-start gracefully",
      "Add keyboard shortcut cheat sheet",
      "Auto-select newly created sticky",
      "Preserve viewport center on zoom",
      "Show collaborator avatars cleanly",
      "Reduce initial bundle JS size",
      "Add helpful error if board corrupt",
      "Prompt retry on AI timeout",
      "Keep Discard obvious via Escape",
      "Show undo hint after AI Accept",
      "Celebrate first multi-user edit",
    ],
  },
  {
    name: "Performance Optimization",
    items: [
      "Memoize sortedObjects list",
      "Throttle awareness cursor to 25 Hz",
      "Batch drag updates via requestAnimationFrame",
      "Use single Yjs transaction per drag",
      "Debounce MongoDB saves to 2s",
      "Avoid full re-render on cursor move",
      "Cull off-screen SVG nodes at scale",
      "Keep AI prompt payload compact",
      "Cap AI request to 40 notes / 8KB",
      "Set LLM max_tokens to 1500",
      "Compress WebSocket frames (permessage-deflate)",
      "Avoid BSON Binary copy pitfalls",
      "Benchmark 1000-object Y.Doc size",
      "Profile React commit duration",
      "Lazy-load preview components",
      "Avoid inline object churn in Canvas",
      "Use CSS transform for pan/zoom",
      "Preconnect to API origin",
      "Verify Yjs GC enabled on docs",
      "Pool MongoDB client connections",
      "Measure p95 remote sync latency",
    ],
  },
  {
    name: "Team Collaboration Features",
    items: [
      "Show live remote cursors with names",
      "Highlight objects selected by others",
      "Assign consistent color per tab",
      "Render avatar stack with overflow count",
      "Ensure per-user undo isolation",
      "Sync z-index deterministically",
      "Support concurrent field-level edits",
      "Resolve delete vs edit predictably",
      "Sync AI preview accept in one transaction",
      "Allow single Ctrl+Z of AI layout",
      "Clear awareness on tab close",
      "Show last synced timestamp",
      "Provide manual Sync button on pending",
      "Prevent overwriting corrupt boards",
      "Isolate board state per boardId",
      "Support anonymous collaboration",
      "Keep awareness ephemeral (not in Mongo)",
      "Propagate color changes immediately",
      "Sync text edits on blur/Enter",
      "Keep drag smooth with remote edits",
      "Auto-reconnect WebSocket after drop",
      "Merge IndexedDB state on reconnect",
    ],
  },
  {
    name: "Testing & QA Plan",
    items: [
      "Unit test Board CRUD operations",
      "Unit test gesture undo batching",
      "Test 3-client 20-seed convergence",
      "Test offline edit & reconnect merge",
      "Load test 5 clients and 1000 objects",
      "Measure real WebSocket p50/p95 latency",
      "Test MongoDB BSON Binary roundtrip",
      "Test corrupt board protection",
      "Test graceful shutdown flush",
      "Test server startup smoke check",
      "Test AI JSON extraction with code fences",
      "Test AI <think> block stripping",
      "Test AI retry on invalid output",
      "Test AI 504 timeout without retry",
      "Test AI 502 upstream status handling",
      "Test AI 429 rate limiting",
      "Test AI 400 validation boundaries",
      "Test web 90s abort & 15s notice",
      "Test pure AI layout non-overlap",
      "Test double-Organize replace & undo",
      "Test observeDeep remote updates",
      "Run 20-board live LLM evaluation",
      "Verify zero unhandled errors in Vitest",
    ],
  },
  {
    name: "Documentation & Portfolio",
    items: [
      "Write concise README overview",
      "Add Excalidraw architecture diagram",
      "Document Y.Doc vs Awareness split",
      "Explain nested Y.Map trade-offs",
      "Document delete-wins conflict rule",
      "Write 4 Hard Problems Solved stories",
      "Populate measured numbers from RESULTS.md",
      "Record 90s multi-window demo video",
      "Publish live Vercel + Fly.io links",
      "Verify no unverified claims in README",
      "Document env vars in .env.example",
      "Include local quickstart commands",
      "List honest MVP limitations",
      "Add resume bullets backed by metrics",
      "Tag v1.0 release in git",
      "Check all links in README work",
      "Add license file",
      "Clean up temporary debug scripts",
      "Verify gitignore excludes .env",
      "Review PR diffs for code quality",
      "Add screenshots of AI preview",
      "Explain AI human-in-the-loop safety",
      "Document fallback Unsorted column",
      "Explain single-transaction AI undo",
    ],
  },
  {
    name: "Tech Debt Backlog",
    items: [
      "Move Roadmap.tsx references check",
      "Sync StickyNote color prop on remote change",
      "Move resize listeners out of nested useCallback",
      "Wire Toolbar Undo/Redo buttons to callbacks",
      "Use 21-char nanoid for /board/new",
      "Implement Space+drag pan in Canvas",
      "Enforce 5000 object cap server-side",
      "Cap WebSocket maxPayload size",
      "Validate boardId chars on server connect",
      "Extract shared test cleanup helper",
      "Use nested Y.Map in legacy sync.test.ts",
      "Import real server module in persistence test",
      "Add Redis pub/sub design note",
      "Evaluate Y.Text for character merge",
      "Consider canvas/WebGL threshold > 5k objects",
      "Add multi-select marquee design doc",
      "Add connector routing stretch spec",
      "Audit unused CSS rules in App.css",
      "Remove debug console logs in server",
      "Standardize error toast/banner styling",
      "Add aria-labels to resize handles",
      "Replace any types in doc.ts",
      "Use strict tsconfig flags everywhere",
      "Verify ESM imports end in .js in server",
      "Add CI GitHub Actions workflow",
    ],
  },
  {
    name: "AI Prompt & Reliability",
    items: [
      "Keep prompt compact JSON",
      "Set temperature 0.1 for determinism",
      "Cap max_tokens to 1500",
      "Demand JSON only without reasoning",
      "Strip <think> blocks case-insensitively",
      "Extract balanced braces outside fences",
      "Validate output strictly with Zod",
      "Drop hallucinated note IDs",
      "Deduplicate repeated note IDs",
      "Place omitted notes in Unsorted",
      "Retry once only on invalid output",
      "Return 504 on timeout without retry",
      "Return 502 with upstream HTTP code",
      "Never leak LLM_API_KEY in errors",
      "Rate limit 5 req/min per IP",
    ],
  },
  {
    name: "Workshop Brainstorm",
    items: [
      "Define workshop goals",
      "List key user pain points",
      "Sketch 3 rapid prototypes",
      "Vote on top 2 ideas",
      "Assign prototype owners",
      "Schedule user testing Friday",
      "Gather benchmark competitors",
      "Identify biggest technical risk",
      "Agree on MVP cutline",
      "Book demo review with stakeholders",
    ],
  },
];

function buildSampleBoards(): SampleBoard[] {
  return BOARD_TOPICS.map((topic, boardIndex) => ({
    name: topic.name,
    notes: topic.items.map((text, noteIndex) => ({
      id: `b${boardIndex + 1}-n${noteIndex + 1}`,
      type: "sticky",
      text,
      x: 100 + (noteIndex % 5) * 240,
      y: 100 + Math.floor(noteIndex / 5) * 180,
    })),
  }));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function appendResults(lines: string[]): void {
  const resultsPath = path.resolve(process.cwd(), "..", "docs", "RESULTS.md");
  const dateStr = new Date().toISOString().slice(0, 10);
  const heading = `## AI Evaluation - Post-Fix & Failure Buckets (${dateStr})`;
  const cpu = os.cpus()[0]?.model?.trim() || "Unknown CPU";

  const section = [
    heading,
    `- Machine: ${cpu} | Node ${process.version}`,
    ...lines,
  ].join("\n");

  const existing = fs.existsSync(resultsPath)
    ? fs.readFileSync(resultsPath, "utf8")
    : "";

  const separator =
    existing.length === 0
      ? ""
      : existing.endsWith("\n\n")
        ? ""
        : existing.endsWith("\n")
          ? "\n"
          : "\n\n";

  fs.writeFileSync(resultsPath, `${existing}${separator}${section}\n`, "utf8");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface FailureRecord {
  boardIndex: number;
  boardName: string;
  noteCount: number;
  bucket: FailureBucket;
  reason: string;
  zodPath?: string;
  upstreamStatus?: number;
  upstreamCode?: string;
  upstreamMessage?: string;
  replyPreview: string;
}

const ALL_BUCKETS: FailureBucket[] = [
  "timeout",
  "rate_limited",
  "upstream_error_status",
  "network_error",
  "empty_response",
  "no_json_found",
  "json_parse_error",
  "schema_error",
  "empty_columns",
];

function getEvalDelayMs(): number {
  const raw = process.env.EVAL_DELAY_MS;
  if (!raw) return 8_000;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 8_000;
}

async function main(): Promise<void> {
  const boards = buildSampleBoards();
  const baseUrl = process.env.LLM_BASE_URL || "http://localhost:31415/v1";
  const model = process.env.EVAL_MODEL || process.env.LLM_MODEL || "auto:smart";
  const isLocalhost =
    baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1");
  const interBoardDelayMs = getEvalDelayMs();
  const maxRateLimitBackoffMs = 10_000;

  console.log("=== Weave AI Evaluation (20 deterministic boards) ===");
  console.log(
    `Endpoint: ${baseUrl} | Model: ${model} | Delay: ${interBoardDelayMs} ms`,
  );

  let firstTryValid = 0;
  let afterRetryValid = 0;
  let failed = 0;
  const latenciesMs: number[] = [];
  const bucketCounts = new Map<FailureBucket, number>();
  ALL_BUCKETS.forEach((b) => bucketCounts.set(b, 0));
  const failureRecords: FailureRecord[] = [];

  for (let i = 0; i < boards.length; i++) {
    const board = boards[i];
    const validIds = new Set(board.notes.map((n) => n.id));
    const t0 = performance.now();

    let status: "first-try" | "after-retry" | "failed" = "failed";
    let detail = "";
    let lastBucket: FailureBucket = "empty_response";
    let lastZodPath: string | undefined;
    let lastUpstreamStatus: number | undefined;
    let lastUpstreamCode: string | undefined;
    let lastUpstreamMessage: string | undefined;
    let lastRawReply = "";
    let retryFeedback: string | undefined;
    let rateLimitRetried = false;
    let outputRetries = 0;
    let nextMaxTokens = getLlmMaxTokens();
    let headerWaitSeconds = 0;

    for (let call = 0; call < 3; call++) {
      try {
        const res = await callLLMDetailed(board.notes, {
          model,
          retryError: retryFeedback,
          maxTokens: nextMaxTokens,
        });
        if (res.rateLimitResetSeconds !== undefined) {
          headerWaitSeconds = Math.max(headerWaitSeconds, res.rateLimitResetSeconds);
        }
        lastRawReply = res.content || "";

        if (res.finishReason === "length") {
          lastBucket = "json_parse_error";
          detail = "finish_reason=length";
          if (outputRetries < 1) {
            outputRetries++;
            nextMaxTokens *= 2;
            retryFeedback =
              "Response was cut off at max_tokens (finish_reason=length). Keep output concise.";
            continue;
          }
          break;
        }

        const diagnosed = diagnoseAndCleanResponse(lastRawReply, validIds);
        if (diagnosed.ok) {
          status = outputRetries === 0 ? "first-try" : "after-retry";
          detail = `${diagnosed.data.columns.length} cols`;
          break;
        }
        lastBucket = diagnosed.bucket;
        lastZodPath = diagnosed.zodPath;
        detail = diagnosed.reason;
        retryFeedback = diagnosed.reason;

        if (outputRetries < 1) {
          outputRetries++;
          continue;
        }
        break;
      } catch (err) {
        if (err instanceof LLMUpstreamStatusError) {
          const waitSec = err.retryAfterSeconds ?? err.rateLimitResetSeconds;
          if (waitSec !== undefined) {
            headerWaitSeconds = Math.max(headerWaitSeconds, waitSec);
          }

          if (err.upstreamStatus === 429) {
            if (!rateLimitRetried) {
              rateLimitRetried = true;
              const backoffMs = Math.min(
                maxRateLimitBackoffMs,
                Math.max(0, (waitSec ?? 5) * 1000),
              );
              console.log(
                `  [429 rate-limit] waiting ${backoffMs} ms (header=${waitSec ?? "none"}s) and retrying board ${i + 1}...`,
              );
              if (backoffMs > 0) await sleep(backoffMs);
              continue;
            }
            lastBucket = "rate_limited";
            lastUpstreamStatus = 429;
            lastUpstreamCode = err.upstreamCode;
            lastUpstreamMessage = err.upstreamMessage;
            detail = err.message;
            break;
          }

          const isToken400 =
            err.upstreamStatus === 400 &&
            /json_validate_failed|max completion tokens reached|max_tokens/i.test(
              `${err.upstreamCode ?? ""} ${err.upstreamMessage ?? ""}`,
            );
          if (isToken400 && outputRetries < 1) {
            outputRetries++;
            nextMaxTokens *= 2;
            retryFeedback =
              "Previous request hit output JSON/token limit. Keep JSON compact and valid.";
            continue;
          }

          lastBucket = "upstream_error_status";
          lastUpstreamStatus = err.upstreamStatus;
          lastUpstreamCode = err.upstreamCode;
          lastUpstreamMessage = err.upstreamMessage;
          detail = err.message;
          break;
        }

        if (err instanceof LLMTimeoutError) {
          lastBucket = "timeout";
        } else if (err instanceof LLMNetworkError) {
          lastBucket = "network_error";
        } else {
          lastBucket = "network_error";
        }
        detail = err instanceof Error ? err.message : "unknown error";
        break;
      }
    }

    const elapsed = performance.now() - t0;
    latenciesMs.push(elapsed);

    if (status === "first-try") {
      firstTryValid++;
    } else if (status === "after-retry") {
      afterRetryValid++;
    } else {
      failed++;
      bucketCounts.set(lastBucket, (bucketCounts.get(lastBucket) ?? 0) + 1);
      failureRecords.push({
        boardIndex: i + 1,
        boardName: board.name,
        noteCount: board.notes.length,
        bucket: lastBucket,
        reason: detail,
        ...(lastZodPath ? { zodPath: lastZodPath } : {}),
        ...(lastUpstreamStatus !== undefined ? { upstreamStatus: lastUpstreamStatus } : {}),
        ...(lastUpstreamCode ? { upstreamCode: lastUpstreamCode } : {}),
        ...(lastUpstreamMessage ? { upstreamMessage: lastUpstreamMessage } : {}),
        replyPreview: lastRawReply.slice(0, 500),
      });
    }

    console.log(
      `[${String(i + 1).padStart(2, "0")}/20] ${board.name} (${board.notes.length} notes): ${status.toUpperCase()} in ${elapsed.toFixed(0)} ms (${status === "failed" ? `${lastBucket}: ${detail}` : detail})`,
    );

    if (i < boards.length - 1) {
      const paceMs = Math.max(
        interBoardDelayMs,
        Math.min(maxRateLimitBackoffMs, Math.ceil(headerWaitSeconds * 1000)),
      );
      if (paceMs > 0) {
        await sleep(paceMs);
      }
    }
  }

  const total = boards.length;
  const totalValid = firstTryValid + afterRetryValid;
  const rateLimitedCount = bucketCounts.get("rate_limited") ?? 0;
  const noAnswerCount =
    rateLimitedCount +
    (bucketCounts.get("timeout") ?? 0) +
    (bucketCounts.get("network_error") ?? 0);
  const answeredBoards = Math.max(0, total - noAnswerCount);

  const validFirstTryPct = (firstTryValid / total) * 100;
  const validAfterRetryPct = (afterRetryValid / total) * 100;
  const totalValidAllPct = (totalValid / total) * 100;
  const totalValidAnsweredPct =
    answeredBoards > 0 ? (totalValid / answeredBoards) * 100 : 0;
  const failedPct = (failed / total) * 100;

  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.5);
  const p95 = percentile(sorted, 0.95);

  console.log("\n=== Summary ===");
  console.log(
    `Valid 1st try: ${firstTryValid}/${total} (${validFirstTryPct.toFixed(1)}%)`,
  );
  console.log(
    `Valid after retry: ${afterRetryValid}/${total} (${validAfterRetryPct.toFixed(1)}%)`,
  );
  console.log(
    `Valid rate (all boards): ${totalValid}/${total} (${totalValidAllPct.toFixed(1)}%)`,
  );
  console.log(
    `Valid rate (answered boards): ${totalValid}/${answeredBoards} (${totalValidAnsweredPct.toFixed(1)}%)`,
  );
  console.log(`Failed: ${failed}/${total} (${failedPct.toFixed(1)}%)`);
  console.log(`Latency: p50 = ${p50.toFixed(0)} ms | p95 = ${p95.toFixed(0)} ms`);

  console.log("\n=== Failure Buckets ===");
  console.log("Bucket                  | Count | % of boards");
  console.log("------------------------+-------+------------");
  for (const bucket of ALL_BUCKETS) {
    const count = bucketCounts.get(bucket) ?? 0;
    const pct = ((count / total) * 100).toFixed(1);
    console.log(`${bucket.padEnd(23)} | ${String(count).padStart(5)} | ${pct.padStart(9)}%`);
  }

  const failuresPath = path.resolve(process.cwd(), "eval-failures.json");
  fs.writeFileSync(
    failuresPath,
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        model,
        endpoint: baseUrl,
        totalBoards: total,
        answeredBoards,
        failedBoards: failed,
        buckets: Object.fromEntries(bucketCounts),
        failures: failureRecords,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`\nSaved ${failureRecords.length} failure records to ${failuresPath}`);

  if (failed === total) {
    console.error(
      "\nAll 20 boards failed (LLM endpoint unreachable or errored); skipping docs/RESULTS.md update.",
    );
    process.exit(1);
  }

  const nonZeroBuckets = ALL_BUCKETS
    .map((b) => `${b}=${bucketCounts.get(b) ?? 0}`)
    .filter((entry) => !entry.endsWith("=0"))
    .join(", ");

  appendResults([
    `- Method: 20 deterministic sample boards (8–25 sticky notes each, ${interBoardDelayMs} ms pacing + header backoff) calling \`${model}\` at \`${baseUrl}\` (${isLocalhost ? "localhost proxy/gateway" : "remote API"}); latency measured from localhost client`,
    `- Valid 1st try: ${firstTryValid}/${total} (${validFirstTryPct.toFixed(1)}%) | Valid after retry: ${afterRetryValid}/${total} (${validAfterRetryPct.toFixed(1)}%)`,
    `- Valid rate (all boards): ${totalValid}/${total} (${totalValidAllPct.toFixed(1)}%) | Valid rate (answered boards): ${totalValid}/${answeredBoards} (${totalValidAnsweredPct.toFixed(1)}%) | Failed: ${failed}/${total} (${failedPct.toFixed(1)}%)`,
    `- Latency: p50 = ${p50.toFixed(0)} ms | p95 = ${p95.toFixed(0)} ms`,
    `- Failure buckets: ${nonZeroBuckets || "none (0 failures)"}`,
  ]);
}

main().catch((err) => {
  console.error("eval:ai unexpected error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
