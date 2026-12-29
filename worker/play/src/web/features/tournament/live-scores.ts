import { MatchScorePollResponse, type ScoreUpdate, TournamentRevision } from '@ks/application'
import type { MatchId, TournamentId } from '@ks/core'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRevalidator } from 'react-router'
import * as v from 'valibot'

import { TournamentLiveController } from '@/features/tournament/live-controller'
import type { TournamentSlot } from '@/features/tournament/presentation'

/**
 * Keeps an active tournament's slots fresh between loader reads through `TournamentLiveController`.
 * A pushed or polled score replaces the loader's only when it is newer, and survives later loader
 * reads that have not caught up with it. A registration follows only its revision.
 */
export function useLiveSlots<Slot extends TournamentSlot>(
  tournament: Readonly<{
    tournamentId: TournamentId
    revision: number
    status: string
    slots: ReadonlyArray<Slot>
  }>,
  periodicRead: 'revision' | 'full',
): ReadonlyArray<Slot> {
  const { tournamentId, revision, slots } = tournament
  const enabled = tournament.status === 'active' || tournament.status === 'registration'
  const [scores, setScores] = useState<ReadonlyMap<MatchId, ScoreUpdate>>(() => new Map())
  const { revalidate } = useRevalidator()
  const live = useMemo(() => liveMatchIds(slots), [slots])
  const current = useRef({ live, revision, revalidate })
  useLayoutEffect(() => {
    current.current = { live, revision, revalidate }
  }, [live, revision, revalidate])
  const controller = useRef<TournamentLiveController>(null)

  useEffect(() => {
    if (!enabled) return undefined

    const update = (entries: ReadonlyArray<ScoreUpdate>) => {
      setScores((previous) => {
        const next = new Map(previous)

        for (const entry of entries) {
          const known = next.get(entry.matchId)

          if (!known || entry.latestSeq > known.latestSeq) next.set(entry.matchId, entry)
        }

        return next
      })
    }

    const feed = new TournamentLiveController({
      tournamentId,
      hasScores: () => current.current.live.length > 0,
      readFullList: async () => current.current.revalidate(),
      revision: () => current.current.revision,
      ...(periodicRead === 'revision' && {
        readRevision: (signal: AbortSignal) => readRevision(tournamentId, signal),
      }),
      onScore: (entry) => update([entry]),
      readScores: async (signal) => {
        const requested = current.current.live
        const search = new URLSearchParams()

        for (const matchId of requested) search.append('matchId', matchId)

        const response = await fetch(`/api/sparring-matches/live-scores/?${search}`, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal,
        })

        if (response.status === 404) {
          // A discarded match returns its slot to the queue; only the loader can show that.
          if (!signal.aborted) controller.current?.demandFullRead()

          return
        }

        if (!response.ok) throw new Error('Tournament score polling failed')
        const result = v.safeParse(MatchScorePollResponse, await response.json())

        if (
          !result.success ||
          result.output.matches.length !== requested.length ||
          result.output.matches.some((entry, i) => entry.matchId !== requested[i])
        )
          throw new Error('Invalid tournament score polling response')

        if (signal.aborted) return

        update(result.output.matches.filter((entry) => entry.status === 'active'))

        // A finished match advances the bracket, which only the loader can project.
        if (result.output.matches.some((entry) => entry.status === 'finished'))
          controller.current?.demandFullRead()
      },
    })

    controller.current = feed
    feed.start()

    return () => {
      feed.dispose()
      controller.current = null
    }
  }, [enabled, tournamentId, periodicRead])

  useEffect(() => {
    controller.current?.snapshot()
  }, [live])

  return useMemo(
    () =>
      slots.map((slot) => {
        const entry = slot.liveMatchId && !slot.resultSource ? scores.get(slot.liveMatchId) : undefined

        return entry && entry.latestSeq > (slot.liveSeq ?? -1)
          ? { ...slot, liveScore: entry.score, framesWonBySeat: entry.score.framesWonBySeat }
          : slot
      }),
    [scores, slots],
  )
}

const noSlots: ReadonlyArray<TournamentSlot> = []

/** Follows a published registration's revision, so entrant changes appear without a reload. */
export function useLiveRegistration(tournament: Readonly<{ tournamentId: TournamentId; revision: number }>) {
  useLiveSlots({ ...tournament, status: 'registration', slots: noSlots }, 'revision')
}

async function readRevision(tournamentId: TournamentId, signal: AbortSignal): Promise<number> {
  const response = await fetch(`/api/tournament/${tournamentId}/revision/`, { cache: 'no-store', signal })

  if (!response.ok) throw new Error('Tournament revision check failed')

  return v.parse(TournamentRevision, await response.json()).revision
}

function liveMatchIds(slots: ReadonlyArray<TournamentSlot>): ReadonlyArray<MatchId> {
  return slots.flatMap((slot) =>
    slot.liveMatchId !== null && slot.resultSource === null ? [slot.liveMatchId] : [],
  )
}
