import { projectMatchScore } from '@ks/competition'
import { type MatchId, NonNegativeInteger, type TournamentId, type TournamentParticipantId } from '@ks/core'
import { and, count, desc, eq, ne, type SQL, sql } from 'drizzle-orm'
import * as v from 'valibot'

import type { ApplicationDatabase } from '../../d1/client'
import {
  StoredMatchStatus,
  tournamentMatches,
  tournamentMatchResults,
  tournamentParticipants,
  tournaments,
  tournamentSlots,
} from '../../d1/schema'
import { MatchFinalizationError } from '../../match/contract'
import type { MatchRoomArchiveTransfer } from '../../match/match-room'
import type { MatchArchiveStorage } from '../../match/storage/archive-storage'
import { TournamentHead } from '../contract'
import {
  finalScoreFromRow,
  participantFromRow,
  type ParticipantRecord,
  slotFromRow,
  type SlotRecord,
  tournamentFromRow,
  type TournamentMatchCreation,
  tournamentMatchFromRow,
  type TournamentMatchRecord,
  type TournamentRecord,
  type TournamentSnapshot,
} from './records'

export class TournamentStorage {
  readonly #db: ApplicationDatabase
  readonly #archives: Pick<MatchArchiveStorage, 'insert' | 'confirm'>
  readonly #committed: (tournamentId: TournamentId, revision: number) => void

  /** `committed` hears of each write that changes a published tournament; it must not throw or block. */
  constructor(
    db: ApplicationDatabase,
    archives: Pick<MatchArchiveStorage, 'insert' | 'confirm'>,
    committed: (tournamentId: TournamentId, revision: number) => void,
  ) {
    this.#db = db
    this.#archives = archives
    this.#committed = committed
  }

  async create(record: TournamentRecord) {
    await this.#db.insert(tournaments).values(tournamentValues(record))
  }

  async updateSettings(record: TournamentRecord, resetDraw: boolean) {
    const {
      title,
      participantMode,
      bracketFormat,
      defaultFrameTargetPoints,
      gameConfigurationJson,
      roundTargetsJson,
    } = tournamentValues(record)

    const saved = await this.#advance(record, {
      title,
      participantMode,
      bracketFormat,
      defaultFrameTargetPoints,
      gameConfigurationJson,
      roundTargetsJson,
      drawSeedsJson: resetDraw ? null : undefined,
    })

    return this.#announce(record, saved.length === 1)
  }

  /** Makes a draft public for registration; `record` carries the new status at the read revision. */
  async publish(record: TournamentRecord) {
    const saved = await this.#advance(record, { status: record.status })

    return this.#announce(record, saved.length === 1)
  }

  async saveDraw(record: TournamentRecord) {
    const { drawSeedsJson, status, startedAt } = tournamentValues(record)
    const saved = await this.#advance(record, { drawSeedsJson, status, startedAt })

    return this.#announce(record, saved.length === 1)
  }

  async delete(record: TournamentRecord) {
    const deleted = await this.#db
      .delete(tournaments)
      .where(
        and(
          eq(tournaments.tournamentId, record.tournamentId),
          eq(tournaments.revision, record.revision),
          eq(tournaments.status, 'draft'),
        ),
      )
      .returning({ id: tournaments.tournamentId })

    return deleted.length === 1
  }

  async find(tournamentId: TournamentId): Promise<TournamentSnapshot | null> {
    const [[row], ...rest] = await this.#db.batch(this.#selectSnapshot(sql`${tournamentId}`))

    return row ? snapshotFromRows(row, ...rest) : null
  }

  async list(includeDrafts: boolean) {
    const rows = await this.#db
      .select({ record: tournaments, participantCount: count(tournamentParticipants.participantId) })
      .from(tournaments)
      .leftJoin(tournamentParticipants, eq(tournamentParticipants.tournamentId, tournaments.tournamentId))
      .where(includeDrafts ? undefined : ne(tournaments.status, 'draft'))
      .groupBy(tournaments.tournamentId)
      .orderBy(desc(tournaments.createdAt), desc(tournaments.tournamentId))

    return rows.map(({ record, participantCount }) => ({
      ...tournamentFromRow(record),
      participantCount: v.parse(NonNegativeInteger, participantCount),
    }))
  }

  async saveParticipant(
    snapshot: TournamentSnapshot,
    { memberNames, ...row }: ParticipantRecord,
    adding: boolean,
  ) {
    const data = { ...row, memberNamesJson: JSON.stringify(memberNames) }

    const [saved] = await this.#db.batch([
      this.#advance(snapshot, { drawSeedsJson: adding ? null : undefined }),
      adding
        ? this.#db
            .insert(tournamentParticipants)
            .select(
              sql`select ${row.participantId}, ${row.tournamentId}, ${row.displayName}, ${data.memberNamesJson}, ${row.seedOrder}, ${row.createdAt} where changes() = 1`,
            )
        : this.#db
            .update(tournamentParticipants)
            .set(data)
            .where(and(eq(tournamentParticipants.participantId, row.participantId), sql`changes() = 1`)),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  async removeParticipant(snapshot: TournamentSnapshot, participantId: TournamentParticipantId) {
    const [saved] = await this.#db.batch([
      this.#advance(snapshot, { drawSeedsJson: null }),
      this.#db
        .delete(tournamentParticipants)
        .where(
          and(
            eq(tournamentParticipants.tournamentId, snapshot.tournamentId),
            eq(tournamentParticipants.participantId, participantId),
            sql`changes() = 1`,
          ),
        ),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  async saveSlot(
    snapshot: TournamentSnapshot,
    row: SlotRecord,
    status: TournamentRecord['status'] = snapshot.status,
    endedAt: TournamentRecord['endedAt'] = snapshot.endedAt,
  ) {
    const [saved] = await this.#db.batch([this.#advance(snapshot, { status, endedAt }), this.#slot(row)])

    return this.#announce(snapshot, saved.length === 1)
  }

  async findMatch(matchId: MatchId): Promise<TournamentMatchRecord | null> {
    const row = await this.#selectMatch(matchId).get()

    return row ? tournamentMatchFromRow(row) : null
  }

  /** A Match with its tournament, read in one batch so the two always agree. */
  async findMatchInTournament(
    matchId: MatchId,
  ): Promise<{ match: TournamentMatchRecord; tournament: TournamentSnapshot } | null> {
    const owner = sql`(select ${tournamentMatches.tournamentId} from ${tournamentMatches} where ${tournamentMatches.matchId} = ${matchId})`

    const [[match], [row], ...rest] = await this.#db.batch([
      this.#selectMatch(matchId),
      ...this.#selectSnapshot(owner),
    ])

    if (!match || !row) return null

    return { match: tournamentMatchFromRow(match), tournament: snapshotFromRows(row, ...rest) }
  }

  async listParticipants(tournamentId: TournamentId): Promise<ReadonlyArray<ParticipantRecord>> {
    const rows = await this.#db
      .select()
      .from(tournamentParticipants)
      .where(eq(tournamentParticipants.tournamentId, tournamentId))

    return rows.map(participantFromRow)
  }

  /** Records a Match before its room exists; it stays invisible until {@link startMatch} links its slot. */
  async beginMatch(match: TournamentMatchCreation) {
    await this.#db.insert(tournamentMatches).values({
      matchId: match.matchId,
      tournamentId: match.tournamentId,
      slotNumber: match.slotNumber,
      gameKey: match.gameKey,
      seatAParticipantId: match.participantIds.A,
      seatBParticipantId: match.participantIds.B,
      status: StoredMatchStatus.creating,
      createdAt: match.createdAt,
    })
  }

  /** Activates a created Match and links its slot in one batch, at the snapshot's revision. */
  async startMatch(snapshot: TournamentSnapshot, matchId: MatchId, slot: SlotRecord) {
    const [saved] = await this.#db.batch([
      this.#advance(snapshot, {}, { matchId, status: StoredMatchStatus.creating }),
      this.#moveMatch(matchId, StoredMatchStatus.creating, StoredMatchStatus.active),
      this.#slot(slot),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  /**
   * Records a room's finish in one batch at the snapshot's revision: the finished Match, its archive
   * and result, and the slot's live result. False, with nothing written, when another write won the
   * revision or the Match is no longer active; an existing archive fails the whole batch.
   */
  async finishMatch(
    snapshot: TournamentSnapshot,
    transfer: MatchRoomArchiveTransfer,
    slot: SlotRecord,
    status: TournamentRecord['status'],
    endedAt: TournamentRecord['endedAt'],
  ) {
    const finalScoreJson = JSON.stringify(projectMatchScore(transfer.finalState))

    const [saved] = await this.#db.batch([
      this.#advance(
        snapshot,
        { status, endedAt },
        { matchId: transfer.matchId, status: StoredMatchStatus.active },
      ),
      this.#moveMatch(transfer.matchId, StoredMatchStatus.active, StoredMatchStatus.finished),
      this.#archives.insert(transfer),
      this.#db
        .insert(tournamentMatchResults)
        .select(sql`select ${transfer.matchId}, ${transfer.endedAt}, ${finalScoreJson} where changes() = 1`),
      this.#slot(slot),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  /** Confirms that a repeat finish found this transfer's result and archive. */
  async confirmFinish(transfer: MatchRoomArchiveTransfer) {
    const result = await this.#db
      .select()
      .from(tournamentMatchResults)
      .where(eq(tournamentMatchResults.matchId, transfer.matchId))
      .get()

    if (
      result?.endedAt !== transfer.endedAt ||
      result.finalScoreJson !== JSON.stringify(projectMatchScore(transfer.finalState))
    )
      throw new MatchFinalizationError(`Finished Match ${transfer.matchId} conflicts with its D1 result`)
    await this.#archives.confirm(transfer)
  }

  /**
   * Records a room-first discard in one batch at the snapshot's revision: the discarded Match and
   * its slot, cleared or given the organizer's result.
   */
  async discardMatch(
    snapshot: TournamentSnapshot,
    matchId: MatchId,
    slot: SlotRecord,
    status: TournamentRecord['status'] = snapshot.status,
    endedAt: TournamentRecord['endedAt'] = snapshot.endedAt,
  ) {
    const [saved] = await this.#db.batch([
      this.#advance(snapshot, { status, endedAt }, { matchId, status: StoredMatchStatus.active }),
      this.#moveMatch(matchId, StoredMatchStatus.active, StoredMatchStatus.discarded),
      this.#slot(slot),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  /** The status and revision of a published tournament, or null for a draft or unknown one. */
  async readHead(tournamentId: TournamentId) {
    const row = await this.#db
      .select({ status: tournaments.status, revision: tournaments.revision })
      .from(tournaments)
      .where(and(eq(tournaments.tournamentId, tournamentId), ne(tournaments.status, 'draft')))
      .get()

    if (!row) return null

    return v.parse(TournamentHead, row)
  }

  // Drafts have no public page. A guarded write succeeds only at the snapshot's revision, so it made the next.
  #announce(record: TournamentRecord, saved: boolean) {
    if (saved && record.status !== 'draft') this.#committed(record.tournamentId, record.revision + 1)

    return saved
  }

  // Runs only when the statement just before it in a batch changed one row.
  #moveMatch(matchId: MatchId, from: StoredMatchStatus, to: StoredMatchStatus) {
    return this.#db
      .update(tournamentMatches)
      .set({ status: to })
      .where(
        and(eq(tournamentMatches.matchId, matchId), eq(tournamentMatches.status, from), sql`changes() = 1`),
      )
  }

  // Runs only when the statement just before it in a batch changed one row.
  #slot({ manualFrames, frameTargetsOverride, ...row }: SlotRecord) {
    const data = {
      ...row,
      manualFramesJson: manualFrames ? JSON.stringify(manualFrames) : null,
      frameTargetsOverrideJson: frameTargetsOverride ? JSON.stringify(frameTargetsOverride) : null,
    }

    return this.#db
      .insert(tournamentSlots)
      .select(sql`select ${row.tournamentId}, ${row.slotNumber}, ${row.tableLabel}, ${row.liveMatchId},
        ${row.resultSource}, ${row.winnerSide}, ${row.framesWonA}, ${row.framesWonB}, ${data.manualFramesJson},
        ${row.targetFramesOverride}, ${data.frameTargetsOverrideJson}, ${row.startedAt}, ${row.endedAt}, ${row.updatedAt}
        where changes() = 1`)
      .onConflictDoUpdate({ target: [tournamentSlots.tournamentId, tournamentSlots.slotNumber], set: data })
  }

  #selectMatch(matchId: MatchId) {
    return this.#db
      .select({
        match: tournamentMatches,
        endedAt: tournamentMatchResults.endedAt,
        finalScoreJson: tournamentMatchResults.finalScoreJson,
      })
      .from(tournamentMatches)
      .leftJoin(tournamentMatchResults, eq(tournamentMatchResults.matchId, tournamentMatches.matchId))
      .where(eq(tournamentMatches.matchId, matchId))
  }

  #selectSnapshot(tournamentId: SQL) {
    return [
      this.#db
        .select()
        .from(tournaments)
        .where(sql`${tournaments.tournamentId} = ${tournamentId}`),
      this.#db
        .select()
        .from(tournamentParticipants)
        .where(sql`${tournamentParticipants.tournamentId} = ${tournamentId}`)
        .orderBy(tournamentParticipants.seedOrder),
      this.#db
        .select()
        .from(tournamentSlots)
        .where(sql`${tournamentSlots.tournamentId} = ${tournamentId}`),
      this.#db
        .select({
          matchId: tournamentMatchResults.matchId,
          finalScoreJson: tournamentMatchResults.finalScoreJson,
        })
        .from(tournamentMatchResults)
        .innerJoin(tournamentMatches, eq(tournamentMatches.matchId, tournamentMatchResults.matchId))
        .where(sql`${tournamentMatches.tournamentId} = ${tournamentId}`),
    ] as const
  }

  /**
   * In a D1 batch the immediately following child write checks changes() on this update. A guard on
   * the Match's status as well makes a Match in another state commit nothing.
   */
  #advance(
    record: TournamentRecord,
    fields: Partial<typeof tournaments.$inferInsert>,
    match?: Readonly<{ matchId: MatchId; status: StoredMatchStatus }>,
  ) {
    return this.#db
      .update(tournaments)
      .set({ ...fields, revision: sql`${tournaments.revision} + 1` })
      .where(
        and(
          eq(tournaments.tournamentId, record.tournamentId),
          eq(tournaments.revision, record.revision),
          match &&
            sql`exists (select 1 from ${tournamentMatches} where ${tournamentMatches.matchId} = ${match.matchId} and ${tournamentMatches.status} = ${match.status})`,
        ),
      )
      .returning({ revision: tournaments.revision })
  }
}

function tournamentValues(record: TournamentRecord) {
  return {
    tournamentId: record.tournamentId,
    title: record.title,
    gameKey: record.gameKey,
    participantMode: record.participantMode,
    bracketFormat: record.bracketFormat,
    status: record.status,
    defaultFrameTargetPoints: record.defaultFrameTargetPoints,
    roundTargetsJson: JSON.stringify(record.roundTargets),
    drawSeedsJson: record.drawSeeds ? JSON.stringify(record.drawSeeds) : null,
    gameConfigurationJson: record.gameConfiguration ? JSON.stringify(record.gameConfiguration) : null,
    createdAt: record.createdAt,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
  }
}

function snapshotFromRows(
  row: typeof tournaments.$inferSelect,
  participants: ReadonlyArray<typeof tournamentParticipants.$inferSelect>,
  slots: ReadonlyArray<typeof tournamentSlots.$inferSelect>,
  results: ReadonlyArray<Pick<typeof tournamentMatchResults.$inferSelect, 'matchId' | 'finalScoreJson'>>,
): TournamentSnapshot {
  return {
    ...tournamentFromRow(row),
    participants: participants.map(participantFromRow),
    slots: slots.map(slotFromRow),
    finalScores: new Map(results.map(finalScoreFromRow)),
  }
}
