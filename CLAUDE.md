# Weave: Multiplayer Canvas with AI

Real-time collaborative infinite canvas. Several users edit one board live; edits survive offline/reconnect and converge; an AI action organizes selected sticky notes into a roadmap layout that the user previews and accepts.

Spec: @docs/PRD.md (source of truth). This file overrides docs/TASKS.md where they disagree (TASKS.md is outdated).

## CURRENT STATUS (update after every step)

DONE:
- Days 1-6: infinite SVG canvas (pan/zoom/grid), sticky/rectangle/ellipse/text objects, 4-corner resize with zoom compensation, duplicate, color, z-order, shortcuts, per-user undo/redo (one undo step per gesture)
- Real-time sync (Yjs + Hocuspocus), per-board docs, /board/:id routing, connection status
- Presence: cursors, selection highlights, avatar stack, per-tab identity
- Persistence (MongoDB) and offline (y-indexeddb): MongoDB persistence with debounced stores (2s), flush on graceful shutdown, onLoadDocument/onStoreDocument use 'boards' collection with _id, update Buffer, updatedAt
- Day-8: server/.env loads via dotenv, validates MONGODB_URI, exits with clear message if missing; check-connections script verifies MongoDB and LLM API; 60/60 tests pass, zero unhandled errors
- Removed Kanban "Roadmap" panel (out of scope), removed any join/leave toast code
- Drag/resize gestures end on pointerup, pointercancel, and window blur
- Added vite-env.d.ts for typed import.meta.env (no `as any`)
- check-connections.ts runs MongoDB and LLM checks independently; exits non-zero if either fails
- LLM is OpenAI-compatible via LLM_BASE_URL / LLM_API_KEY / LLM_MODEL (no Anthropic SDK, no ANTHROPIC_API_KEY anywhere)
- All cleanup tasks verified: typechecked, tests passed (60/60 tests, 10/10 server tests), git committed.
- Day-10: "Organize with AI" feature complete:
  - Server endpoint `POST /api/ai/organize` with input validation (zod, max 40 notes, ~8KB text), per-IP rate limiting (5 req/min), CORS from ALLOWED_ORIGINS
  - LLM client calls OpenAI-compatible `/chat/completions` with 30s timeout and low temperature
  - Tolerant JSON extraction (balanced JSON parsing handles thinking text and code fences)
  - Zod response validation with 1 retry on invalid output
  - Sanitization: drops unknown/duplicate note IDs, assigns unassigned notes to "Unsorted" column
  - Client UI: "Organize with AI" button (enabled with 2+ sticky notes), loading indicator, error handling
  - Ghost preview layer: SVG dashed bounding boxes and proposed positions rendered without touching Y.Doc
  - Accept/Discard: Accept writes in single Yjs transaction with local origin; single undo (Ctrl+Z) removes all AI changes (column titles + moved notes)
  - 30 new unit/integration tests with mocked LLM covering all edge cases (clean JSON, code fences, thinking text, retry on invalid, unknown IDs dropped, leftover notes to Unsorted, accept-as-one-undo)
  - All tests passing (40/40 server, 60/60 web), zero unhandled errors, both projects typecheck cleanly
  - Tagged `day-10-ai`
- AI timeouts & status codes fix:
  - Server (`server/src/ai.ts`, `server/src/index.ts`, `server/.env.example`): configurable `LLM_TIMEOUT_MS` (default 60000), `max_tokens: 1500`, JSON-only prompt + `<think>...</think>` stripping, retry once only on invalid model output (never on timeout/network/HTTP error), proper HTTP status codes (`504` timeout, `502` upstream HTTP error with status / network / invalid output, `429` rate limit, `400` invalid requests)
  - Web (`web/src/board/aiClient.ts`, `Board.tsx`, `Toolbar.tsx`): 90s AbortController timeout and `"AI is taking longer than usual..."` notice after 15s while waiting
  - Tests with mocked fetch: `server/src/__tests__/ai.test.ts` (36/36 pass; `persistence.test.ts` & `startup.test.ts` blocked by sandbox `EPERM` on `mongodb-memory-server`) and `web/src/board/__tests__/ai-organize.test.ts` (23/23 pass, 83/83 total web tests pass)
- AI layout, preview & remote sync fix:
  - Pure layout + fit-to-view (`web/src/board/organizeLayout.ts`): real note `w/h`, anchor to notes' bounding box top-left, column width = widest note + padding, titles above columns, `computeFitTransform` clamped to `[25%, 100%]`
  - Preview (`web/src/board/AIOrganizePreview.tsx`, `Canvas.tsx`, `Board.tsx`): renders in canvas coordinates under the Canvas transform, auto-fits viewport on preview, screen-fixed `AIOrganizeActionBar` overlay, `Escape` discards preview
  - Replace & remote sync (`web/src/board/aiClient.ts`, `doc.ts`, `types.ts`): AI titles marked `aiGenerated: true`, only `type === 'sticky'` sent to LLM, Accept deletes prior `aiGenerated` objects + moves notes + adds new titles in one `transactLocal`, `observeDeep` in `Board.subscribe` updates local & remote clients immediately
- Day-12 measured tests recorded in `docs/RESULTS.md`:
  - Convergence (`measured-convergence-offline.test.ts`): 3 real `Board`s + `HocuspocusProvider`s on in-process Hocuspocus server (localhost), 20/20 seeds passed (1,500 concurrent ops)
  - Offline (`measured-convergence-offline.test.ts`): 3 clients, 1 disconnected, concurrent edits on all 3, reconnected with 0 lost edits
  - Load (`measured-load.test.ts`): 5 clients, 1,000 objects, 240 WebSocket samples (localhost): p50 = 1.11 ms, p95 = 2.20 ms, encoded doc = 285.50 KB
  - AI Eval (`npm run eval:ai` -> `server/scripts/eval-ai.ts`): 20 sample boards (`auto:fast` at `http://127.0.0.1:31415/v1`): baseline 40.0% 1st-try / 50.0% total valid, p50 = 42,568 ms; post-fix (`ai.ts` tolerant parsing, tightened prompt, `temperature: 0`, retry error feedback, 3s pacing, 429 backoff): 50.0% 1st-try, 10.0% after-retry (60.0% total valid), 40.0% failed (`timeout=5`, `no_json_found=1`, `json_parse_error=1`, `empty_columns=1`), p50 = 24,963 ms, p95 = 76,034 ms
- AI multi-candidate extraction & length retry (`server/src/ai.ts`, `ai.test.ts`): collects all balanced JSON candidates and picks the last valid one, uses `<short title>`/`<note id>` placeholder example, retries `finish_reason: "length"` with `max_tokens: 2500` (48/48 `ai.test.ts` pass)
- Server DI refactor (`server/src/server.ts`, `main.ts`, `index.ts`, `startup.test.ts`): side-effect-free `index.ts` and `startServer(options)` with injected `storage`, `llm`, `allowedOrigins`, `logger`; `main.ts` handles dotenv, env validation, MongoDB storage, and `SIGINT`/`SIGTERM`; WebSockets accept `/` and `/websocket`, invalid `boardId` refused, `close()` flushes pending stores; `startup.test.ts` rewritten with in-memory fake (7/7 pass, no `.env` dependency)
- Groq 400/429 reliability & eval pacing (`server/src/ai.ts`, `server.ts`, `main.ts`, `scripts/eval-ai.ts`, `.env.example`, `Toolbar.tsx`): `LLM_MAX_TOKENS` (default 4000), optional `LLM_REASONING_EFFORT` (`low|medium|high`), upstream error body parsing + retry once with doubled `max_tokens` on 400 `json_validate_failed`/max-tokens, upstream 429 waits up to 10 s on `Retry-After`/`x-ratelimit-reset-*` and retries once or returns HTTP `503` + `Retry-After` header; `eval-ai.ts` adds `rate_limited` bucket, `EVAL_DELAY_MS` (default 8000 ms) + header pacing, and all-boards vs answered-boards valid rates
- Live-site UX & production stability fixes:
  - Canvas navigation (`web/src/canvas/Canvas.tsx`, `Toolbar.tsx`, `Board.tsx`): plain wheel / trackpad `deltaX`/`deltaY` pans; `Ctrl`/`Cmd`+wheel & touch pinch zoom toward cursor; `Space`+drag, Select empty-canvas drag, middle/right/`Shift`/`Alt` drag pan; zoom clamped `[0.1, 4.0]` (10%–400%); non-passive native `wheel`/`gesture*` listeners + `touchAction: 'none'` + `overscrollBehavior: 'none'` prevent browser scroll/pinch; Toolbar zoom in/out/reset controls (`navigation.test.ts` 7/7 pass)
  - Resize (`web/src/board/Board.tsx`, `objects/ResizeHandles.tsx`, `StickyNote.tsx`, `Rectangle.tsx`, `Ellipse.tsx`, `TextObject.tsx`): removed nested `useCallback` hooks inside `handleResizeStart` (broke React production builds), shared `<ResizeHandles>` rendered last (top z-order) with `12 / scale` constant >= 12px on-screen size, `onPointerDown` + `setPointerCapture`, and top-level `pointermove`/`pointerup` handlers across all 4 object types (`resize.test.ts` 3/3 pass)
  - Cold start & `/` routing (`web/src/board/coldStart.ts`, `provider.ts`, `App.tsx`, `App.css`, `Board.tsx`): `/` and `/board/new` redirect synchronously offline via `nanoid(21)`; polls `GET {VITE_API_URL}/health` (5 s timeout every 5 s), shows `"Waking up the server (can take up to a minute)"` for first 60 s on sleep/timeout, immediately shows `"The server rejected this website address (origin not allowed)."` on 403 or CORS/network error, shows `"Connected to the server, but the live connection failed"` when `/health` succeeds but WebSocket fails, with collapsible `Details` showing `VITE_API_URL`, `VITE_WS_URL`, and page origin (`cold-start.test.ts` 5/5 pass)
- Server `ALLOWED_ORIGINS` & WebSocket upgrade enforcement (`server/src/server.ts`, `main.ts`, `index.ts`, `origin.test.ts`): parses comma-separated origins (trims spaces, strips trailing slashes, ignores empties, drops bare `"*"`), matches whole-origin wildcards like `https://weave-*-myself-f31e.vercel.app`, enforces identical check on HTTP CORS and WebSocket upgrade (logging rejected origin + allowed list and returning 403)
- WebSocket attach, board ID validation, & close diagnostics (`web/src/board/provider.ts`, `boardId.ts`, `App.tsx`, `Board.tsx`, `coldStart.ts`, `server/src/server.ts`, `index.ts`): fixed `connectToServer` missing `providerInstance.attach()` when passing external `HocuspocusProviderWebsocket` (which caused client WebSockets to open without authenticating/syncing until server close); updated server board ID regex to `^[A-Za-z0-9_-]{8,64}$` with single-line refusal, upgrade, `onConnect`, `onDisconnect` (with `closeCode`), and `onLoadDocument` logging (`boardIdLength`, path, origin); client now generates 16-char lowercase alphanumeric IDs via `customAlphabet` (preserving legacy `-`/`_` boards), caps reconnect backoff `>= 2 s` (`2000–5000 ms`), and records `Last close: code ..., reason ...` in Details (`startup.test.ts`, `cold-start.test.ts`, `integration.test.ts`)
- Dark theme & toggle (`web/src/theme.ts`, `App.css`, `index.html`, `Toolbar.tsx`, `Board.tsx`, `Canvas.tsx`, `objects/*`, `RemoteCursor.tsx`, `AvatarStack.tsx`, `AIOrganizePreview.tsx`, `user.ts`): moved all colors to `:root` / `[data-theme="dark"]` CSS variables (`#121417` canvas, `#1b1e23` toolbar, subtle grid lines, `#e6e8eb`/`#9aa0a6` text, `color-scheme: dark`, `<meta name="theme-color">`, WCAG AA contrasts), inline pre-paint `index.html` script reading `"weave-theme"` or `prefers-color-scheme`, Toolbar sun/moon toggle, local-only (never stored in Y.Doc/awareness), adapted sticky notes & dark-mode light strokes/text (`theme.test.ts` 9/9 pass; fixed `StickyNote.tsx` inline editor preserving rect/header/shadow + opaque fill background + `--note-text` + `colorScheme: 'light'`, `TextObject.tsx` `--input-bg` + `--text-on-canvas`, placeholders, `::selection`, and color palette popover contrast/positioning)
- Sticky note & object drag duplication fix (`web/src/board/Board.tsx`, `web/src/canvas/Canvas.tsx`, `web/src/objects/{StickyNote,Rectangle,Ellipse,TextObject}.tsx`, `web/src/objects/__tests__/drag.test.ts`): suppressed trailing `<svg>` `click` after an object drag (`didDragRef`) or modifier-pan (`Alt`/`Ctrl`/`Meta`/`Shift`), wired `onPointerDown` + `onMouseDown` with `draggingId.current` re-entry guard, added `onPointerDownCapture` for Canvas pan modifiers, used `scaleRef.current` for stable drag listeners, and added `data-object-id` (`drag.test.ts` 4/4 pass)

IN PROGRESS / NEXT (in this order):
1. Deploy, README (with architecture diagram & RESULTS.md numbers), demo video
2. Automated MongoDB server-restart persistence test (outside sandbox / against real server process)

OUT OF SCOPE (do NOT build, do NOT suggest): join/leave toasts, connectors, multi-select, auth/login, board listing/dashboard, rich text, templates, export, comments, version history, new object types. If you think something is needed, ASK first.

## Stack

React 19 + TypeScript (strict) + Vite, SVG rendering | Yjs (Y.Doc is the source of truth) | y-indexeddb (offline) | Hocuspocus server (Node + TS) | MongoDB Atlas (Yjs binary updates) | OpenAI-compatible LLM API (server only) | Vitest | zod for validation.

## Architecture rules (never violate)

1. All board content lives in the Yjs doc: `objects` (Y.Map of nested Y.Maps per object) and `meta`. React renders FROM the doc; no parallel state copy.
2. Presence (cursor, selection, name, color) uses Yjs awareness only, never the doc, never stored.
3. Local-first: edits apply to the local doc immediately; never wait on the server to render.
4. Each client and the server hold their OWN copy of the doc and exchange updates (CRDT). Never describe it as a "shared instance".
5. Undo is per-user: UndoManager tracks only the local origin. Remote edits are never undone by me. One drag/resize gesture = one undo step.
6. Render order is deterministic: sort by zIndex, then by id.
7. Delete wins over a concurrent edit of the same object (PRD C6). Document it in the README.
8. AI never writes to the board directly: propose -> preview -> user accepts -> ONE transaction (one undo removes it all).

## AI feature spec (PRD 6.1)

- Server endpoint `POST /api/ai/organize`. Input: selected notes as compact JSON `[{id,type,text,x,y}]`. Limits: max 40 notes, ~8 KB text, per-IP rate limit (5/min).
- Calls an OpenAI-compatible LLM API from the server. Model from env `LLM_MODEL` (default `auto:smart`). Key from `LLM_API_KEY`, base URL from `LLM_BASE_URL` (never in the client, never committed). Uses standard `/chat/completions` endpoint.
- Prompt demands JSON only. Output validated with zod: `columns: [{title, noteIds[]}]`. Invalid -> retry once -> clear error. Unknown/duplicate note ids are dropped.
- Client: "Organize with AI" button (needs 2+ notes selected), loading/error states, ghost-object preview layer (NOT written to the doc), Accept / Discard.
- Accept moves existing notes into columns and adds column title text objects, in one transaction with the local origin.
- Tests mock the LLM client. Never call the real API in tests.

## Security and robustness (interview-relevant, do these)

- API keys only in server `.env`; `.env` gitignored; `.env.example` complete (MONGODB_URI, LLM_API_KEY, LLM_BASE_URL, LLM_MODEL, PORT, VITE_WS_URL, ALLOWED_ORIGINS).
- Validate every external input (AI request body, AI response, board id format). Board ids are unguessable (nanoid, 21 chars).
- Rate-limit AI; cap request size; cap WebSocket message size; limit objects per board (e.g. 5,000).
- Restrict CORS/WebSocket origins via env in production.
- Graceful shutdown: flush pending document stores to MongoDB before exit.
- Debounced persistence (do not write to Mongo on every keystroke).
- No secrets in logs or error messages.

## Testing and measured results (resume numbers must come from here)

Record real results in `docs/RESULTS.md` (date, machine, method, number). Required tests:
1. Convergence: 3 clients, random concurrent edits (seeded), identical final state.
2. Offline: disconnect one client, edit on all, reconnect, identical state and no lost edits.
3. Load: scripted clients (5+ editors) on one board with 1,000+ objects through a real Hocuspocus server; measure remote propagation latency (p50/p95) over real WebSocket, with many samples.
4. Persistence: restart the server, board restored from MongoDB.
5. AI: 20 sample boards with a mocked and a few real calls; report schema-valid rate.
Never write a number in README or resume that is not in RESULTS.md. In-process Yjs micro-benchmarks do not count as latency.

## Working rules (stop the drift)

- Do ONLY what the current prompt asks. Do not add features, toasts, panels or "improvements" on your own.
- Do not start dev servers or background processes. I run them myself.
- Run tests with `npx vitest run` (never watch mode). Zero "Unhandled Errors" is required: await `provider.destroy()` for every provider before `server.destroy()`. Do not call test errors "expected".
- Never mark something done without evidence. Reports must give: files changed, test names, pass/skip counts, git tags. Say clearly what is NOT done.
- Do not call something "AI" unless it calls a model.
- Commit after each step with conventional commits. Tags: day-6-editor, day-8-persistence, day-10-ai, day-12-tests, v1.0.
- After finishing, update the CURRENT STATUS section of this file.
- Keep files small, typed, no `any` (add `vite-env.d.ts` for `import.meta.env`). Move large UI out of utility files.

## Commands

```
cd server && npm run dev          # Hocuspocus + API (port 1234)
cd web && npm run dev             # Vite
cd web && npx vitest run          # tests (run once)
npm run typecheck                 # tsc --noEmit
```

## Repo layout

```
weave/
  CLAUDE.md  README.md
  docs/PRD.md  docs/TASKS.md (outdated)  docs/RESULTS.md
  web/src/{board,canvas,objects,toolbar}/
  server/src/index.ts
```
