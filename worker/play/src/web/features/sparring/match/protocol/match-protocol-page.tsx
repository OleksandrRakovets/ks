import { type GameKey, isPointsRace } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'

import { useProtocolLiveRevalidation } from '@/features/sparring/match/live'
import { ProtocolPanel } from '@/features/sparring/match/protocol/protocol-panel'
import { ActiveSurface, FinishedSurface } from '@/features/sparring/match/shell/surfaces'
import type { ProtocolPageData } from '@/features/sparring/match/types'
import { useTranslator } from '@/root'

export function MatchProtocolPage<K extends GameKey>(props: { data: ProtocolPageData<K> }) {
  const t = useTranslator()
  useProtocolLiveRevalidation(props.data.match, props.data.links.live)

  const { match } = props.data

  const content = (
    <ProtocolPanel
      rows={match.protocolRows}
      names={{ A: match.participants.A.displayName, B: match.participants.B.displayName }}
      showsFrames={!isPointsRace(match.gameKey)}
      emptyLabel={t(keys.match.sparring.protocolEmpty)}
      newestFirst={props.data.page !== 'result'}
    />
  )

  if (props.data.page === 'result') {
    return (
      <FinishedSurface active="protocol" data={props.data.match} links={props.data.links}>
        {content}
      </FinishedSurface>
    )
  }

  return (
    <ActiveSurface active="protocol" layout="reading" data={props.data.match} links={props.data.links}>
      {content}
    </ActiveSurface>
  )
}
