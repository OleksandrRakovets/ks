import { BracketFormatKey, getBracketTemplate } from '@ks/competition/definitions'
import {
  MatchId,
  NonNegativeInteger,
  PositiveInteger,
  TournamentId,
  type TournamentParticipantId,
} from '@ks/core'
import { and, count, desc, eq, ne, sql } from 'drizzle-orm'
import * as v from 'valibot'

import type { ApplicationDatabase } from '../../d1/client'
import { tournamentMatches, tournamentParticipants, tournaments } from '../../d1/schema'
import { TableLabel, TournamentHead, type TournamentLink, TournamentTitle } from '../contract'
import {
  participantFromRow,
  type ParticipantRecord,
  slotFromRow,
  type SlotRecord,
  tournamentFromRow,
  type TournamentRecord,
  type TournamentSnapshot,
} from './records'

export class TournamentStorage {
  readonly #db: ApplicationDatabase
  readonly #committed: (tournamentId: TournamentId, revision: number) => void

  /** `committed` hears of each write that changes a published tournament; it must not throw or block. */
  constructor(db: ApplicationDatabase, committed: (tournamentId: TournamentId, revision: number) => void) {
    this.#db = db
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
    const [[row], participants, matches] = await this.#db.batch([
      this.#db.select().from(tournaments).where(eq(tournaments.tournamentId, tournamentId)),
      this.#db
        .select()
        .from(tournamentParticipants)
        .where(eq(tournamentParticipants.tournamentId, tournamentId))
        .orderBy(tournamentParticipants.seedOrder),
      this.#db.select().from(tournamentMatches).where(eq(tournamentMatches.tournamentId, tournamentId)),
    ])

    if (!row) return null

    return {
      ...tournamentFromRow(row),
      participants: participants.map(participantFromRow),
      matches: matches.map(slotFromRow),
    }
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
    { manualFrames, frameTargetsOverride, ...row }: SlotRecord,
    status: TournamentRecord['status'] = snapshot.status,
    endedAt: TournamentRecord['endedAt'] = snapshot.endedAt,
  ) {
    const data = {
      ...row,
      manualFramesJson: manualFrames ? JSON.stringify(manualFrames) : null,
      frameTargetsOverrideJson: frameTargetsOverride ? JSON.stringify(frameTargetsOverride) : null,
    }

    const [saved] = await this.#db.batch([
      this.#advance(snapshot, { status, endedAt }),
      this.#db
        .insert(tournamentMatches)
        .select(sql`select ${row.tournamentId}, ${row.slotNumber}, ${row.tableLabel}, ${row.liveMatchId},
        ${row.resultSource}, ${row.winnerSide}, ${row.framesWonA}, ${row.framesWonB}, ${data.manualFramesJson},
        ${row.targetFramesOverride}, ${data.frameTargetsOverrideJson}, ${row.startedAt}, ${row.endedAt}, ${row.updatedAt}
        where changes() = 1`)
        .onConflictDoUpdate({
          target: [tournamentMatches.tournamentId, tournamentMatches.slotNumber],
          set: data,
        }),
    ])

    return this.#announce(snapshot, saved.length === 1)
  }

  async links(matchIds: ReadonlyArray<MatchId>) {
    const links = new Map<MatchId, TournamentLink>()

    if (!matchIds.length) return links

    // One bound JSON array keeps a busy day's list below D1's parameter limit.
    const rows = await this.#db
      .select({
        matchId: tournamentMatches.liveMatchId,
        tournamentId: tournaments.tournamentId,
        title: tournaments.title,
        format: tournaments.bracketFormat,
        slotNumber: tournamentMatches.slotNumber,
        tableLabel: tournamentMatches.tableLabel,
      })
      .from(tournamentMatches)
      .innerJoin(tournaments, eq(tournaments.tournamentId, tournamentMatches.tournamentId))
      .where(
        sql`${tournamentMatches.liveMatchId} in (select value from json_each(${JSON.stringify(matchIds)}))`,
      )

    for (const row of rows) {
      const slotNumber = v.parse(PositiveInteger, row.slotNumber)
      const slot = getBracketTemplate(v.parse(BracketFormatKey, row.format)).slots[slotNumber - 1]

      if (!slot) throw new Error(`Invalid slot ${slotNumber} for ${row.tournamentId}`)
      links.set(v.parse(MatchId, row.matchId), {
        slotNumber,
        tournamentId: v.parse(TournamentId, row.tournamentId),
        title: v.parse(TournamentTitle, row.title),
        tableLabel: v.parse(v.nullable(TableLabel), row.tableLabel),
        roundKey: slot.roundKey,
      })
    }

    return links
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

  // In a D1 batch the immediately following child write checks changes() on this update.
  #advance(record: TournamentRecord, fields: Partial<typeof tournaments.$inferInsert>) {
    return this.#db
      .update(tournaments)
      .set({ ...fields, revision: sql`${tournaments.revision} + 1` })
      .where(and(eq(tournaments.tournamentId, record.tournamentId), eq(tournaments.revision, record.revision)))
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
