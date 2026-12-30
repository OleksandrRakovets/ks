import type { PublicDrawnView, PublicRegistrationView, PublicTournamentView } from '@ks/application'
import { type MatchId, opponentOf, type Seat, type TournamentParticipantId } from '@ks/core'
import { isPointsRace } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import * as v from 'valibot'

import { Page } from '@/components/page'
import { cn } from '@/components/ui/utils'
import { useLiveRegistration, useLiveSlots } from '@/features/tournament/live-scores'
import {
  bracketPath,
  isForfeit,
  participantPath,
  placeLabel,
  scoreFor,
  seatOf,
  sideCandidates,
  slotPhase,
  type SlotSide,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { MatchLink, type Participant } from '@/features/tournament/slot-card'
import { tournamentMatchUrl } from '@/features/tournament/urls'
import { localizedPath } from '@/i18n'
import { useRootLocale, useTranslator } from '@/root'

/** `fromTournament` as link state. */
const FromTournament = v.object({ fromTournament: v.literal(true) })

/** Candidates beyond this many collapse into a count that opens the full list. */
const NAMED_CANDIDATES = 4

/**
 * One participant's page in a tournament: what it plays now or next and against whom, where a win and a
 * loss lead, and its results so far. Live scores update in place. Before the draw it only says so.
 */
export function ParticipantPage({
  tournament,
  participantId,
}: {
  tournament: PublicTournamentView
  participantId: TournamentParticipantId
}) {
  return tournament.status === 'registration' ? (
    <RegistrationParticipant tournament={tournament} participantId={participantId} />
  ) : (
    <DrawnParticipant tournament={tournament} participantId={participantId} />
  )
}

function RegistrationParticipant({
  tournament,
  participantId,
}: {
  tournament: PublicRegistrationView
  participantId: TournamentParticipantId
}) {
  const t = useTranslator()
  useLiveRegistration(tournament.tournamentId, tournament.revision)
  // The loader only renders participants of this tournament.
  const participant = participantIn(tournament.participants, participantId)

  return (
    <ParticipantShell
      tournament={tournament}
      title={participant.displayName}
      details={tournament.participantMode === 'pairs' ? participant.memberNames : []}
    >
      <p className="rounded-xl border border-border bg-card p-4 text-lg">
        {t(keys.tournament.participant.beforeDraw)}
      </p>
    </ParticipantShell>
  )
}

function DrawnParticipant({
  tournament,
  participantId,
}: {
  tournament: PublicDrawnView
  participantId: TournamentParticipantId
}) {
  const t = useTranslator()
  const slots = useLiveSlots(tournament, 'revision')
  const locale = useRootLocale()
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, locale)

  const participants = new Map(tournament.participants.map((e) => [e.participantId, e]))

  // The loader only renders participants of this tournament.
  const participant = participantIn(tournament.participants, participantId)
  const path = bracketPath(slots, participantId)
  const standing = tournament.standings.find((s) => s.participantId === participantId)

  const context: Context = {
    slots,
    participants,
    participantId,
    base,
    gameKey: tournament.gameKey,
    pointsRace: isPointsRace(tournament.gameKey),
    matchUrl: (matchId) => tournamentMatchUrl(tournament.tournamentId, tournament.gameKey, matchId, locale),
  }

  const details = [
    ...(tournament.participantMode === 'pairs' ? participant.memberNames : []),
    ...(participant.seed === null ? [] : [t(keys.tournament.seed, { seed: participant.seed })]),
  ]

  return (
    <ParticipantShell tournament={tournament} title={participant.displayName} details={details}>
      {path.open && path.seat ? (
        <section className="flex flex-col gap-3">
          {slotPhase(path.open) === 'live' ? null : (
            <h2 className="text-xl font-semibold">{t(keys.tournament.participant.nextMatch)}</h2>
          )}
          <Current slot={path.open} seat={path.seat} context={context} />
          <Branches slot={path.open} context={context} />
        </section>
      ) : standing ? (
        <p className="rounded-xl border border-border bg-card p-4 text-xl font-semibold">
          {t(keys.tournament.place, { place: placeLabel(standing.place) })}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.participant.played)}</h2>
        {path.played.length ? (
          <ol className="flex flex-col">
            {path.played.map((slot) => (
              <Played key={slot.slotNumber} slot={slot} context={context} />
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.participant.notPlayed)}</p>
        )}
      </section>
    </ParticipantShell>
  )
}

function participantIn<Entry extends { participantId: TournamentParticipantId }>(
  entries: ReadonlyArray<Entry>,
  participantId: TournamentParticipantId,
): Entry {
  const entry = entries.find((candidate) => candidate.participantId === participantId)

  if (!entry) throw new Error(`Missing participant ${participantId} in the tournament`)

  return entry
}

/** The page with a back link to the tournament and the participant's members and seed under its name. */
function ParticipantShell({
  tournament,
  title,
  details,
  children,
}: {
  tournament: Pick<PublicTournamentView, 'tournamentId' | 'title' | 'status'>
  title: string
  details: ReadonlyArray<string>
  children: ReactNode
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, useRootLocale())

  return (
    <Page
      title={title}
      backLink={{
        // Until the draw the tournament's only page is Учасники.
        to: tournament.status === 'registration' ? `${base}participants/` : base,
        label: tournament.title,
        // Back from the tournament's tabs returns to the same view and camera; a shared link opens it.
        onClick: v.is(FromTournament, location.state)
          ? (event) => {
              // Modified and middle clicks keep their browser meaning, such as opening a new tab.
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return
              event.preventDefault()
              void navigate(-1)
            }
          : undefined,
      }}
    >
      {details.length ? <p className="-mt-4 text-muted-foreground">{details.join(' · ')}</p> : null}
      {children}
    </Page>
  )
}

type Context = Readonly<{
  slots: ReadonlyArray<TournamentSlot>
  participants: ReadonlyMap<TournamentParticipantId, Participant>
  participantId: TournamentParticipantId
  base: string
  gameKey: PublicTournamentView['gameKey']
  /** A points race is scored in points, so its scores read as points, not frames. */
  pointsRace: boolean
  matchUrl: (matchId: MatchId) => string
}>

/** The match being played now, or the next one with everyone who can still become the opponent. */
function Current({ slot, seat, context }: { slot: TournamentSlot; seat: Seat; context: Context }) {
  const t = useTranslator()
  const phase = slotPhase(slot)
  const mine = seat
  const theirs = opponentOf(seat)
  const other = slot.sides[theirs]
  const scores = phase === 'live' ? scoreFor(slot, phase, context.gameKey) : null

  return (
    <section
      className={cn(
        'flex flex-col gap-1 rounded-xl border border-border bg-card p-4',
        phase === 'live' && 'border-primary ring-1 ring-primary',
      )}
    >
      {phase === 'live' ? (
        <p className="font-semibold text-primary">
          {slot.tableLabel === null
            ? t(keys.tournament.participant.playingNow)
            : t(keys.tournament.participant.playingNowAt, {
                table: t(keys.tournament.table, { table: slot.tableLabel }),
              })}
        </p>
      ) : null}
      <LabelRow slot={slot} context={context} />
      <div className="text-xl leading-snug font-semibold text-balance">
        <Opponents side={other} context={context} against />
      </div>
      {scores ? (
        <p className="flex items-baseline gap-3 tabular-nums">
          <span className="text-muted-foreground">
            {t(
              context.pointsRace && !isForfeit(slot)
                ? keys.tournament.pointDetails
                : keys.tournament.frameDetails,
            )}
          </span>
          <span className="text-2xl font-semibold text-[var(--bone)]">
            {scores.score[mine]}:{scores.score[theirs]}
          </span>
          {scores.frame ? (
            <span className="text-lg text-amber">
              {scores.frame[mine]}:{scores.frame[theirs]}
            </span>
          ) : null}
        </p>
      ) : null}
      {other.kind === 'pending' ? <SourceState side={other} context={context} /> : null}
    </section>
  )
}

/** Where a win and a loss lead, and who waits there. */
function Branches({ slot, context }: { slot: TournamentSlot; context: Context }) {
  const t = useTranslator()

  return (
    <ul className="flex flex-col gap-3">
      {[
        { to: slot.winnerTo, win: true },
        { to: slot.loserTo, win: false },
      ].map(({ to, win }) => {
        let text: string
        let opponent: ReactNode = null

        if (to.kind === 'place') {
          const place = placeLabel(to.place)
          text = t(win ? keys.tournament.participant.winPlace : keys.tournament.participant.lossPlace, {
            place,
          })
        } else {
          const next = context.slots[to.slot - 1]

          text = t(win ? keys.tournament.participant.winTo : keys.tournament.participant.lossTo, {
            round: t(keys.tournament.rounds[next.roundKey]),
            slot: next.slotNumber,
          })

          opponent = (
            <div className="text-muted-foreground">
              <Opponents side={next.sides[opponentOf(to.side)]} context={context} against quiet />
            </div>
          )
        }

        return (
          <li key={win ? 'win' : 'loss'} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2">
            <span aria-hidden className={win ? 'text-primary' : 'text-muted-foreground'}>
              {win ? '✓' : '✕'}
            </span>
            <div className="flex flex-col">
              <span>{text}</span>
              {opponent}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** A finished match or bye, from this participant's side, with manual results' frames. */
function Played({ slot, context }: { slot: TournamentSlot; context: Context }) {
  const t = useTranslator()

  // Played slots come from this participant's path, so it holds a seat in each.
  const mine = seatOf(slot, context.participantId)

  if (mine === null) throw new Error(`${context.participantId} has no seat in slot ${slot.slotNumber}`)
  const theirs = opponentOf(mine)
  const bye = slotPhase(slot) === 'bye'
  const won = bye || slot.winnerSide === mine
  const frames = slot.framesWonBySeat
  // Only a manual result records a points race's points; a Live Match result keeps just the 1:0 frame.
  const points = context.pointsRace ? (slot.manualFrames?.[0] ?? null) : null
  const outcome = t(won ? keys.tournament.participant.won : keys.tournament.participant.lost)

  return (
    <li className="flex flex-col gap-1 border-b border-divider py-3 first:border-t">
      <LabelRow slot={slot} context={context} />
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
        <span className="min-w-0">
          {bye ? (
            <span className="text-muted-foreground italic">{t(keys.tournament.byeSide)}</span>
          ) : (
            <Opponents side={slot.sides[theirs]} context={context} />
          )}
        </span>
        <span className={cn('font-semibold tabular-nums', won ? 'text-primary' : 'text-muted-foreground')}>
          {bye ? (
            t(keys.tournament.participant.walkover)
          ) : context.pointsRace && !isForfeit(slot) ? (
            points ? (
              <>
                <span className="font-normal text-muted-foreground">{t(keys.tournament.pointDetails)}</span>{' '}
                {points[mine]}:{points[theirs]}
                <span className="sr-only"> {outcome}</span>
              </>
            ) : (
              outcome
            )
          ) : (
            <>
              {frames ? `${frames[mine]}:${frames[theirs]}` : null}
              <span className="sr-only"> {outcome}</span>
            </>
          )}
        </span>
      </div>
      {/* A points race's one frame of points is the score above. */}
      {slot.resultSource === 'manual' &&
      !context.pointsRace &&
      slot.manualFrames !== null &&
      slot.manualFrames.length > 0 ? (
        <p className="text-muted-foreground tabular-nums">
          {t(keys.tournament.participant.frames, {
            score: slot.manualFrames.map((frame) => `${frame[mine]}:${frame[theirs]}`).join(' · '),
          })}
        </p>
      ) : null}
    </li>
  )
}

/** Round and slot number, and the pill that opens the Live Match when there is one. */
function LabelRow({ slot, context }: { slot: TournamentSlot; context: Context }) {
  const t = useTranslator()

  return (
    <p className="flex items-center justify-between gap-3 text-muted-foreground">
      <span className="min-w-0">
        {t(keys.tournament.rounds[slot.roundKey])} · #{slot.slotNumber}
      </span>
      <MatchLink slot={slot} phase={slotPhase(slot)} matchUrl={context.matchUrl} className="py-0.5" />
    </p>
  )
}

/**
 * The participant on a side, or everyone who can still arrive there; each name opens its own page. With
 * `against`, the names follow the preposition; an empty side reads "no opponent" on its own.
 */
function Opponents({
  side,
  context,
  against = false,
  quiet = false,
}: {
  side: SlotSide
  context: Context
  against?: boolean
  quiet?: boolean
}) {
  const t = useTranslator()
  const candidates = sideCandidates(context.slots, side).filter((id) => id !== context.participantId)

  if (candidates.length === 0) return t(keys.tournament.participant.noOpponent)

  const prefix = against ? `${t(keys.tournament.participant.against)} ` : ''

  const link = (id: TournamentParticipantId, className?: string) => (
    <Link
      to={participantPath(context.base, id)}
      className={cn(
        'rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
        quiet && 'text-muted-foreground',
        className,
      )}
    >
      {context.participants.get(id)?.displayName}
    </Link>
  )

  if (candidates.length > NAMED_CANDIDATES)
    return (
      <details className="group">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
          <span className="transition-transform group-open:rotate-90" aria-hidden>
            ›
          </span>
          {prefix}
          {t(keys.tournament.participant.candidates, { count: candidates.length })}
        </summary>
        <ul className="flex flex-col pl-5 text-lg font-normal">
          {candidates.map((id) => (
            <li key={id}>{link(id, 'inline-flex min-h-10 items-center')}</li>
          ))}
        </ul>
      </details>
    )

  return (
    <>
      {prefix}
      {candidates.map((id, index) => (
        <span key={id}>
          {index > 0 ? (
            <span className="font-normal text-muted-foreground"> {t(keys.tournament.participant.or)} </span>
          ) : null}
          {link(id)}
        </span>
      ))}
    </>
  )
}

/**
 * How far the match that decides an open opponent has got. A live score reads in the source match's
 * seat order, with its participants, so it is clear who leads.
 */
function SourceState({ side, context }: { side: Extract<SlotSide, { kind: 'pending' }>; context: Context }) {
  const t = useTranslator()
  const source = context.slots[side.fromSlot - 1]
  const phase = slotPhase(source)

  const name = t(side.outcome === 'winner' ? keys.tournament.source.winner : keys.tournament.source.loser, {
    slot: side.fromSlot,
  })

  if (phase !== 'live')
    return (
      <p className="text-muted-foreground">{t(keys.tournament.participant.sourceWaiting, { source: name })}</p>
    )

  const table = source.tableLabel === null ? null : t(keys.tournament.table, { table: source.tableLabel })
  // Console matches have no live score; a live slot always has both participants.
  const scores = scoreFor(source, phase, context.gameKey)
  const { A, B } = source.sides

  if (scores === null || A.kind !== 'participant' || B.kind !== 'participant')
    return (
      <p className="text-muted-foreground">
        {table === null
          ? t(keys.tournament.participant.sourceLive, { source: name })
          : t(keys.tournament.participant.sourceLiveAt, { source: name, table })}
      </p>
    )

  const score = {
    source: name,
    first: context.participants.get(A.participantId)?.displayName,
    score: `${scores.score.A}:${scores.score.B}`,
    second: context.participants.get(B.participantId)?.displayName,
  }

  return (
    <p className="text-muted-foreground tabular-nums">
      {context.pointsRace && !isForfeit(source)
        ? table === null
          ? t(keys.tournament.participant.sourcePoints, score)
          : t(keys.tournament.participant.sourcePointsAt, { ...score, table })
        : table === null
          ? t(keys.tournament.participant.sourceScore, score)
          : t(keys.tournament.participant.sourceScoreAt, { ...score, table })}
    </p>
  )
}
