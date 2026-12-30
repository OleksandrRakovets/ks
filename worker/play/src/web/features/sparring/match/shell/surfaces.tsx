import type { GameKey } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'
import type { TFunction } from 'i18next'
import type { ComponentProps, ReactNode } from 'react'

import { Board } from '@/features/sparring/match/shell/board'
import { presentActiveSurface, presentFinishedBoard } from '@/features/sparring/match/shell/presentation'
import { Shell, type ShellNavigation } from '@/features/sparring/match/shell/shell'
import type {
  ActiveMatchData,
  ActiveProtocolData,
  FinishedSurfaceData,
  MatchPageLinks,
} from '@/features/sparring/match/types'
import { useTranslator } from '@/root'

type SurfaceContent = Pick<ComponentProps<typeof Shell>, 'active' | 'children' | 'footer'> & {
  links: MatchPageLinks
}

export function ActiveSurface<K extends GameKey>(
  props: SurfaceContent & {
    data: ActiveMatchData<K> | ActiveProtocolData<K>
    layout: 'fixed' | 'reading'
    headerControl?: ReactNode
  },
) {
  const t = useTranslator()
  const presentation = presentActiveSurface(props.data, t)

  return (
    <Shell
      active={props.active}
      layout={props.layout}
      header={{
        kind: 'match',
        ...presentation.header,
        exit: { to: props.links.exit, label: t(keys.match.control.exit) },
        control: props.headerControl,
      }}
      navigation={navigationFor(props.links, t, t(keys.match.sparring.tabControl))}
      board={<Board presentation={presentation.board} />}
      footer={props.footer}
    >
      {props.children}
    </Shell>
  )
}

export function FinishedSurface(props: SurfaceContent & { data: FinishedSurfaceData }) {
  const t = useTranslator()
  const board = presentFinishedBoard(props.data, t)

  return (
    <Shell
      active={props.active}
      layout="reading"
      header={{ kind: 'app' }}
      navigation={navigationFor(props.links, t, t(keys.match.result.tabResult))}
      board={<Board presentation={board} />}
      footer={props.footer}
    >
      {props.children}
    </Shell>
  )
}

function navigationFor(links: MatchPageLinks, t: TFunction, primaryLabel: string): ShellNavigation {
  return {
    label: t(keys.appTitle),
    primary: { to: links.match, label: primaryLabel },
    protocol: { to: links.protocol, label: t(keys.match.sparring.tabProtocol) },
  }
}
