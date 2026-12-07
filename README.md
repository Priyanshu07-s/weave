# Weave - Collaborative Whiteboard

A real-time collaborative whiteboard built with:
- **Yjs CRDT** for conflict-free concurrent editing
- **Hocuspocus WebSocket Server** for real-time synchronization
- **React 19 + TypeScript + Vite** frontend
- **SVG infinite canvas** with pan/zoom/grid

## Project Structure

```
weave/
├── web/          # Frontend (React + Vite)
│   ├── src/
│   │   ├── board/        # Board management (Y.Doc, provider, hooks)
│   │   ├── canvas/       # Infinite canvas with pan/zoom
│   │   ├── objects/      # StickyNote component
│   │   ├── toolbar/      # Tool selection toolbar
│   │   ├── App.tsx       # Main app with routing
│   │   └── main.tsx      # Entry point
│   └── package.json
├── server/       # Hocuspocus WebSocket Server
│   ├── src/index.ts      # Server entry point
│   └── package.json
└── README.md
```

## Quick Start

### 1. Install Dependencies

```bash
# Terminal 1 - Web
cd weave/web
npm install

# Terminal 2 - Server
cd weave/server
npm install
```

### 2. Run Both Servers

```bash
# Terminal 1 - Start Hocuspocus WebSocket Server (port 1234)
cd weave/server
npm run dev

# Terminal 2 - Start Vite Dev Server (port 5173/5176)
cd weave/web
npm run dev
```

### 3. Open in Browser

Open `http://localhost:5173/board/test-board` (or whatever port Vite shows) in **two tabs** to test real-time collaboration.

## Features Implemented (Days 1-4)

- ✅ Infinite SVG canvas with pan/zoom/grid
- ✅ Sticky notes (create, drag, edit, delete)
- ✅ Toolbar with keyboard shortcuts (V=Select, S=Sticky, R=Rectangle, O=Ellipse, T=Text, C=Connector)
- ✅ Per-board singleton Y.Doc instances
- ✅ Nested Y.Maps for field-level concurrent editing
- ✅ Y.UndoManager with local-only origin tracking
- ✅ Hocuspocus WebSocket provider for real-time sync
- ✅ URL-based board routing (`/board/:boardId`)
- ✅ Connection status indicator (connecting/connected/offline)
- ✅ 26 unit & convergence tests (Vitest)

## Testing

```bash
cd weave/web
npm test
```

## Next: Day 5 - Presence

- User cursors with names
- Selection indicators
- User avatars/colors
- Join/leave notifications