# PRD: Multiplayer Canvas with AI (Weave)

**Status:** v1.1 (amended during build)  
**Goal:** a portfolio-grade full-stack project showing real-time systems depth (CRDTs, offline sync, presence, persistence) with a visible UI and one AI feature.

## 0. Amendments (these override the rest of this document)

**Decisions made (answers to the old open questions):**
- Rendering: SVG
- Realtime server: Hocuspocus (Node + TypeScript), WebSocket on port 1234
- Database: MongoDB Atlas, collection `boards` `{ _id: boardId, update: Buffer, updatedAt }`
- Users: anonymous with a display name; identity is per tab
- Product name: Weave (working title)

**Scope changes:**
- **Deferred (not in MVP):** connectors (F4), multi-select (F5). Listed as stretch, build only if everything else is finished.
- **Out of scope:** join/leave toasts, auth/login, board listing, rich text, templates, export, comments, version history, extra object types.
- The Kanban "Roadmap" panel was removed. It was not the AI feature.

**AI provider change:** the AI feature calls an **OpenAI-compatible LLM API** from the server (provider-agnostic; currently FreeLLMAPI locally). Config via env: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (default `auto:smart`). No Anthropic SDK. Models may "think out loud" or wrap JSON in code fences, so the server extracts the first balanced JSON object and validates it.

**Verified so far (manual tests, see docs/RESULTS.md):** board restored from MongoDB in a clean browser; restored after server restart; two clients edited offline, reconnected and converged.

## 1. Overview

Weave is a shared infinite canvas where several people place sticky notes and shapes at once. Edits sync instantly, survive bad connections, and converge to the same state on every device. An AI action works on real canvas objects: it organizes selected sticky notes into a roadmap layout that the user previews and accepts.

## 2. Goals and Non-goals

### Goals
1. Two or more users edit the same board in real time with under 100 ms local feedback.
2. Edits made offline converge after reconnect with no lost work.
3. Users see each other's cursors, names and selections.
4. Boards persist and reload exactly as left.
5. One AI action reads selected notes and writes new structure back to the board.
6. Deployed with a public demo link, README with architecture diagram, and demo video.

### Non-goals (MVP)
- Full design tooling (pen, images, rich text, layers panel)
- Permissions, teams, billing, SSO
- Version history UI
- Native mobile apps
- Competing with Miro, FigJam or tldraw on features

## 3. Users and use cases

- Product or engineering team brainstorming: cluster sticky notes, then organize them into a roadmap with AI.
- Student or study group: shared visual notes.
- Recruiter or reviewer: opens the demo link in two tabs and tries it.

## 4. Scope

### MVP (must ship)
- Infinite canvas with pan and zoom
- Object types: sticky note, rectangle, ellipse, text label
- Move, resize, edit text, delete, duplicate, color, z-order
- Real-time multi-user sync (CRDT)
- Presence: live cursors with names/colors, user list, selection highlights
- Offline editing and automatic reconnect with convergence
- Persistence in MongoDB, board reload
- Share by link, anonymous join with display name
- Per-user undo/redo (one gesture = one undo step)
- AI action: "Organize with AI"
- Deployed demo, README, demo video

### Stretch (only after MVP is solid)
- Connectors (arrow between objects, follows objects, dangling cleanup)
- Multi-select (drag box, shift-click, group move/delete)
- Character-level text merge (Y.Text)
- Snapshots, view-only links, export PNG/JSON, second AI action

## 5. Functional requirements

### Canvas and objects
| ID | Requirement | Priority | Status |
|---|---|---|---|
| F1 | Pan (space-drag/middle mouse), zoom (wheel/pinch) | Must | Done |
| F2 | Create sticky, rectangle, ellipse, text from toolbar | Must | Done |
| F3 | Move, resize handles, double-click edit text | Must | Done |
| F4 | Connectors that follow objects | Deferred | Not built |
| F5 | Multi-select, group move/delete | Deferred | Not built |
| F6 | Delete, duplicate, change color | Must | Done |
| F7 | Z-order (bring to front / send to back), deterministic ordering | Should | Done |
| F8 | Keyboard shortcuts | Should | Done |

### Real-time collaboration
| ID | Requirement | Priority |
|---|---|---|
| C1 | Changes sync within ~100-300 ms | Must |
| C2 | Local changes render immediately (local-first) | Must |
| C3 | Concurrent edits to different objects never conflict | Must |
| C4 | Concurrent edits to the same object converge deterministically | Must |
| C5 | Character-level merge of the same text field | Should (not done) |
| C6 | Delete wins over a concurrent edit of the same object (documented) | Must |

### Presence
| ID | Requirement | Priority |
|---|---|---|
| P1 | Remote cursors with name and color | Must |
| P2 | Highlight objects selected by others | Must |
| P3 | Avatar stack of users on the board | Must |
| P4 | Presence is ephemeral, never stored | Must |
| P5 | Cursor updates throttled to ~25 Hz | Must |

### Offline and reconnect
| ID | Requirement | Priority |
|---|---|---|
| O1 | Keep editing offline with a clear indicator | Must |
| O2 | Offline edits stored locally (IndexedDB) and survive refresh | Must |
| O3 | On reconnect, local and remote changes merge and converge | Must |
| O4 | "Syncing" and "All changes saved" indicator | Should |

### Persistence and sharing
| ID | Requirement | Priority |
|---|---|---|
| S1 | Board state saved server-side and reloads identically | Must |
| S2 | Shareable URL per board | Must |
| S3 | Anonymous join with display name | Must |
| S4 | Rate limits and size limits | Should |

## 6. AI feature: "Organize with AI"

**Flow:**
1. The user selects 2 or more sticky notes (the button is disabled otherwise) and clicks "Organize with AI".
2. The client sends the selected notes as compact JSON: `[{id, text, x, y}]` (max 40 notes, ~8 KB of text).
3. The server calls the LLM (`{LLM_BASE_URL}/chat/completions`, low temperature, 30 s timeout) and asks for JSON only: `{ "columns": [{ "title": string, "noteIds": string[] }] }`.
4. The server extracts the first balanced JSON object (the model may add thinking text or code fences) and validates it with zod. Invalid output is retried once, then a friendly error is returned.
5. Unknown and duplicate note ids are dropped. Notes the model leaves out go into an "Unsorted" column.
6. The client shows a **ghost preview** of the proposed columns (not written to the document) with Accept and Discard.
7. Accept applies the layout in **one Yjs transaction**: existing notes move into columns and column title text objects are added. One Ctrl+Z undoes it all, and other collaborators see the result.

**Principles:**
- AI operates on structured canvas objects, never screenshots.
- AI never edits the board silently. It proposes and the human accepts.
- AI output goes through the same CRDT path as human edits.
- API keys stay on the server. Rate limit (5 requests/min per IP), size limits, CORS limited to the web origin.

**Acceptance criteria:**
- Given 10-30 notes, a valid layout is returned in under ~15 seconds (free models vary).
- Invalid output never reaches the board.
- Accept inserts for all connected users, and a single undo reverts it.
- If the LLM is unreachable, the user sees a friendly error and the board is unchanged.

## 7. Non-functional requirements

| Area | Target |
|---|---|
| Local latency | Pointer-to-render under 100 ms |
| Remote latency | Visible to other clients within ~300 ms (same region), measured over a real WebSocket |
| Scale (tested) | 5 concurrent editors, 1,000+ objects on one board |
| Reliability | No data loss on refresh, disconnect or server restart |
| Security | Unguessable board ids, validated inputs, secrets only in server env, message size limits, restricted origins in production |
| Browsers | Latest Chrome, Firefox, Safari, Edge (desktop) |

## 8. Technical approach

| Layer | Choice |
|---|---|
| Frontend | React 19 + TypeScript (strict) + Vite, SVG rendering |
| State/sync | Yjs: `objects` Y.Map of nested Y.Maps (one per object) and `meta` |
| Offline | y-indexeddb per board |
| Realtime server | Hocuspocus on port 1234 |
| Database | MongoDB Atlas, debounced stores, flush on shutdown |
| AI | OpenAI-compatible LLM via fetch, zod validation |
| Tests | Vitest |
| Deploy | Vercel (frontend) + Fly.io or Railway (WebSocket server) |

**Architecture notes:**
- Each client and the server hold their own copy of the document and exchange updates. There is no shared instance.
- Presence uses Yjs awareness, never the document.
- Undo is per user (UndoManager tracks only the local origin). Render order is deterministic (zIndex, then id).
- A stored board that fails to decode is never overwritten by an empty one.
- MongoDB returns `update` as a BSON Binary. It must be converted with `binary.buffer.subarray(0, binary.length())`, never `new Uint8Array(binary)` (which yields an empty array).

## 9. Success metrics and test plan

Only claim numbers that appear in `docs/RESULTS.md`.

| Test | Pass condition |
|---|---|
| Convergence: 3 clients, seeded random concurrent edits | Identical final state |
| Offline: disconnect, edit on all, reconnect | Identical state, no lost edits |
| Load: 5+ editors, 1,000+ objects, real server | Remote latency p50/p95 recorded |
| Persistence: restart server | Board restored from MongoDB |
| AI: 20 sample boards | Schema-valid rate recorded |

## 10. Demo script (60-90 seconds)

1. Three windows side by side: add notes, show live cursors.
2. Disconnect one window (stop the server or go offline), edit in all.
3. Reconnect and show all converge.
4. Select messy notes, click "Organize with AI", show the preview, accept, and watch it appear in all windows.
5. Undo once and show the whole AI layout disappears for everyone.

## 11. Remaining milestones

1. Cleanup and verification (done)
2. AI feature (next)
3. Measured tests recorded in `docs/RESULTS.md`
4. Deploy, README with architecture diagram, demo video, resume bullets
5. Stretch: multi-select, then connectors

## 12. Resume bullets (use only after tests pass)

- Built a local-first multiplayer canvas using Yjs CRDTs, WebSockets and IndexedDB; offline edits converge automatically after reconnect.
- Implemented live presence (cursors, selections) and verified convergence across N concurrent clients with an automated test harness.
- Persisted collaborative documents in MongoDB with debounced saves and corruption protection.
- Designed an AI assistant that turns selected notes into a schema-validated roadmap layout, previewed and applied as a single undoable transaction across collaborators.
- Deployed on [host]; load-tested with N editors and M objects.

> Rule: never claim scale or numbers you did not measure.
