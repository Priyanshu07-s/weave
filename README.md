# Weave: Multiplayer Canvas with AI

A real-time collaborative whiteboard. Several people edit the same infinite canvas at once, edits keep working offline and merge on reconnect, and an AI assistant organizes sticky notes into a roadmap that you preview before accepting.

**Live demo:** TODO (link) | **Demo video (90 s):** TODO (link)

## Features

- Infinite canvas with pan and zoom: sticky notes, rectangles, ellipses, text
- Real-time multi-user editing with live cursors, names and selection highlights
- Offline editing (IndexedDB) that merges automatically after reconnect
- Boards saved in MongoDB; share a board by link
- Per-user undo/redo (you never undo someone else's work)
- "Organize with AI": select notes, preview the proposed layout, accept or discard (one undo removes it)

## Architecture

TODO: add a diagram image here (draw.io or Excalidraw), showing:

```
Browser A (Y.Doc + IndexedDB) <--WebSocket--> Hocuspocus server (Y.Doc) <---> MongoDB
Browser B (Y.Doc + IndexedDB) <--WebSocket-->        |
                                                     +--> /api/ai/organize --> Claude API
```

Each browser and the server hold their own copy of the document and exchange small updates. There is no single "master" copy, which is why edits merge without a central lock.

## Key design decisions (and why)

| Decision | Why | Trade-off |
|---|---|---|
| CRDT (Yjs) instead of last-write-wins or OT | Concurrent edits merge without losing work; works offline | Documents carry history metadata, so they grow over time |
| Each object is a nested Y.Map | Two users can move and recolor the same note and both changes survive | Slightly more memory than plain JSON values |
| Presence uses Yjs awareness, not the document | Cursors are temporary and high-frequency; they must not be stored or bloat history | Presence is lost on disconnect (by design) |
| Local-first rendering | UI updates immediately, never waits on the network | Needs conflict rules (see below) |
| Per-user undo (UndoManager with tracked origin) | Undoing must never erase a collaborator's work | A user cannot undo others' changes |
| Delete wins over a concurrent edit | Predictable, simple rule | An edit made at the same moment as a delete is discarded |
| AI proposes, user accepts | Models can be wrong; board is shared | One extra click |
| SVG rendering | Simple hit-testing and styling | Needs canvas/WebGL beyond several thousand objects |

## Hard problems solved

TODO (write 3-4 short paragraphs from your own experience building it), for example:
- Keeping drag/resize correct at any zoom level while syncing (screen vs canvas coordinates)
- Making one drag equal one undo step while remote edits keep flowing in
- Deterministic z-order when two users bring different objects to front at once
- Persisting a CRDT document efficiently (debounced saves, restore on first connection)

## AI feature

- Server endpoint receives only the selected notes (id, text, position), calls the Claude API, and validates the JSON reply against a schema (retry once on invalid output).
- The result is shown as a ghost preview; nothing touches the shared board until you accept.
- Accepting applies the layout in a single transaction, so one undo reverts it for you and updates everyone else's view.
- The API key never reaches the browser. Requests are size-limited and rate-limited.

## Testing and measured results

All numbers below come from `docs/RESULTS.md` (test method and date included). Fill in only what you have measured.

| Test | Result |
|---|---|
| Convergence: 3 clients, random concurrent edits | TODO |
| Offline: disconnect, edit on all clients, reconnect | TODO |
| Load: N editors, M objects, remote update latency p50/p95 | TODO |
| Persistence: server restart, board restored | TODO |
| AI output passes schema validation on 20 sample boards | TODO |

## Security and reliability

- API keys stay on the server and are never committed
- Input validation on all API requests and AI responses; size limits and rate limiting
- Unguessable board IDs; origin restrictions in production
- Debounced persistence and graceful shutdown so saved boards are not lost

## Limitations and next steps (honest scope)

- No accounts or permissions: anyone with a board link can edit
- No connectors, multi-select or version history yet
- Text in a note is replaced as a whole when two people type at once (character-level merge would use Y.Text)
- Single server instance (scaling out would add Redis pub/sub between instances)

## Run locally

```
git clone <repo> && cd weave
cp server/.env.example server/.env   # add MONGODB_URI and ANTHROPIC_API_KEY
cp web/.env.example web/.env
cd server && npm install && npm run dev
cd web && npm install && npm run dev
```

Open the app in two browser windows to see sync.

## Tech stack

React 19, TypeScript, Vite, SVG | Yjs, Hocuspocus, y-indexeddb | Node.js | MongoDB Atlas | Claude API | Vitest
