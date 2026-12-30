# Current Architecture

This map records cross-component authority and ordering. Local `AGENTS.md` files own implementation constraints; [database operations](../db.md) owns migration procedures and [Play guidance](../../AGENTS.md#deployment-safety) owns deployment safety.

## Runtime And Ownership

```text
Browser
  -> Play Worker (React Router and React)
       -> application
            -> D1
            -> exports.MatchRoom loopback namespace
                 -> named MatchRoom Durable Object
                      -> per-match SQLite
                      -> named TournamentLive Durable Object (scores)
            -> exports.TournamentLive (bracket changes)
```

| Component | Responsibility | Guidance |
| --- | --- | --- |
| core | Shared IDs, schemas, seats, Protocol values, generic contracts | Root conventions and [glossary](../../GLOSSARY.md) |
| gameplay | Registered games, frame rules, execution and restoration | [Gameplay](../../../../packages/gameplay/AGENTS.md) |
| competition | Match lifecycle, execution, restoration, Correction and projections | [Competition](../../../../packages/competition/AGENTS.md) |
| application | Use-case orchestration, private D1 access, source selection, cross-store finalization | [Application](../../../../packages/application/AGENTS.md) |
| MatchRoom | Serialized active/finalizing execution, SQLite authority, socket fan-out | [MatchRoom](../../../../do/match-room/AGENTS.md) |
| TournamentLive | Stores nothing; relays committed tournament changes to open pages | [TournamentLive](../../../../do/tournament-live/AGENTS.md) |
| i18n | Supported locales, UI message keys and `en`/`uk` resources | [Play](../../AGENTS.md) |
| Play | HTTP, browser presentation, Worker deployment | [Play](../../AGENTS.md) |

Domain dependencies flow `core <- gameplay <- competition`. Application and MatchRoom consume the domain independently. i18n has no dependencies; Play consumes its resources, and application imports only its locale type. Application imports MatchRoom type-only for its private RPC capability; Play exports the class at runtime from its Worker entrypoint. MatchRoom has no D1 dependency or general HTTP API.

### Why One Deployable

Colocation accepts a larger bundle and shared deployment lifecycle in exchange for removing cross-deployment compatibility, local Worker registry orchestration, and branch-preview namespace coupling. Local profiling did not establish a MatchRoom cold-start benefit from a separate Worker.

A Play deployment can restart rooms and close sockets even for changes unrelated to gameplay. Storage assumes a quiet deployment window under [Play's deployment policy](../../AGENTS.md#deployment-safety). Finished reads use D1; retained rooms need no historical backfills or old-checkpoint routing. New rooms still require schema initialization.

## Data Authority And Trust

| Store | Authority |
| --- | --- |
| D1 | Players, each owner's creating/active/finished/discarded Match rows (sparring Matches, Tournament Matches), the shared final Protocol archives and Final Match State |
| MatchRoom SQLite | Active configuration, command receipts and outcomes, monotonic acceptance sequence, Protocol entries, executable checkpoints, active/finalizing/discarded status |

The acceptance ledger stays in MatchRoom and is never mirrored to D1. Execution restores checkpoints, not command replay. Compact score projections and cursors support coherent lightweight reads; projections are reproducible derived data, not a second history authority.

Application selects active reads from MatchRoom and finished reads from D1. A finalizing room may supply a finished-looking projection while D1 remains active; reads do not advance archival. D1-finished reads never select the retained room.

HTTP, browser storage, persisted data, and restored snapshots are validation boundaries. Internal RPC is a trusted typed capability, with generated bindings checking structural compatibility. Expected outcomes are semantic variants; Play maps them to HTTP. Missing or corrupt authority and invalid lifecycle calls throw.

## Creation And Finalization

Creation is application-coordinated:

```text
D1 creating
  -> initialize named MatchRoom with configuration and prepared checkpoint 0
  -> D1 active
```

A Tournament Match turns active in the batch that links its slot at the tournament's revision; one left creating is invisible and blocks nothing. Initialization binds the room to the routed Match ID and is idempotent. Later calls use the selected room's identity. Ordinary commands check D1 lifecycle, then write only to MatchRoom. Receipts make retries idempotent and reject command-ID reuse with different canonical content.

Finalization crosses stores in this order:

```text
MatchRoom atomically commits match-ending acceptance, Protocol, terminal checkpoint, finalizing status
  -> broadcast match-ending invalidation and close sockets
  -> application transfers the final Protocol and Final Match State from the room
  -> one D1 batch marks the owner's active row finished (identity guarded) and inserts the archive
  -> a repeat finish changes nothing; application confirms the row and archive hold the same result
```

Each owner supplies a catalog over its own rows to one shared Match lifecycle, and no owner reads another's rows. A Tournament Match's finish batch also advances the tournament's revision and records the Match's result and the slot's; when another edit wins the revision, application rereads the tournament and retries.

Application archives the transfer without replaying gameplay. An archive already present for an active row is corruption: it fails the batch, which commits nothing, and the finish fails loudly. So does a finished row or archive that differs from a repeated transfer. Until D1 completion succeeds, GETs return the room's final projection without writing; a later POST can retry transfer and archival. MatchRoom remains finalizing after D1 completion. This separation preserves a durable terminal result if archival fails and avoids making reads mutate lifecycle.

### Discard Is A Soft Delete, Not A Competitive Outcome

Only Active Matches may be discarded. The room serializes discard against scoring and finalization, persists `discarded` with `endedAt`, and closes sockets before application idempotently marks D1 discarded. A Tournament Match's discard returns its slot to the queue in the same batch; an organizer's result over a live Match locks the room, then one batch discards the Match and records the result. No frame is awarded, winner inferred, acceptance added, or Protocol archived. Existing room history remains internal, with no restoration or public read contract.

Discarded Match/Protocol/score reads behave as missing, including while D1 remains active after a failed write. Lists omit discarded rooms and rows. Reads never complete the D1 write; a later discard or command POST retries it. Creation activation cannot revive a discarded row.

## Live Reads

Play's gateway uses application for transport-neutral D1 admission before forwarding a WebSocket handshake to the selected room. Each owner's socket path (`/api/sparring-match/:id/live/`, `/api/tournament-match/:id/live/`) is admitted through that owner's Matches only. The socket supplies a caught-up cursor followed by committed-sequence invalidations, not replayed commands. Browser loaders remain authoritative.

The match-ending notification precedes D1 archival: revalidation can read either the room's final projection or the D1 archive. Changing read source does not require another notification. A terminal socket hint forces a loader read even with an unchanged cursor; only the committed loader projection confirms Result and releases active-page resources.

Play owns browser freshness separately from MatchRoom's invalidation transport. Browser return and independent HTTP deadlines recover missed notifications and list membership without replaying Command POSTs; match freshness acknowledges committed projections, not merely completed requests. Live lists use replacement score projections from application; finished lists read D1 without room access or polling.

Tournament pages follow one TournamentLive socket each. Application announces the new revision after a tournament write commits to D1, and MatchRoom sends a linked Match's whole compact score after a new acceptance. A tournament Match's room stores its tournament ID at creation, since a Match never moves between tournaments or to sparring, so Commands need no D1 lookup to route the score. Publication is best effort and never changes a write's outcome: an HTTP revision check recovers a lost bracket change, while a lost score waits for the next message or read. A page without a healthy socket polls the tournament's own score endpoint.

Play's root route sends `Cache-Control: no-store` for SSR HTML and Router loader data, not assets. Cache policy cannot replace lifecycle catch-up after in-memory page restoration, and no freshness guarantee depends on hide events, which mobile process termination may skip.

## Current Capability Limits

The generated control secret is stored in MatchRoom but is not exposed or checked by the current command path; its existence does not establish command authorization. Finalization retries are POST-driven, with no background archival retry or retained-room cleanup.
