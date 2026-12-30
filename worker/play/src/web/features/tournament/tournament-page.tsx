import type { PublicDrawnView, PublicRegistrationView, PublicTournamentView } from '@ks/application'
import { keys } from '@ks/i18n'
import { Link, useNavigate } from 'react-router'

import { BottomTabs } from '@/components/bottom-tabs'
import { Badge, SegmentedNavigation, SegmentedNavigationLink } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { BracketSheet } from '@/features/tournament/bracket-sheet'
import { useLiveRegistration, useLiveSlots } from '@/features/tournament/live-scores'
import { ParticipantsTab } from '@/features/tournament/participants-tab'
import { formatLabel, participantPath, slotPhase, statusBadge } from '@/features/tournament/presentation'
import { ScheduleTab } from '@/features/tournament/schedule-tab'
import type { SlotCardContext } from '@/features/tournament/slot-card'
import { tournamentMatchUrl } from '@/features/tournament/urls'
import { localizedPath } from '@/i18n'
import { useRootLocale, useTranslator } from '@/root'

const pageClass =
  'mx-auto flex w-full max-w-app flex-1 flex-col gap-4 px-4 pt-2 lg:max-w-[1440px] lg:px-8 lg:pb-4'

/**
 * A tournament's public page: Сітка, Розклад and Учасники, on a bottom tab bar on phones and top tabs
 * on desktop. Until the draw only Учасники exists.
 */
export function TournamentPage({
  tournament,
  tab,
}: {
  tournament: PublicTournamentView
  tab: 'bracket' | 'schedule' | 'participants'
}) {
  return tournament.status === 'registration' ? (
    <RegistrationPage tournament={tournament} />
  ) : (
    <DrawnPage tournament={tournament} tab={tab} />
  )
}

/** A single list needs no navigation. */
function RegistrationPage({ tournament }: { tournament: PublicRegistrationView }) {
  useLiveRegistration(tournament.tournamentId, tournament.revision)
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, useRootLocale())

  return (
    <main className={pageClass}>
      <TournamentHeader tournament={tournament} compact={false} />
      <ParticipantsTab tournament={tournament} slots={[]} base={base} />
    </main>
  )
}

function DrawnPage({
  tournament,
  tab,
}: {
  tournament: PublicDrawnView
  tab: 'bracket' | 'schedule' | 'participants'
}) {
  const t = useTranslator()
  const slots = useLiveSlots(tournament, 'revision')

  const participants = new Map(tournament.participants.map((e) => [e.participantId, e]))

  const locale = useRootLocale()
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, locale)
  const navigate = useNavigate()
  const bracket = tab === 'bracket'

  const tabs = [
    { id: 'bracket', to: base, label: t(keys.tournament.tabs.bracket) },
    {
      id: 'schedule',
      to: `${base}schedule/`,
      label: (
        <>
          {slots.some((s) => slotPhase(s) === 'live') ? (
            <span className="size-2 rounded-full bg-primary" aria-hidden />
          ) : null}
          {t(keys.tournament.tabs.schedule)}
        </>
      ),
    },
    { id: 'participants', to: `${base}participants/`, label: t(keys.tournament.tabs.participants) },
  ]

  const context: SlotCardContext = {
    gameKey: tournament.gameKey,
    participants,
    onJump: (n) => {
      void navigate(`${base}#slot-${n}`)
    },
    participantUrl: (participantId) => participantPath(base, participantId),
    matchUrl: (matchId) => tournamentMatchUrl(tournament.tournamentId, tournament.gameKey, matchId, locale),
  }

  return (
    <main
      // The sheet fills the viewport and handles its own gestures; the other tabs scroll the window.
      data-fixed-viewport={bracket ? '' : undefined}
      className={cn(pageClass, bracket && 'min-h-0 gap-2 max-lg:px-0 max-lg:pt-0 lg:gap-4')}
    >
      <TournamentHeader tournament={tournament} compact={bracket} />
      <SegmentedNavigation aria-label={t(keys.tournament.tabs.label)} className="hidden grid-cols-3 lg:grid">
        {tabs.map((item) => (
          <SegmentedNavigationLink
            key={item.id}
            active={tab === item.id}
            className="h-11 gap-2 px-5"
            render={<Link to={item.to} />}
          >
            {item.label}
          </SegmentedNavigationLink>
        ))}
      </SegmentedNavigation>
      {bracket ? (
        <BracketSheet template={tournament.template} slots={slots} context={context} />
      ) : tab === 'schedule' ? (
        <ScheduleTab slots={slots} context={context} />
      ) : (
        <ParticipantsTab tournament={tournament} slots={slots} base={base} />
      )}
      <div
        className={cn(
          'sticky bottom-0 z-20 -mx-4 mt-auto bg-background pb-[env(safe-area-inset-bottom,0px)] lg:hidden',
          bracket && 'mx-0',
        )}
      >
        <BottomTabs
          label={t(keys.tournament.tabs.label)}
          tabs={tabs.map((item) => ({ to: item.to, label: item.label, active: item.id === tab }))}
        />
      </div>
    </main>
  )
}

/** On a phone the bracket keeps only the title, so the sheet gets the height. */
function TournamentHeader({ tournament, compact }: { tournament: PublicTournamentView; compact: boolean }) {
  const t = useTranslator()
  const count = tournament.participants.length
  const badge = statusBadge(tournament.status)

  return (
    <header className={cn('flex flex-col gap-2', compact && 'max-lg:px-4')}>
      <h1
        className={cn(
          'text-[28px] leading-tight font-bold tracking-[-0.02em] text-balance lg:text-[32px]',
          compact && 'max-lg:truncate max-lg:text-xl max-lg:text-nowrap',
        )}
      >
        {tournament.title}
      </h1>
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-2 gap-y-1.5 text-muted-foreground',
          compact && 'max-lg:hidden',
        )}
      >
        <Badge variant={badge.variant}>{t(badge.label)}</Badge>
        <span>{tournament.gameTitle}</span>
        {/* The format can still change until the draw. */}
        {tournament.status === 'registration' ? null : (
          <>
            <span aria-hidden>·</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatLabel(tournament.bracketFormat)}
            </span>
          </>
        )}
        <span aria-hidden>·</span>
        <span>
          {t(
            tournament.participantMode === 'pairs' ? keys.tournament.mode.pairs : keys.tournament.mode.singles,
          )}
        </span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">
          {t(
            tournament.participantMode === 'pairs' ? keys.tournament.pairCount : keys.tournament.playerCount,
            {
              count,
            },
          )}
        </span>
      </div>
    </header>
  )
}
