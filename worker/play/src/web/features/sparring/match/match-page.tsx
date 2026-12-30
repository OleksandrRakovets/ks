import { type Control, type ControlSections, groupControlsIntoSections, type MatchCommand } from '@ks/core'
import type { GameKey, GamePresentationFor } from '@ks/gameplay/definitions'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useFetcher } from 'react-router'

import { matchCommandForm, useControlLiveRevalidation } from '@/features/sparring/match/live'
import { controlEffect, controlLabel } from '@/features/sparring/match/renderers/control-copy'
import type { MatchControlRendererProps } from '@/features/sparring/match/renderers/types'
import { ResultPanel } from '@/features/sparring/match/result-panel'
import { presentResult } from '@/features/sparring/match/result-presentation'
import { ControlPanel } from '@/features/sparring/match/shell/control-panel'
import { type ControlPresentation, ControlStack } from '@/features/sparring/match/shell/control-stack'
import { LastCommandBar } from '@/features/sparring/match/shell/last-command-bar'
import { OverflowSheet } from '@/features/sparring/match/shell/overflow-sheet'
import { RematchLink } from '@/features/sparring/match/shell/rematch-link'
import { ActiveSurface, FinishedSurface } from '@/features/sparring/match/shell/surfaces'
import type {
  ActiveMatchData,
  ControlActionData,
  FinishedMatchData,
  MatchPageData,
  MatchPageLinks,
} from '@/features/sparring/match/types'
import { useTranslator } from '@/root'

export function MatchPage<K extends GameKey>(props: {
  data: MatchPageData<K>
  renderer: (props: MatchControlRendererProps<GamePresentationFor<K>>) => ReactNode
}) {
  if (props.data.page === 'result') {
    return <ResultPage data={props.data.match} links={props.data.links} />
  }

  return <ControlPage data={props.data.match} links={props.data.links} renderer={props.renderer} />
}

function ControlPage<K extends GameKey>(props: {
  data: ActiveMatchData<K>
  links: MatchPageLinks
  renderer: (props: MatchControlRendererProps<GamePresentationFor<K>>) => ReactNode
}) {
  const t = useTranslator()
  const fetcher = useFetcher<ControlActionData>()
  const discardFetcher = useFetcher<ControlActionData>()
  const discarding = discardFetcher.state !== 'idle'
  const markLocalSubmit = useControlLiveRevalidation(props.data, props.links.live, fetcher, discarding)
  const sections = groupControlsIntoSections(props.data.controls)
  const submitting = fetcher.state !== 'idle' || discarding
  const failure = [discardFetcher.data, fetcher.data].find((data) => data?.ok === false)

  function submitCommand(command: MatchCommand) {
    markLocalSubmit()
    void fetcher.submit(matchCommandForm(command), { method: 'post' })
  }

  function discardMatch() {
    markLocalSubmit()
    void discardFetcher.submit({ intent: 'discard' }, { method: 'post' })
  }

  return (
    <ActiveSurface
      active="primary"
      layout="fixed"
      data={props.data}
      links={props.links}
      headerControl={
        <OverflowSheet
          controls={sections.tertiary}
          names={{ A: props.data.participants.A.displayName, B: props.data.participants.B.displayName }}
          submitting={submitting}
          onSubmit={submitCommand}
          onDiscard={discardMatch}
        />
      }
      footer={
        props.data.lastCommand ? (
          <LastCommandBar entry={props.data.lastCommand} submitting={submitting} onSubmit={submitCommand} />
        ) : null
      }
    >
      <ControlPanel errorLabel={failure?.ok === false ? t(failure.errorKey) : undefined}>
        {props.data.controlPhase === 'frame-active' ? (
          <props.renderer
            game={props.data.game}
            controls={props.data.controls}
            sections={sections}
            participants={props.data.participants}
            submitting={submitting}
            onSubmitCommand={submitCommand}
          />
        ) : (
          <BetweenFramesControls sections={sections} t={t} submitting={submitting} onSubmit={submitCommand} />
        )}
      </ControlPanel>
    </ActiveSurface>
  )
}

function ResultPage({ data, links }: { data: FinishedMatchData; links: MatchPageLinks }) {
  const t = useTranslator()

  return (
    <FinishedSurface active="primary" data={data} links={links} footer={<RematchLink to={links.rematch} />}>
      <ResultPanel presentation={presentResult(data, t)} tournament={data.tournament} />
    </FinishedSurface>
  )
}

/**
 * The complete match-level control phase after a frame ends. This is separate from tertiary
 * controls, which remain available in the shell's overflow menu during gameplay phases.
 */
function BetweenFramesControls(props: {
  sections: ControlSections
  t: TFunction
  submitting: boolean
  onSubmit: (command: MatchCommand) => void
}) {
  return (
    <ControlStack
      sections={props.sections}
      renderControl={(control) => betweenFramesControlPresentation(props.t, control)}
      submitting={props.submitting}
      onSubmit={props.onSubmit}
    />
  )
}

function betweenFramesControlPresentation(t: TFunction, control: Control): ControlPresentation {
  const label = controlLabel(t, control)

  return {
    label,
    visibleLabel: label,
    effect: controlEffect(t, control),
  }
}
