import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'

export type BottomTab = Readonly<{ to: string; label: ReactNode; active: boolean }>

/** The bottom tab bar shared by match pages and tournament pages: equal tabs, the active one raised. */
export function BottomTabs({
  label,
  tabs,
  className,
}: {
  label: string
  tabs: ReadonlyArray<BottomTab>
  className?: string
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        'grid h-14 shrink-0 auto-cols-fr grid-flow-col gap-1 bg-background px-2 py-1.5',
        className,
      )}
    >
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          aria-current={tab.active ? 'page' : undefined}
          className={cn(
            'flex items-center justify-center gap-2 rounded-lg text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            tab.active ? 'bg-overlay text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
