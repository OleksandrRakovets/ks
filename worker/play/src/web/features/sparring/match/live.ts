import type { MatchReadFacts } from '@ks/application'
import type { MatchCommand } from '@ks/core'
import { keys } from '@ks/i18n'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useRevalidator } from 'react-router'

import { MatchLiveController } from '@/features/sparring/match/live-controller'
import type { ControlActionData } from '@/features/sparring/match/types'

export function matchCommandForm(command: MatchCommand) {
  return { command: JSON.stringify(command) }
}

/**
 * Wires Control-page loader facts and the local submission lifecycle into one live controller.
 * The returned callback must run before submitting a Command or discard, closing the small interval
 * before React exposes fetcher.state. Accepted Commands still use Router's normal post-action loader read.
 */
export function useControlLiveRevalidation(
  facts: Pick<MatchReadFacts, 'matchId' | 'lifecycle' | 'latestSeq'>,
  livePath: string,
  fetcher: { state: string; data?: ControlActionData },
  discarding: boolean,
): () => void {
  // Discard is also a local submission: its terminal socket close must not read the page into a 404
  // before the redirect arrives.
  const controller = useMatchLiveController(facts, livePath, 'control', fetcher.state !== 'idle' || discarding)

  useEffect(() => {
    if (fetcher.data?.ok === false && fetcher.data.errorKey === keys.match.control.correctionUnavailable) {
      controller.current?.forceRead()
    }
  }, [fetcher.data, controller])

  return () => controller.current?.setSubmitting(true)
}

/** Wires active Protocol pages to the same match freshness rules, without a submission gate. */
export function useProtocolLiveRevalidation(
  facts: Pick<MatchReadFacts, 'matchId' | 'lifecycle' | 'latestSeq'>,
  livePath: string,
): void {
  useMatchLiveController(facts, livePath, 'protocol', false)
}

function useMatchLiveController(
  facts: Pick<MatchReadFacts, 'matchId' | 'lifecycle' | 'latestSeq'>,
  livePath: string,
  pageKind: 'control' | 'protocol',
  submitting: boolean,
) {
  const { matchId, lifecycle, latestSeq } = facts
  const { revalidate } = useRevalidator()
  const current = useRef({ revalidate, facts, submitting })
  const committedReads = useRef(new Set<() => void>())

  useLayoutEffect(() => {
    current.current = { revalidate, facts, submitting }
  }, [revalidate, facts, submitting])

  useLayoutEffect(() => {
    // Router's revalidate promise means its state was updated, not that React has committed the
    // projection. Each new loader result has a new facts object, including equal-cursor reads.
    // Complete GETs only after that commit, otherwise the controller still sees the old cursor
    // and immediately requests a redundant GET. This also works when commit precedes the promise.
    for (const complete of committedReads.current) complete()
    committedReads.current.clear()
  }, [facts])
  const controller = useRef<MatchLiveController>(null)

  useLayoutEffect(() => {
    // The controller owns imperative listeners/timers, so its lifetime follows the DOM commit.
    // Passive cleanup can lag behind a visible Result projection; a foreground event or timer
    // in that gap would still reach the active controller and start an unnecessary loader GET.
    if (lifecycle !== 'active') return undefined
    const completions = committedReads.current
    let disposed = false

    const live = new MatchLiveController(
      matchId,
      livePath,
      pageKind,
      current.current.facts.latestSeq,
      async () => {
        const previousFacts = current.current.facts
        await current.current.revalidate()

        if (disposed) return

        if (current.current.facts === previousFacts) {
          await new Promise<void>((resolve) => {
            completions.add(resolve)
          })
        }

        live.snapshot(current.current.facts.latestSeq)
      },
    )

    controller.current = live
    live.setSubmitting(current.current.submitting)
    live.start()

    return () => {
      disposed = true
      live.dispose()
      controller.current = null

      // A loader error or Result transition unmounts this active owner. Release commit waiters;
      // disposed-controller guards make their late completions inert, without retaining closures.
      for (const complete of completions) complete()
      completions.clear()
    }
  }, [matchId, livePath, lifecycle, pageKind])

  useEffect(() => {
    controller.current?.snapshot(latestSeq)
    controller.current?.setSubmitting(submitting)
  }, [latestSeq, submitting])

  return controller
}
