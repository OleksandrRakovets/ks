import type { MatchState, ProtocolEntries } from '@ks/competition'
import type { GameResult } from '@ks/gameplay/definitions'

type ArchiveStateRecord = Readonly<{
  sourceLatestSeq: number
  state: Extract<MatchState, { status: 'finished' }>
  gameResult: GameResult | null
}>

export type FinishedMatchArchiveRecord = ArchiveStateRecord & Readonly<{ entries?: never }>

export type ProtocolArchiveRecord = ArchiveStateRecord &
  Readonly<{ protocolVersion: number; entries: ProtocolEntries }>
