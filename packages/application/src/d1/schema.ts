import type { BracketFormatKey } from '@ks/competition/definitions'
import type {
  GuestPlayerId,
  Integer,
  MatchId,
  NonNegativeInteger,
  PlayerRef,
  PositiveInteger,
  Seat,
  TournamentId,
  TournamentParticipantId,
  UnixEpochMilliseconds,
  VerifiedPlayerId,
} from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'
import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import type { TournamentParticipantMode, TournamentStatus } from '../tournament/contract'

export const tournaments = sqliteTable(
  'tournaments',
  {
    tournamentId: text('tournament_id').$type<TournamentId>().primaryKey(),
    revision: integer('revision').notNull().default(0),
    title: text('title').notNull(),
    gameKey: text('game_key').$type<GameKey>().notNull(),
    participantMode: text('participant_mode').$type<TournamentParticipantMode>().notNull(),
    bracketFormat: text('bracket_format').$type<BracketFormatKey>().notNull(),
    status: text('status').$type<TournamentStatus>().notNull(),
    defaultFrameTargetPoints: integer('default_frame_target_points').$type<PositiveInteger>().notNull(),
    roundTargetsJson: text('round_targets_json').notNull(),
    gameConfigurationJson: text('game_configuration_json'),
    drawSeedsJson: text('draw_seeds_json'),
    createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
    startedAt: integer('started_at').$type<UnixEpochMilliseconds>(),
    endedAt: integer('ended_at').$type<UnixEpochMilliseconds>(),
  },
  (t) => [index('tournaments_status_created_id_idx').on(t.status, t.createdAt, t.tournamentId)],
)

export const tournamentParticipants = sqliteTable(
  'tournament_participants',
  {
    participantId: text('participant_id').$type<TournamentParticipantId>().primaryKey(),
    tournamentId: text('tournament_id')
      .$type<TournamentId>()
      .notNull()
      .references(() => tournaments.tournamentId, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    memberNamesJson: text('member_names_json').notNull(),
    seedOrder: integer('seed_order').$type<PositiveInteger>().notNull(),
    createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
  },
  (t) => [index('tournament_participants_seed_idx').on(t.tournamentId, t.seedOrder)],
)

export const tournamentSlots = sqliteTable(
  'tournament_slots',
  {
    tournamentId: text('tournament_id')
      .$type<TournamentId>()
      .notNull()
      .references(() => tournaments.tournamentId, { onDelete: 'cascade' }),
    slotNumber: integer('slot_number').$type<PositiveInteger>().notNull(),
    tableLabel: text('table_label'),
    liveMatchId: text('live_match_id').$type<MatchId>().unique(),
    resultSource: text('result_source').$type<'live' | 'manual'>(),
    winnerSide: text('winner_side').$type<Seat>(),
    framesWonA: integer('frames_won_a').$type<Integer>(),
    framesWonB: integer('frames_won_b').$type<Integer>(),
    manualFramesJson: text('manual_frames_json'),
    targetFramesOverride: integer('target_frames_override').$type<PositiveInteger>(),
    frameTargetsOverrideJson: text('frame_targets_override_json'),
    startedAt: integer('started_at').$type<UnixEpochMilliseconds>(),
    endedAt: integer('ended_at').$type<UnixEpochMilliseconds>(),
    updatedAt: integer('updated_at').$type<UnixEpochMilliseconds>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tournamentId, t.slotNumber] })],
)

/**
 * A room-backed Match a slot started, seated by participant. It turns active in the batch that links
 * its slot, and keeps its own game for tournaments that play several.
 */
export const tournamentMatches = sqliteTable(
  'tournament_matches',
  {
    matchId: text('match_id').$type<MatchId>().primaryKey(),
    tournamentId: text('tournament_id')
      .$type<TournamentId>()
      .notNull()
      .references(() => tournaments.tournamentId),
    slotNumber: integer('slot_number').$type<PositiveInteger>().notNull(),
    gameKey: text('game_key').$type<GameKey>().notNull(),
    seatAParticipantId: text('seat_a_participant_id')
      .$type<TournamentParticipantId>()
      .notNull()
      .references(() => tournamentParticipants.participantId),
    seatBParticipantId: text('seat_b_participant_id')
      .$type<TournamentParticipantId>()
      .notNull()
      .references(() => tournamentParticipants.participantId),
    status: text('status').$type<StoredMatchStatus>().notNull(),
    createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
  },
  (t) => [check('tournament_matches_distinct_seats', sql`${t.seatAParticipantId} != ${t.seatBParticipantId}`)],
)

/** A finished Tournament Match's end and compact score; its archive holds the rest. */
export const tournamentMatchResults = sqliteTable('tournament_match_results', {
  matchId: text('match_id')
    .$type<MatchId>()
    .primaryKey()
    .references(() => tournamentMatches.matchId),
  endedAt: integer('ended_at').$type<UnixEpochMilliseconds>().notNull(),
  finalScoreJson: text('final_score_json').notNull(),
})

export const StoredMatchStatus = {
  creating: 'creating',
  active: 'active',
  finished: 'finished',
  discarded: 'discarded',
} as const

export type StoredMatchStatus = (typeof StoredMatchStatus)[keyof typeof StoredMatchStatus]

export const sparringMatches = sqliteTable(
  'sparring_matches',
  {
    matchId: text('match_id').$type<MatchId>().primaryKey(),
    gameKey: text('game_key').$type<GameKey>().notNull(),
    seatAPlayerRef: text('seat_a_player_ref').$type<PlayerRef>().notNull(),
    seatBPlayerRef: text('seat_b_player_ref').$type<PlayerRef>().notNull(),
    status: text('status').$type<StoredMatchStatus>().notNull(),
    createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
    endedAt: integer('ended_at').$type<UnixEpochMilliseconds>(),
    finalSourceLatestSeq: integer('final_source_latest_seq').$type<NonNegativeInteger>(),
    finalScoreJson: text('final_score_json'),
  },
  (table) => [
    index('sparring_matches_status_created_at_match_id_idx').on(table.status, table.createdAt, table.matchId),
    index('sparring_matches_status_ended_at_match_id_idx').on(table.status, table.endedAt, table.matchId),
    check('sparring_matches_distinct_players', sql`${table.seatAPlayerRef} != ${table.seatBPlayerRef}`),
    check(
      'sparring_matches_seat_a_player_ref_format',
      sql`${table.seatAPlayerRef} GLOB 'gp_*' OR ${table.seatAPlayerRef} GLOB 'vp_*'`,
    ),
    check(
      'sparring_matches_seat_b_player_ref_format',
      sql`${table.seatBPlayerRef} GLOB 'gp_*' OR ${table.seatBPlayerRef} GLOB 'vp_*'`,
    ),
  ],
)

export const matchArchives = sqliteTable('match_archives', {
  matchId: text('match_id').$type<MatchId>().primaryKey(),
  sourceLatestSeq: integer('source_latest_seq').notNull(),
  protocolVersion: integer('protocol_version').notNull(),
  rowsJson: text('rows_json').notNull(),
  stateJson: text('state_json').notNull(),
  gameResultJson: text('game_result_json'),
  createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
})

export const guestPlayers = sqliteTable('guest_players', {
  guestPlayerId: text('guest_player_id').$type<GuestPlayerId>().primaryKey(),
  firstNameUk: text('first_name_uk').notNull(),
  lastNameUk: text('last_name_uk').notNull(),
  firstNameEn: text('first_name_en').notNull(),
  lastNameEn: text('last_name_en').notNull(),
  createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
})

export const verifiedPlayers = sqliteTable('verified_players', {
  verifiedPlayerId: text('verified_player_id').$type<VerifiedPlayerId>().primaryKey(),
  firstNameUk: text('first_name_uk').notNull(),
  lastNameUk: text('last_name_uk').notNull(),
  firstNameEn: text('first_name_en').notNull(),
  lastNameEn: text('last_name_en').notNull(),
  createdAt: integer('created_at').$type<UnixEpochMilliseconds>().notNull(),
})
