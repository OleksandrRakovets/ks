import { keys } from '@ks/i18n'
import { Link } from 'react-router'

import { Button } from '@/components/ui'
import { useTranslator } from '@/root'

export function RematchLink(props: { to: string | null }) {
  const t = useTranslator()

  if (props.to === null) return null

  return (
    <div className="shrink-0 px-4 py-3">
      <Button
        render={<Link to={props.to} prefetch="intent" />}
        variant="outline"
        size="touch"
        className="h-14 w-full text-lg font-semibold"
      >
        {t(keys.match.sparring.rematchSamePlayers)}
      </Button>
    </div>
  )
}
