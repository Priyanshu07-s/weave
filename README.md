# Weave: Multiplayer Canvas with AI

A real-time collaborative whiteboard. Several people edit the same infinite canvas at once, edits keep working offline and merge on reconnect, boards are saved in MongoDB, and an AI assistant organizes sticky notes into columns that you preview before accepting.

**Live demo:** https://weave-wine.vercel.app  
**Demo video (90 s):** TODO (paste link)  
**Source:** https://github.com/Priyanshu07-s/weave

> Hosted on free tiers: the server sleeps when idle, so the first load can take up to a minute. Open the link, wait for the green "Connected" indicator, then try it in two browser windows.

## Features

- Infinite canvas with pan and zoom: sticky notes, rectangles, ellipses, text
- Real-time multi-user editing with live cursors, names and selection highlights
- Offline editing (IndexedDB) that merges automatically after reconnect
- Boards saved in MongoDB; share a board by link (no sign-up, display name only)
- Per-user undo/redo (you never undo someone else's work)
- "Organize with AI": the LLM groups your notes into columns, you see a ghost preview, then Accept or Discard. One undo reverts the whole layout.

## Architecture

```mermaid
flowchart LR
  A["Browser A<br/>Yjs doc + IndexedDB"] <-->|WebSocket| S
  B["Browser B<br/>Yjs doc + IndexedDB"] <-->|WebSocket| S
  S["Node server<br/>Hocuspocus + HTTP API"] <--> M[("MongoDB Atlas<br/>boards")]
  A -->|"POST /api/ai/organize"| S
  S -->|"OpenAI-compatible API"| L["LLM (Groq)"]
```

Each browser and the server hold their own copy of the document and exchange small updates. There is no master copy and no lock, which is why edits merge without losing anyone's work. Cursors and selections travel separately (Yjs awareness) and are never stored.

## Key design decisions

| Decision | Why | Trade-off |
|---|---|---|
| CRDT (Yjs) instead of last-write-wins | Concurrent edits merge; works offline | Documents keep history metadata and grow over time |
| Each object is a nested Y.Map | Two users can move and recolor the same note and both changes survive | Slightly more memory than plain JSON |
| Presence in Yjs awareness, not in the document | Cursors are temporary and frequent; they must not bloat saved history | Presence is lost on disconnect (by design) |
| Local-first rendering | The UI never waits for the network | Needs conflict rules |
| Delete wins over a concurrent edit | Simple, predictable | An edit made at the same instant as a delete is discarded |
| Per-user undo (tracked origin) | Undo must never erase a collaborator's work | You cannot undo other people's changes |
| AI proposes, user accepts | Models can be wrong and the board is shared | One extra click |
| Provider-agnostic LLM (OpenAI-compatible API) | Models get retired and free tiers change; only 3 env vars to swap | Output formats differ between models, so output is validated |
| SVG rendering | Simple hit-testing and styling | Needs canvas/WebGL beyond several thousand objects |

## Hard problems I ran into (and solved)

- **Saved boards silently failed to load.** MongoDB returns the saved document as a BSON `Binary`, and `new Uint8Array(binary)` produces an empty array, so Yjs threw "Unexpected end of array" on every load while saving looked fine. I decoded the stored bytes independently to prove the data was valid, found the conversion bug, and added protection so a failed load can never overwrite a stored board with an empty one.
- **One AI layout, one undo.** Accepting an AI layout adds column titles and moves every note inside nested `Y.Map`s. Watching only the top-level map meant undo and remote sync missed nested field updates, so only the titles seemed to revert. Tracking the whole `Y.Doc` in `UndoManager`, switching to deep observation (`observeDeep`), and applying the layout in one isolated transaction ensures a single undo restores both note positions and titles across every connected window.
- **Tests that passed while the real server could not start.** Unit tests used copies of server logic, so a port conflict and a WebSocket path mismatch went unnoticed. I restructured the server around an injectable `startServer()` and wrote startup tests that boot the real server and connect real providers.
- **Production-only failures.** CORS and WebSocket origin checks behaved differently on Vercel's per-deployment addresses than on the production address, and a free server that sleeps looks identical to a broken one. The app now reports the real reason (origin rejected, server unreachable, or live connection failed).
- **Unreliable free LLMs.** A free multi-provider router returned valid output only 50% of the time and took up to 80 s. I built an evaluation harness with failure buckets, hardened parsing (code fences, thinking text, wrong types), moved to a fast single provider, and re-measured.

## Measured results

All numbers come from `docs/RESULTS.md` (method, machine and date included). Latency is measured on localhost, not over the internet.

| Test | Result |
|---|---|
| Convergence: 3 clients, seeded random concurrent edits | 20/20 seeds identical, 1,500 operations |
| Offline: disconnect, edit on all clients, reconnect | 3/3 clients converged, 0 lost edits |
| Load: 5 clients, 1,000 objects, real WebSocket | remote propagation p50 1.11 ms, p95 2.20 ms; document state 285 KB |
| Persistence: restart server / clean browser | board restored from MongoDB (manual test) |
| AI organize, 20 boards of 8-25 notes (Groq, gpt-oss-20b) | 20/20 valid on first try; latency p50 2.9 s, p95 4.4 s |
| AI organize, same boards on a free multi-provider router | 50% valid at first, 60% after parsing fixes; p50 25-43 s |

Automated tests: 113 web tests and 81 server tests (Vitest), all passing with 0 skipped.

## AI feature

- The server receives the notes (id, text, position), calls an OpenAI-compatible LLM, extracts JSON from the reply (even with code fences or reasoning text), and validates it against a schema. Invalid output gets one corrective retry, and notes the model forgot go into an "Unsorted" column.
- The result is shown as a ghost preview. Nothing touches the shared board until you accept.
- Accepting applies the layout in a single transaction, so one undo reverts it for you and every collaborator sees the change.
- The API key never reaches the browser. Requests are size-limited and rate-limited per IP, and failures return clear messages (timeout, rate limit, unavailable model).

## Security and reliability

- Secrets only in server environment variables; none in the repository
- Input validation on every API request and on every AI response; size and rate limits
- Board ids are random and unguessable; origins are restricted by configuration
- Debounced saves, graceful shutdown that flushes pending saves, and corruption protection when loading boards

## Limitations (honest scope)

- No accounts or permissions: anyone with a board link can edit it
- The AI action organizes the notes on the board (selecting a subset needs multi-select, which is not built)
- No connectors or multi-select yet; concurrent typing in the same note replaces the whole text (character-level merge would need Y.Text)
- Single server instance on a free plan; scaling out would need a message bus such as Redis pub/sub

## Run locally

```bash
git clone https://github.com/Priyanshu07-s/weave.git && cd weave
cp server/.env.example server/.env   # add MONGODB_URI and the LLM_* values
cp web/.env.example web/.env
cd server && npm install && npm run dev
cd web && npm install && npm run dev   # in a second terminal
```

Open the app in two browser windows to see sync. `npm run check` in `server/` verifies the MongoDB and LLM connections, and `npm run eval:ai` runs the AI evaluation.

## Tech stack

React 19, TypeScript, Vite, SVG | Yjs, Hocuspocus, y-indexeddb | Node.js | MongoDB Atlas | OpenAI-compatible LLM API (Groq) | Vitest | Vercel (web) and Render (server)
