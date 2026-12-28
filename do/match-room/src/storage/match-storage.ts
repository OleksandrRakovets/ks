import { isDeepStrictEqual } from 'node:util'

import {
  isCorrectionCommand,
  type MatchCheckpoint,
  type MatchConfig,
  type MatchCorrectionTarget,
  type MatchRejection,
  type MatchScoreProjection,
  type MatchState,
  projectMatchScore,
  type ProtocolEntry,
  type ProtocolEntryContent,
} from '@ks/competition'
import {
  type AcceptedCommand,
  type MatchCommand,
  type MatchStreamUpdate,
  PositiveInteger,
  SystemClock,
  type UnixEpochMilliseconds,
} from '@ks/core'
import { and, asc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/durable-sqlite'
import { migrate } from 'drizzle-orm/durable-sqlite/migrator'
import * as v from 'valibot'

import migrationsBundle from '../../drizzle/migrations.js'
import {
  type ActiveMatchRecord,
  checkpointFromRow,
  commandFromRow,
  type CommandReceipt,
  commandReceiptFromRow,
  type CommandReceiptLookup,
  type DiscardedMatchRecord,
  type FinalizingMatchRecord,
  type MatchRecord,
  matchRecordFromRow,
  protocolEntryFromRow,
} from './records'
import * as schema from './schema'

export class MatchStorage {
  readonly #db
  readonly #clock = new SystemClock()
  #matchRecord: MatchRecord | null | undefined

  constructor(storage: DurableObjectStorage) {
    this.#db = drizzle(storage)
  }

  migrate(): void {
    migrate(this.#db, migrationsBundle)
  }

  commitCreation(initialization: MatchCreation): void {
    this.#db.transaction((tx) => {
      tx.insert(schema.activeMatches)
        .values({
          controlSecret: initialization.controlSecret,
          createdAt: initialization.createdAt,
          matchId: initialization.config.matchId,
          configJson: JSON.stringify(initialization.config),
          latestSeq: 0,
          scoreJson: JSON.stringify(initialization.score),
          status: 'active',
          endedAt: null,
        })
        .run()
      tx.insert(schema.checkpoints)
        .values({
          seq: 0,
          previousCheckpointSeq: null,
          aggregateJson: JSON.stringify(initialization.checkpoint),
          lastPlayerAcceptedSeq: null,
          lastPlayerEntryIndex: null,
        })
        .run()
    })

    const matchRecord = this.#readMatchRecord()

    if (!matchRecord) throw new Error('MatchRoom storage missing after creation')

    this.#matchRecord = matchRecord
  }

  get optionalMatchRecord(): MatchRecord | null {
    if (this.#matchRecord === undefined) this.#matchRecord = this.#readMatchRecord()

    return this.#matchRecord
  }

  get anyMatchRecord(): MatchRecord {
    const matchRecord = this.optionalMatchRecord

    if (!matchRecord) throw new Error('MatchRoom storage missing')

    return matchRecord
  }

  get activeMatchRecord(): ActiveMatchRecord {
    const matchRecord = this.optionalMatchRecord

    if (matchRecord?.status !== 'active') throw new Error('Active Match record required')

    return matchRecord
  }

  get finalizingMatchRecord(): FinalizingMatchRecord {
    const matchRecord = this.optionalMatchRecord

    if (matchRecord?.status !== 'finalizing') throw new Error('Finalizing Match record required')

    return matchRecord
  }

  /** Locks execution without changing the acceptance cursor, checkpoints, score, or Protocol. */
  discard(): DiscardedMatchRecord {
    const matchRecord = this.activeMatchRecord
    const endedAt = this.#clock.nowMs()

    const result = this.#db
      .update(schema.activeMatches)
      .set({ status: 'discarded', endedAt })
      .where(
        and(eq(schema.activeMatches.matchId, matchRecord.matchId), eq(schema.activeMatches.status, 'active')),
      )
      .run()

    if (result.rowsWritten !== 1) throw new Error('Active Match discard conflict')

    const discarded = { ...matchRecord, status: 'discarded' as const, endedAt }
    this.#matchRecord = discarded

    return discarded
  }

  findCommandReceipt(command: MatchCommand): CommandReceiptLookup | null {
    const row = this.#db
      .select()
      .from(schema.commands)
      .where(eq(schema.commands.commandId, command.commandId))
      .get()

    if (!row) return null

    return isDeepStrictEqual(commandFromRow(row), command)
      ? { _tag: 'retry', receipt: commandReceiptFromRow(row) }
      : { _tag: 'command-id-conflict' }
  }

  commitRejectedCommand(args: {
    command: MatchCommand
    reason: MatchRejection
  }): Extract<CommandReceipt, { _tag: 'rejected' }> {
    this.#db
      .insert(schema.commands)
      .values({
        commandId: args.command.commandId,
        matchId: this.activeMatchRecord.matchId,
        requestJson: JSON.stringify(args.command),
        outcome: 'rejected',
        rejectionJson: JSON.stringify(args.reason),
      })
      .run()

    return { _tag: 'rejected', reason: args.reason }
  }

  commitAcceptedCommand(
    args: AcceptedCommandCommit,
    previousCheckpointSeq: number,
  ): {
    receipt: Extract<CommandReceipt, { _tag: 'accepted' }>
    streamUpdate: MatchStreamUpdate
    endsMatch: boolean
  } {
    const matchRecord = this.activeMatchRecord
    const previousCheckpoint = this.#selectCheckpointRow(previousCheckpointSeq)

    const acceptedCommand: AcceptedCommand = {
      ...args.command,
      acceptedSeq: matchRecord.latestSeq + 1,
      acceptedAt: this.#clock.nowMs(),
    }

    const endsMatch = args.state.status === 'finished'

    const entries = args.protocolEntryContents.map((content, entryIndex): ProtocolEntry => ({
      ...content,
      acceptedSeq: acceptedCommand.acceptedSeq,
      acceptedAt: acceptedCommand.acceptedAt,
      causedByCommandId: acceptedCommand.commandId,
      entryIndex,
    }))

    if (entries.length === 0) throw new Error('Accepted Command must produce Protocol')

    const lastAdvancingPlayerEntry = isCorrectionCommand(args.command)
      ? undefined
      : entries
          .slice()
          .reverse()
          .find((entry) => entry.source === 'player')

    const score = projectMatchScore(args.state)

    const committed = this.#db.transaction((tx) => {
      tx.insert(schema.commands)
        .values({
          commandId: acceptedCommand.commandId,
          matchId: matchRecord.matchId,
          requestJson: JSON.stringify(args.command),
          outcome: 'accepted',
          acceptedSeq: acceptedCommand.acceptedSeq,
          acceptedAt: acceptedCommand.acceptedAt,
          rejectionJson: null,
        })
        .run()

      tx.insert(schema.checkpoints)
        .values({
          seq: acceptedCommand.acceptedSeq,
          previousCheckpointSeq: previousCheckpoint.seq,
          aggregateJson: JSON.stringify(args.checkpoint),
          lastPlayerAcceptedSeq:
            lastAdvancingPlayerEntry?.acceptedSeq ?? previousCheckpoint.lastPlayerAcceptedSeq,
          lastPlayerEntryIndex:
            lastAdvancingPlayerEntry?.entryIndex ?? previousCheckpoint.lastPlayerEntryIndex,
        })
        .run()

      for (const entry of entries)
        tx.insert(schema.protocolEntries)
          .values({
            acceptedSeq: entry.acceptedSeq,
            entryIndex: entry.entryIndex,
            entryJson: JSON.stringify(entry),
          })
          .run()

      const result = tx
        .update(schema.activeMatches)
        .set({
          latestSeq: acceptedCommand.acceptedSeq,
          scoreJson: JSON.stringify(score),
          status: endsMatch ? 'finalizing' : 'active',
          endedAt: endsMatch ? acceptedCommand.acceptedAt : null,
        })
        .where(
          and(
            eq(schema.activeMatches.matchId, matchRecord.matchId),
            eq(schema.activeMatches.latestSeq, matchRecord.latestSeq),
            eq(schema.activeMatches.status, 'active'),
          ),
        )
        .run()

      if (result.rowsWritten !== 1) throw new Error('Active match cursor mismatch')

      return {
        receipt: { _tag: 'accepted', acceptedSeq: acceptedCommand.acceptedSeq },
        streamUpdate: { type: 'command-accepted', acceptedSeq: acceptedCommand.acceptedSeq },
        endsMatch,
      } satisfies {
        receipt: Extract<CommandReceipt, { _tag: 'accepted' }>
        streamUpdate: MatchStreamUpdate
        endsMatch: boolean
      }
    })

    this.#matchRecord = endsMatch
      ? {
          ...matchRecord,
          latestSeq: acceptedCommand.acceptedSeq,
          score,
          status: 'finalizing',
          endedAt: acceptedCommand.acceptedAt,
        }
      : { ...matchRecord, latestSeq: acceptedCommand.acceptedSeq, score }

    return committed
  }

  findCorrectionTarget(): StoredCorrectionTarget | null {
    const matchRecord = this.activeMatchRecord
    let targetRow = this.#selectCheckpointRow(matchRecord.latestSeq)

    if (targetRow.seq === 0) return null
    let targetCommand = commandFromRow(this.#selectAcceptedCommandRow(targetRow.seq))

    if (isCorrectionCommand(targetCommand)) {
      if (targetRow.previousCheckpointSeq === null)
        throw new Error('MatchRoom checkpoint predecessor corruption')
      targetRow = this.#selectEffectiveCheckpointRow(targetRow.previousCheckpointSeq)

      if (targetRow.seq === 0) return null
      targetCommand = commandFromRow(this.#selectAcceptedCommandRow(targetRow.seq))
    }

    if (targetRow.previousCheckpointSeq === null)
      throw new Error('MatchRoom checkpoint predecessor corruption')
    const previous = this.#selectEffectiveCheckpointRow(targetRow.previousCheckpointSeq)

    return {
      acceptedSeq: v.parse(PositiveInteger, targetRow.seq),
      command: targetCommand,
      protocolEntries: this.#readProtocolEntriesAt(targetRow.seq),
      previousCheckpointSeq: previous.seq,
      previousCheckpoint: checkpointFromRow(previous, matchRecord),
    }
  }

  readCurrentCheckpoint(): MatchCheckpoint {
    const matchRecord = this.anyMatchRecord

    return checkpointFromRow(this.#selectCheckpointRow(matchRecord.latestSeq), matchRecord)
  }

  findLastAdvancingPlayerCommand(): {
    readonly command: MatchCommand
    readonly entry: ProtocolEntry
  } | null {
    const row = this.#selectCheckpointRow(this.activeMatchRecord.latestSeq)

    if (row.lastPlayerAcceptedSeq === null || row.lastPlayerEntryIndex === null) return null

    const entry = this.#db
      .select()
      .from(schema.protocolEntries)
      .where(
        and(
          eq(schema.protocolEntries.acceptedSeq, row.lastPlayerAcceptedSeq),
          eq(schema.protocolEntries.entryIndex, row.lastPlayerEntryIndex),
        ),
      )
      .get()

    if (!entry) throw new Error('MatchRoom checkpoint player reference corruption')

    return {
      command: commandFromRow(this.#selectAcceptedCommandRow(row.lastPlayerAcceptedSeq)),
      entry: protocolEntryFromRow(entry),
    }
  }

  readProtocol(): Array<ProtocolEntry> {
    const matchRecord = this.anyMatchRecord

    const rows = this.#db
      .select()
      .from(schema.protocolEntries)
      .orderBy(asc(schema.protocolEntries.acceptedSeq), asc(schema.protocolEntries.entryIndex))
      .all()

    const entries = rows.map((row) => protocolEntryFromRow(row))
    let seq = 0
    let index = 0

    for (const entry of entries) {
      if (entry.acceptedSeq === seq + 1) {
        seq++
        index = 0
      }

      if (
        entry.acceptedSeq !== seq ||
        entry.entryIndex !== index++ ||
        entry.gameKey !== matchRecord.config.gameKey
      )
        throw new Error('MatchRoom Protocol storage corruption')
    }

    if (seq !== matchRecord.latestSeq) throw new Error('MatchRoom Protocol cursor mismatch')

    return entries
  }

  #readProtocolEntriesAt(seq: number): Array<ProtocolEntry> {
    return this.#db
      .select()
      .from(schema.protocolEntries)
      .where(eq(schema.protocolEntries.acceptedSeq, seq))
      .orderBy(asc(schema.protocolEntries.entryIndex))
      .all()
      .map((row) => protocolEntryFromRow(row))
  }

  #selectEffectiveCheckpointRow(seq: number): typeof schema.checkpoints.$inferSelect {
    let row = this.#selectCheckpointRow(seq)

    while (row.seq > 0) {
      const command = commandFromRow(this.#selectAcceptedCommandRow(row.seq))

      if (!isCorrectionCommand(command)) return row

      if (row.previousCheckpointSeq === null) throw new Error('MatchRoom checkpoint predecessor corruption')
      row = this.#selectCheckpointRow(row.previousCheckpointSeq)
    }

    return row
  }

  #selectAcceptedCommandRow(seq: number): typeof schema.commands.$inferSelect {
    const row = this.#db.select().from(schema.commands).where(eq(schema.commands.acceptedSeq, seq)).get()

    if (row?.outcome !== 'accepted') throw new Error('MatchRoom accepted Command storage corruption')

    return row
  }

  #readMatchRecord(): MatchRecord | null {
    const rows = this.#db.select().from(schema.activeMatches).limit(2).all()

    if (rows.length > 1) throw new Error('MatchRoom contains multiple Match rows')

    if (!rows[0]) return null

    return matchRecordFromRow(rows[0])
  }

  #selectCheckpointRow(seq: number): typeof schema.checkpoints.$inferSelect {
    const row = this.#db.select().from(schema.checkpoints).where(eq(schema.checkpoints.seq, seq)).get()

    if (!row) throw new Error('MatchRoom checkpoint storage corruption')

    return row
  }
}

export type MatchCreation = {
  readonly config: MatchConfig
  readonly controlSecret: string
  readonly createdAt: UnixEpochMilliseconds
  readonly checkpoint: MatchCheckpoint
  readonly score: MatchScoreProjection
}

type AcceptedCommandCommit = {
  readonly command: MatchCommand
  readonly checkpoint: MatchCheckpoint
  readonly state: MatchState
  readonly protocolEntryContents: ReadonlyArray<ProtocolEntryContent>
}

export type StoredCorrectionTarget = MatchCorrectionTarget & {
  readonly previousCheckpointSeq: number
  readonly previousCheckpoint: MatchCheckpoint
}
