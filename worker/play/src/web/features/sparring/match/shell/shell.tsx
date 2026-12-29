import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { AppShell } from '@/components/app-shell'
import { BottomTabs } from '@/components/bottom-tabs'
import { cn } from '@/components/ui/utils'

export type ShellNavigation = {
  label: string
  primary: { to: string; label: string }
  protocol: { to: string; label: string }
}

/**
 * Active pages use the distraction-free match header whose ✕ is the only exit; finished pages return
 * to the App Shell header.
 */
export type ShellHeader =
  | {
      kind: 'match'
      title: string
      rule: string
      exit: { to: string; label: string }
      control?: ReactNode
    }
  | { kind: 'app' }

/**
 * Reading pages scroll the window, so the board, body, and footer move together under sticky headers and tabs;
 * fixed Control pages keep all three in the viewport.
 */
export function Shell(props: {
  active: 'primary' | 'protocol'
  layout: 'fixed' | 'reading'
  header: ShellHeader
  navigation: ShellNavigation
  board: ReactNode
  footer?: ReactNode
  children: ReactNode
}) {
  const isReadingLayout = props.layout === 'reading'

  // Sticky headers and tabs need the window as their scroll container, so reading pages clip no overflow.
  const surface = (
    <main
      className={cn(
        'mx-auto flex w-full max-w-match flex-col bg-background text-foreground',
        isReadingLayout
          ? cn('flex-1', props.header.kind === 'match' && 'min-h-dvh')
          : cn('overflow-hidden', props.header.kind === 'app' ? 'min-h-0 flex-1' : 'h-dvh'),
      )}
    >
      {props.header.kind === 'match' ? <MatchHeader {...props.header} /> : null}

      <div className={isReadingLayout ? 'flex-1' : 'flex min-h-0 flex-1 flex-col overflow-hidden'}>
        {props.board}
        <div className={isReadingLayout ? undefined : 'flex min-h-0 flex-1 flex-col'}>{props.children}</div>
        {props.footer}
      </div>

      <BottomTabs
        label={props.navigation.label}
        className={isReadingLayout ? 'sticky bottom-0 z-40' : undefined}
        tabs={[
          { ...props.navigation.primary, active: props.active === 'primary' },
          { ...props.navigation.protocol, active: props.active === 'protocol' },
        ]}
      />
    </main>
  )

  if (props.header.kind === 'match') return surface

  return (
    <div className={cn('flex flex-col', isReadingLayout ? 'min-h-dvh' : 'h-dvh overflow-hidden')}>
      <AppShell />
      {surface}
    </div>
  )
}

function MatchHeader(props: Extract<ShellHeader, { kind: 'match' }>) {
  // iOS Home Screen apps tint the status bar from an opaque sticky or fixed element at the top edge;
  // without one, the system blur spreads over this header.
  return (
    <header className="sticky top-0 z-40 flex h-[52px] shrink-0 items-center gap-3 bg-background px-1.5">
      <Link
        to={props.exit.to}
        aria-label={props.exit.label}
        className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-overlay hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <CloseIcon />
      </Link>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
        <strong className="truncate text-[17px] leading-none font-semibold">{props.title}</strong>
        {props.rule ? <span className="shrink-0 text-base leading-none">{props.rule}</span> : null}
      </div>
      {props.control ?? <span aria-hidden className="size-11 shrink-0" />}
    </header>
  )
}

function CloseIcon() {
  return (
    <svg aria-hidden className="size-5" viewBox="0 0 20 20" fill="none">
      <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
