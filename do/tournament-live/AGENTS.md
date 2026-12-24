# TournamentLive

`@ks/tournament-live` owns the `TournamentLive` Durable Object, which Play exports: one hibernatable object per tournament, named by the tournament ID, relaying live updates to its open pages.

- It is a relay. It stores nothing, reads neither D1 nor MatchRoom, and never decides an outcome. Loader projections stay authoritative.
- Only trusted RPC publishes. Application calls `bracketChanged(revision)` after a tournament write commits to D1; MatchRoom calls `publishScore` with a whole compact score after a new Accepted Command commits. Rejections, stored retries and unlinked sparring publish nothing.
- Delivery is best effort: publishers run it under `waitUntil`, never before responding, and log failures, so the hub cannot hold or fail a write. Pages recover lost bracket changes from a periodic revision check and lost sockets by rereading.
- Messages can arrive late or out of order. A score carries `latestSeq` and a bracket change carries `revision`; consumers ignore older ones.
- `src/contract.ts` is browser-safe. Keep `cloudflare:workers` imports out of it.
- Use only the Hibernation API. The ping/pong auto-response keeps health checks from waking the object.
