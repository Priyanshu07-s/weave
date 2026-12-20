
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

## Load & Remote Latency Test (2026-12-18)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 5 real `Board` clients connected via 5 `HocuspocusProvider`s to an in-process `@hocuspocus/server` over real WebSockets on `127.0.0.1` (**localhost**); 1,000 objects in board; 60 rotated marker updates observed by 4 remote clients each
- Clients: 5 | Objects: 1000 | Samples: 240
- Remote propagation latency (localhost): p50 = 1.11 ms | p95 = 2.20 ms | mean = 1.24 ms (min 0.71 ms, max 4.00 ms)
- Encoded Y.Doc state size (1,000 objects + 60 marker edits): 285.50 KB (292351 bytes)

## AI Evaluation (2026-12-18)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 20 deterministic sample boards (8–25 sticky notes each) calling `auto:fast` at `http://127.0.0.1:31415/v1` (localhost proxy/gateway); latency measured from localhost client
- Valid 1st try: 8/20 (40.0%) | Valid after retry: 2/20 (10.0%) | Total valid: 50.0% | Failed: 10/20 (50.0%)
- Latency: p50 = 42568 ms | p95 = 70997 ms

## AI Evaluation - Post-Fix & Failure Buckets (2026-12-18)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 20 deterministic sample boards (8–25 sticky notes each, 3s inter-board delay, 429 backoff retry) calling `auto:fast` at `http://127.0.0.1:31415/v1` (localhost proxy/gateway); latency measured from localhost client
- Valid 1st try: 10/20 (50.0%) | Valid after retry: 2/20 (10.0%) | Total valid: 60.0% | Failed: 8/20 (40.0%)
- Latency: p50 = 24963 ms | p95 = 76034 ms
- Failure buckets: timeout=5, no_json_found=1, json_parse_error=1, empty_columns=1

## AI Evaluation - Post-Fix & Failure Buckets (2026-12-20)
- Machine: AMD Ryzen 3 5300U with Radeon Graphics | Node v24.12.0
- Method: 20 deterministic sample boards (8–25 sticky notes each, 8000 ms pacing + header backoff) calling `openai/gpt-oss-20b` at `https://api.groq.com/openai/v1` (remote API); latency measured from localhost client
- Valid 1st try: 20/20 (100.0%) | Valid after retry: 0/20 (0.0%)
- Valid rate (all boards): 20/20 (100.0%) | Valid rate (answered boards): 20/20 (100.0%) | Failed: 0/20 (0.0%)
- Latency: p50 = 2902 ms | p95 = 4434 ms
- Failure buckets: none (0 failures)
