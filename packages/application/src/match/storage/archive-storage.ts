import type { MatchId } from '@ks/core'
import { eq, sql } from 'drizzle-orm'

import type { ApplicationDatabase } from '../../d1/client'
import { sparringMatchArchives } from '../../d1/schema'
import { MatchFinalizationError } from '../contract'
import type { MatchRoomArchiveTransfer } from '../match-room'
import {
  encodeProtocolArchive,
  finishedMatchArchiveRecordFromRow,
  protocolArchiveRecordFromRow,
  semanticArchiveEqual,
} from './protocol-archive'
import type { FinishedMatchArchiveRecord, ProtocolArchiveRecord } from './records'

/**
 * Archives of finished Matches for every owner. It never writes on its own: each owner runs
 * {@link MatchArchiveStorage.insert} inside its own finish batch, so a finish stays one D1 write.
 */
export class MatchArchiveStorage {
  readonly #db: ApplicationDatabase

  constructor(db: ApplicationDatabase) {
    this.#db = db
  }

  async findFinished(matchId: MatchId): Promise<FinishedMatchArchiveRecord | null> {
    const row = await this.#db
      .select({
        matchId: sparringMatchArchives.matchId,
        sourceLatestSeq: sparringMatchArchives.sourceLatestSeq,
        stateJson: sparringMatchArchives.stateJson,
        gameResultJson: sparringMatchArchives.gameResultJson,
      })
      .from(sparringMatchArchives)
      .where(eq(sparringMatchArchives.matchId, matchId))
      .get()

    return row ? finishedMatchArchiveRecordFromRow(row) : null
  }

  async findProtocol(matchId: MatchId): Promise<ProtocolArchiveRecord | null> {
    const row = await this.#selectRow(matchId)

    return row ? protocolArchiveRecordFromRow(row) : null
  }

  /**
   * The archive insert for an owner's finish batch. It runs only when the statement just before it
   * changed one row; an existing archive fails it, and so rolls back the whole batch.
   */
  insert(transfer: MatchRoomArchiveTransfer) {
    const row = encodeProtocolArchive(transfer)

    return this.#db
      .insert(sparringMatchArchives)
      .select(
        sql`select ${row.matchId}, ${row.sourceLatestSeq}, ${row.protocolVersion}, ${row.rowsJson}, ${row.stateJson}, ${row.gameResultJson}, ${row.createdAt} where changes() = 1`,
      )
  }

  /** Confirms that a repeat finish, which changed nothing, found this transfer's archive. */
  async confirm(transfer: MatchRoomArchiveTransfer): Promise<void> {
    const existing = await this.#selectRow(transfer.matchId)

    if (!existing || !semanticArchiveEqual(existing, encodeProtocolArchive(transfer)))
      throw new MatchFinalizationError(
        `Finished Match ${transfer.matchId} conflicts with its persisted archive`,
      )
  }

  #selectRow(matchId: MatchId): Promise<typeof sparringMatchArchives.$inferSelect | undefined> {
    return this.#db
      .select()
      .from(sparringMatchArchives)
      .where(eq(sparringMatchArchives.matchId, matchId))
      .get()
  }
}
