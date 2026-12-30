import { projectMatchScore } from '@ks/competition'
import type { MatchId, UnixEpochMilliseconds } from '@ks/core'
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import * as v from 'valibot'

import type { ApplicationDatabase } from '../../d1/client'
import { guestPlayers, sparringMatches, StoredMatchStatus, verifiedPlayers } from '../../d1/schema'
import { MatchFinalizationError } from '../../match/contract'
import type { MatchRoomArchiveTransfer } from '../../match/match-room'
import type { MatchArchiveStorage } from '../../match/storage/archive-storage'
import {
  type MatchCreationRecord,
  type MatchListRecord,
  matchListRecordFromRow,
  type MatchRecord,
  matchRecordFromRow,
  MatchRow,
} from './records'

export class SparringMatchStorage {
  readonly #db: ApplicationDatabase
  readonly #archives: Pick<MatchArchiveStorage, 'insert' | 'confirm'>

  constructor(db: ApplicationDatabase, archives: Pick<MatchArchiveStorage, 'insert' | 'confirm'>) {
    this.#db = db
    this.#archives = archives
  }

  async beginCreation(input: MatchCreationRecord): Promise<void> {
    await this.#db
      .insert(sparringMatches)
      .values({
        matchId: input.matchId,
        gameKey: input.gameKey,
        seatAPlayerRef: input.participantRefs.A,
        seatBPlayerRef: input.participantRefs.B,
        status: StoredMatchStatus.creating,
        createdAt: input.createdAt,
      })
      .onConflictDoNothing({ target: sparringMatches.matchId })

    const stored = await this.#db
      .select({
        gameKey: sparringMatches.gameKey,
        seatAPlayerRef: sparringMatches.seatAPlayerRef,
        seatBPlayerRef: sparringMatches.seatBPlayerRef,
        status: sparringMatches.status,
        createdAt: sparringMatches.createdAt,
      })
      .from(sparringMatches)
      .where(eq(sparringMatches.matchId, input.matchId))
      .get()

    if (
      !stored ||
      stored.gameKey !== input.gameKey ||
      stored.seatAPlayerRef !== input.participantRefs.A ||
      stored.seatBPlayerRef !== input.participantRefs.B ||
      (stored.status !== StoredMatchStatus.creating && stored.status !== StoredMatchStatus.active) ||
      stored.createdAt !== input.createdAt
    )
      throw new Error('Match row conflicts with room creation')
  }

  async activate(matchId: MatchId): Promise<void> {
    await this.#db
      .update(sparringMatches)
      .set({ status: StoredMatchStatus.active })
      .where(and(eq(sparringMatches.matchId, matchId), eq(sparringMatches.status, StoredMatchStatus.creating)))
  }

  /** Completes the room-first soft delete without creating a result or Protocol archive. */
  async markDiscarded(matchId: MatchId, endedAt: UnixEpochMilliseconds): Promise<void> {
    const result = await this.#db
      .update(sparringMatches)
      .set({ status: StoredMatchStatus.discarded, endedAt })
      .where(
        and(
          eq(sparringMatches.matchId, matchId),
          isNull(sparringMatches.finalSourceLatestSeq),
          isNull(sparringMatches.finalScoreJson),
          or(
            and(eq(sparringMatches.status, StoredMatchStatus.active), isNull(sparringMatches.endedAt)),
            and(eq(sparringMatches.status, StoredMatchStatus.discarded), eq(sparringMatches.endedAt, endedAt)),
          ),
        ),
      )
      .returning({ matchId: sparringMatches.matchId })

    if (result.length !== 1) throw new MatchDiscardConflictError(matchId, endedAt)
  }

  async findMatch(matchId: MatchId): Promise<MatchRecord | null> {
    const row = await this.#db
      .select(matchRowSelection)
      .from(sparringMatches)
      .where(eq(sparringMatches.matchId, matchId))
      .get()

    return row ? matchRecordFromRow(v.parse(MatchRow, row)) : null
  }

  async listMatches(matchIds: ReadonlyArray<MatchId>): Promise<Array<MatchRecord>> {
    if (matchIds.length === 0) return []

    const rows = await this.#db
      .select(matchRowSelection)
      .from(sparringMatches)
      .where(inArray(sparringMatches.matchId, matchIds))

    return rows.map((row) => matchRecordFromRow(v.parse(MatchRow, row)))
  }

  async listLive(finishedSince: UnixEpochMilliseconds): Promise<Array<MatchListRecord>> {
    const rows = await this.#selectJoinedMatchRows()
      .where(
        or(
          eq(sparringMatches.status, StoredMatchStatus.active),
          and(
            eq(sparringMatches.status, StoredMatchStatus.finished),
            gte(sparringMatches.endedAt, finishedSince),
          ),
        ),
      )
      .orderBy(
        sql`CASE WHEN ${sparringMatches.status} = ${StoredMatchStatus.finished} THEN 1 ELSE 0 END`,
        sql`CASE WHEN ${sparringMatches.status} = ${StoredMatchStatus.finished} THEN ${sparringMatches.endedAt} ELSE ${sparringMatches.createdAt} END DESC`,
        sql`${sparringMatches.matchId} DESC`,
      )

    return rows.map((row) => matchListRecordFromRow(row))
  }

  async listFinished(range: {
    readonly start: UnixEpochMilliseconds
    readonly end: UnixEpochMilliseconds
  }): Promise<Array<MatchListRecord>> {
    const rows = await this.#selectJoinedMatchRows()
      .where(
        and(
          eq(sparringMatches.status, StoredMatchStatus.finished),
          gte(sparringMatches.createdAt, range.start),
          lt(sparringMatches.createdAt, range.end),
        ),
      )
      .orderBy(sql`${sparringMatches.createdAt} DESC`, sql`${sparringMatches.matchId} DESC`)

    return rows.map((row) => matchListRecordFromRow(row))
  }

  /** Find one occupied finished-match day on either side of a UTC day boundary. */
  async findFinishedTime(
    input: { readonly before: UnixEpochMilliseconds } | { readonly from: UnixEpochMilliseconds },
  ): Promise<UnixEpochMilliseconds | null> {
    const older = 'before' in input

    const row = await this.#db
      .select({ createdAt: sparringMatches.createdAt })
      .from(sparringMatches)
      .where(
        and(
          eq(sparringMatches.status, StoredMatchStatus.finished),
          older ? lt(sparringMatches.createdAt, input.before) : gte(sparringMatches.createdAt, input.from),
        ),
      )
      .orderBy(older ? desc(sparringMatches.createdAt) : asc(sparringMatches.createdAt))
      .limit(1)
      .get()

    return row?.createdAt ?? null
  }

  /** Marks the Match finished and inserts its archive in one batch; a repeat with the same transfer succeeds. */
  async finish(input: MatchRoomArchiveTransfer): Promise<void> {
    const finalScoreJson = JSON.stringify(projectMatchScore(input.finalState))

    const [finished] = await this.#db.batch([
      this.#db
        .update(sparringMatches)
        .set({
          status: StoredMatchStatus.finished,
          endedAt: input.endedAt,
          finalSourceLatestSeq: input.sourceLatestSeq,
          finalScoreJson,
        })
        .where(
          and(
            eq(sparringMatches.matchId, input.matchId),
            eq(sparringMatches.gameKey, input.gameKey),
            eq(sparringMatches.createdAt, input.createdAt),
            eq(sparringMatches.status, StoredMatchStatus.active),
            isNull(sparringMatches.endedAt),
            isNull(sparringMatches.finalSourceLatestSeq),
            isNull(sparringMatches.finalScoreJson),
          ),
        )
        .returning({ matchId: sparringMatches.matchId }),
      this.#archives.insert(input),
    ])

    if (finished.length === 1) return

    // A repeat finish changes nothing: the row must already hold this transfer's result.
    const row = await this.#db
      .select({
        gameKey: sparringMatches.gameKey,
        createdAt: sparringMatches.createdAt,
        status: sparringMatches.status,
        endedAt: sparringMatches.endedAt,
        finalSourceLatestSeq: sparringMatches.finalSourceLatestSeq,
        finalScoreJson: sparringMatches.finalScoreJson,
      })
      .from(sparringMatches)
      .where(eq(sparringMatches.matchId, input.matchId))
      .get()

    if (
      row?.gameKey !== input.gameKey ||
      row.createdAt !== input.createdAt ||
      row.status !== StoredMatchStatus.finished ||
      row.endedAt !== input.endedAt ||
      row.finalSourceLatestSeq !== input.sourceLatestSeq ||
      row.finalScoreJson !== finalScoreJson
    )
      throw new MatchFinalizationError(`Finished Match ${input.matchId} conflicts with its D1 row`)
    await this.#archives.confirm(input)
  }

  /** Match only the ref's player kind; strip its prefix on the match side so each player PK stays indexed. */
  #selectJoinedMatchRows() {
    return this.#db
      .select({ ...matchRowSelection, seatAGuest, seatAVerified, seatBGuest, seatBVerified })
      .from(sparringMatches)
      .leftJoin(
        seatAGuest,
        and(
          sql`${sparringMatches.seatAPlayerRef} GLOB 'gp_*'`,
          eq(seatAGuest.guestPlayerId, sql`substr(${sparringMatches.seatAPlayerRef}, 4)`),
        ),
      )
      .leftJoin(
        seatAVerified,
        and(
          sql`${sparringMatches.seatAPlayerRef} GLOB 'vp_*'`,
          eq(seatAVerified.verifiedPlayerId, sql`substr(${sparringMatches.seatAPlayerRef}, 4)`),
        ),
      )
      .leftJoin(
        seatBGuest,
        and(
          sql`${sparringMatches.seatBPlayerRef} GLOB 'gp_*'`,
          eq(seatBGuest.guestPlayerId, sql`substr(${sparringMatches.seatBPlayerRef}, 4)`),
        ),
      )
      .leftJoin(
        seatBVerified,
        and(
          sql`${sparringMatches.seatBPlayerRef} GLOB 'vp_*'`,
          eq(seatBVerified.verifiedPlayerId, sql`substr(${sparringMatches.seatBPlayerRef}, 4)`),
        ),
      )
  }
}

/** D1 cannot record the room's discard: the row is missing, not active, or discarded at another time. */
class MatchDiscardConflictError extends Error {
  constructor(matchId: MatchId, endedAt: UnixEpochMilliseconds) {
    super(`D1 cannot mark Match ${matchId} discarded at ${endedAt}`)
    this.name = 'MatchDiscardConflictError'
  }
}

const matchRowSelection = {
  matchId: sparringMatches.matchId,
  gameKey: sparringMatches.gameKey,
  status: sparringMatches.status,
  createdAt: sparringMatches.createdAt,
  endedAt: sparringMatches.endedAt,
  seatAPlayerRef: sparringMatches.seatAPlayerRef,
  seatBPlayerRef: sparringMatches.seatBPlayerRef,
  finalSourceLatestSeq: sparringMatches.finalSourceLatestSeq,
  finalScore: sparringMatches.finalScoreJson,
}

const seatAGuest = alias(guestPlayers, 'seat_a_guest')

const seatAVerified = alias(verifiedPlayers, 'seat_a_verified')

const seatBGuest = alias(guestPlayers, 'seat_b_guest')

const seatBVerified = alias(verifiedPlayers, 'seat_b_verified')
