import { type MatchScorePollEntry, MatchScorePollResponse } from '@ks/application'
import type { MatchId } from '@ks/core'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRevalidator } from 'react-router'
import * as v from 'valibot'

import { LiveListController } from '@/features/sparring/matches/live-list-controller'
import type { TournamentSlot } from '@/features/tournament/presentation'

/**
 * Keeps an active tournament's live slot scores fresh between loader reads. Polls the live score API
 * for slots on a table, revalidates the bracket when one of them finishes or disappears, and rereads
 * the whole tournament on the live list's membership cadence so newly started matches appear.
 * Overrides belong to one loader projection; a newer projection replaces them.
 */
export function useLiveSlots<Slot extends TournamentSlot>(
  slots: ReadonlyArray<Slot>,
  enabled: boolean,
): ReadonlyArray<Slot> {
  const [overrides, setOverrides] = useState(() => ({
    source: slots,
    scores: new Map<MatchId, MatchScorePollEntry>(),
  }))

  const { revalidate } = useRevalidator()
  const live = useMemo(() => liveMatchIds(slots), [slots])
  const current = useRef({ live, slots, revalidate })
  useLayoutEffect(() => {
    current.current = { live, slots, revalidate }
  }, [live, slots, revalidate])
  const controller = useRef<LiveListController>(null)

  useEffect(() => {
    if (!enabled) return undefined

    const scheduler = new LiveListController({
      hasScores: () => current.current.live.length > 0,
      readFullList: async () => current.current.revalidate(),
      readScores: async (signal) => {
        const { live: requested, slots: source } = current.current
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

        setOverrides((previous) => {
          const scores = new Map(previous.source === source ? previous.scores : [])

          for (const entry of result.output.matches) {
            const known = scores.get(entry.matchId)

            if (!known || entry.latestSeq >= known.latestSeq) scores.set(entry.matchId, entry)
          }

          return { source, scores }
        })

        // A finished match advances the bracket, which only the loader can project.
        if (result.output.matches.some((entry) => entry.status === 'finished'))
          controller.current?.demandFullRead()
      },
    })

    controller.current = scheduler
    scheduler.start()

    return () => {
      scheduler.dispose()
      controller.current = null
    }
  }, [enabled])

  useEffect(() => {
    controller.current?.snapshot()
  }, [live])

  return useMemo(() => {
    if (overrides.source !== slots || overrides.scores.size === 0) return slots

    return slots.map((slot) => {
      const entry = slot.liveMatchId !== null ? overrides.scores.get(slot.liveMatchId) : undefined

      return entry?.status === 'active'
        ? { ...slot, liveScore: entry.score, framesWonBySeat: entry.score.framesWonBySeat }
        : slot
    })
  }, [overrides, slots])
}

function liveMatchIds(slots: ReadonlyArray<TournamentSlot>): ReadonlyArray<MatchId> {
  return slots.flatMap((slot) =>
    slot.liveMatchId !== null && slot.resultSource === null ? [slot.liveMatchId] : [],
  )
}
