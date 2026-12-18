
## Manual tests (2026-12-11)
- Board restored from MongoDB in a clean (incognito) browser after all tabs closed: PASS
- Board restored after server restart: PASS
- Two clients edited offline (server stopped), reconnected, both windows converged with all edits: PASS

## Convergence Test (2026-12-18)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 3 real `Board` instances synced via 3 `HocuspocusProvider`s to an in-process `@hocuspocus/server` on `127.0.0.1` (localhost); 20 seeded random runs × 75 concurrent ops (add, move, recolor, delete, duplicate, edit text)
- Seeds passed: 20/20 (100%)
- Total concurrent operations: 1500 | Final objects across 20 runs: 410 | Total runtime: 2695 ms

## Offline & Reconnect Test (2026-12-18)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 3 real `Board` clients on an in-process `@hocuspocus/server` (`127.0.0.1` localhost); 1 client disconnected, concurrent adds + field-level edits applied on all 3, then reconnected
- Result: PASS (3/3 clients converged to 7 identical objects, 0 lost edits, field-level merge preserved)
