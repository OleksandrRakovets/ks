import type { TournamentView } from '@ks/application'
import type { BySeatNumber } from '@ks/core'
import { isPointsRace, registry } from '@ks/gameplay/definitions'
import { Fragment, useState } from 'react'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import { ParticipantsTable, RoundTargetsForm, StandingsTable } from '@/features/superadmin/shared-panels'
import {
  ManualResultForm,
  type OrganizerSlot,
  type ParticipantNames,
  participantNames,
  PlayFields,
  sideName,
  StartSlotForm,
  useCloseOnSuccess,
} from '@/features/superadmin/slot-forms'
import {
  Button,
  buttonClass,
  Chip,
  CopyLinkButton,
  FINISH_REFUSALS,
  FormError,
  inputClass,
  Panel,
  RoundLabel,
  useConsoleAction,
} from '@/features/superadmin/ui'
import { isForfeit, placeLabel, slotPhase, type SlotPhase } from '@/features/tournament/presentation'
import { tournamentMatchUrl } from '@/features/tournament/urls'

type Filter = 'all' | 'ready' | 'live' | 'completed' | 'waiting'

export function ActiveWorkspace({
  tournament,
  now,
  origin,
}: {
  tournament: TournamentView
  now: number
  origin: string
}) {
  const names = participantNames(tournament)
  const maxPoints = registry[tournament.gameKey].meta.maxFrameTargetPoints
  const live = tournament.slots.filter((s) => slotPhase(s) === 'live')
  const active = tournament.status === 'active'

  return (
    <div className="flex flex-col gap-6">
      {active && !isPointsRace(tournament.gameKey) ? (
        <Panel title="Дистанція турів">
          <RoundTargetsForm tournament={tournament} compact />
        </Panel>
      ) : null}
      {active ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Panel title={`На столах зараз · ${live.length}`}>
            {live.length === 0 ? (
              <p className="text-slate-600">Жодного матчу наживо.</p>
            ) : (
              live.map((slot) => (
                <LiveSlotRow
                  // A new start of the same slot must not inherit an open form.
                  key={slot.liveMatchId ?? `${slot.slotNumber}:${slot.startedAt}`}
                  tournament={tournament}
                  slot={slot}
                  names={names}
                  maxPoints={maxPoints}
                  now={now}
                  origin={origin}
                />
              ))
            )}
          </Panel>
          <Panel title={`Черга запуску · ${tournament.dispatchQueue.length}`}>
            {tournament.dispatchQueue.length === 0 ? (
              <p className="text-slate-600">Немає готових матчів.</p>
            ) : (
              tournament.dispatchQueue.map((entry) => (
                <QueueRow
                  key={entry.slotNumber}
                  entry={entry}
                  names={names}
                  pointsRace={isPointsRace(tournament.gameKey)}
                />
              ))
            )}
          </Panel>
        </div>
      ) : null}
      <AllMatchesPanel tournament={tournament} names={names} maxPoints={maxPoints} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title="Учасники">
          <ParticipantsTable tournament={tournament} removable={false} />
        </Panel>
        <Panel title="Місця">
          <StandingsTable tournament={tournament} />
        </Panel>
      </div>
    </div>
  )
}

function wholeMinutes(ms: number) {
  return Math.floor(ms / 60_000)
}

function Pairing({
  slot,
  names,
  waitMsBySeat,
}: {
  slot: OrganizerSlot
  names: ParticipantNames
  waitMsBySeat?: BySeatNumber
}) {
  // A completed points race shows its points, as the public views do; a forfeit keeps its frames.
  const scores =
    slotPhase(slot) === 'completed' && slot.points && !isForfeit(slot) ? slot.points : slot.framesWonBySeat

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
      {(['A', 'B'] as const).map((seat) => {
        const side = slot.sides[seat]
        const score = scores?.[seat]
        const frame = slotPhase(slot) === 'live' ? slot.liveScore?.activeFrame?.pointsBySeat[seat] : undefined

        return (
          <div key={seat} className="contents">
            <span
              className={cn(
                'break-words',
                side.kind !== 'participant' && 'text-slate-500 italic',
                slot.winnerSide === seat && 'font-bold',
              )}
            >
              {side.kind === 'participant' ? (
                <span className="mr-2 text-slate-500 tabular-nums">{side.seed}</span>
              ) : null}
              {sideName(side, names)}
            </span>
            <span className="flex justify-end gap-2 tabular-nums">
              {frame === undefined ? null : <span className="text-amber-700">{frame}</span>}
              {score === undefined ? null : <span className="font-semibold">{score}</span>}
              {waitMsBySeat === undefined ? null : (
                <span className="text-slate-600">чекає {wholeMinutes(waitMsBySeat[seat])} хв</span>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function SlotTitle({ slot }: { slot: OrganizerSlot }) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-lg font-bold tabular-nums">#{slot.slotNumber}</span>
      <Chip>
        <RoundLabel roundKey={slot.roundKey} />
      </Chip>
    </span>
  )
}

function LiveSlotRow({
  tournament,
  slot,
  names,
  maxPoints,
  now,
  origin,
}: {
  tournament: TournamentView
  slot: OrganizerSlot
  names: ParticipantNames
  maxPoints: number
  now: number
  origin: string
}) {
  const discard = useConsoleAction()
  const [manual, setManual] = useState(false)

  const path =
    slot.liveMatchId === null
      ? null
      : tournamentMatchUrl(tournament.tournamentId, tournament.gameKey, slot.liveMatchId, 'uk')

  const minutes = slot.startedAt === null ? null : Math.max(0, wholeMinutes(now - slot.startedAt))

  return (
    <article className="flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
      <header className="flex flex-wrap items-center gap-2">
        <SlotTitle slot={slot} />
        <span className="flex items-center gap-1.5 font-medium text-emerald-700">
          <span className="size-2 animate-pulse rounded-full bg-emerald-600" aria-hidden />
          {path === null ? 'Грають · лише консоль' : 'Наживо'}
        </span>
        {minutes === null ? null : <span className="text-slate-600 tabular-nums">{minutes} хв</span>}
        <span className="ml-auto text-slate-600 tabular-nums">
          до {slot.effectiveTargets.matchTargetFrames}
        </span>
      </header>
      <Pairing slot={slot} names={names} />
      <div className="flex flex-wrap items-center gap-2">
        <TableLabelForm slot={slot} />
        {path === null ? null : (
          <>
            <CopyLinkButton url={new URL(path, origin).href} />
            <a
              href={`/superadmin/tournaments/${tournament.tournamentId}/qr/${slot.slotNumber}/`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass('secondary', 'sm')}
            >
              QR-код ↗
            </a>
            <Link to={path} className={buttonClass('ghost', 'sm')}>
              Рахунок →
            </Link>
          </>
        )}
        {!manual ? (
          <Button size="sm" onClick={() => setManual(true)}>
            Ввести рахунок вручну
          </Button>
        ) : null}
        <discard.fetcher.Form
          method="post"
          className="ml-auto"
          onSubmit={(event) => {
            if (
              !window.confirm(
                path === null && slot.savedScore === null
                  ? `Скасувати матч #${slot.slotNumber}? Матч повернеться в чергу.`
                  : `Скасувати матч #${slot.slotNumber}? Рахунок буде втрачено, матч повернеться в чергу.`,
              )
            )
              event.preventDefault()
          }}
        >
          <input type="hidden" name="intent" value="discard" />
          <input type="hidden" name="slot" value={slot.slotNumber} />
          <PlayFields slot={slot} />
          <Button type="submit" size="sm" tone="danger" disabled={discard.busy}>
            Скасувати матч
          </Button>
        </discard.fetcher.Form>
      </div>
      <FormError error={discard.error} />
      {manual ? (
        <ManualResultForm slot={slot} names={names} maxPoints={maxPoints} onDone={() => setManual(false)} />
      ) : null}
      <FinishForm slot={slot} />
    </article>
  )
}

/** Ends play with the saved score. The server decides whether it can; this only shows its answer. */
function FinishForm({ slot }: { slot: OrganizerSlot }) {
  const { fetcher, error, busy } = useConsoleAction()
  const finish = slot.finish
  const saved = slot.savedScore?.framesWonBySeat

  if (!finish) return null

  return (
    <fetcher.Form method="post" className="flex flex-col gap-2 border-t border-emerald-200 pt-3">
      <input type="hidden" name="intent" value="finish" />
      <input type="hidden" name="slot" value={slot.slotNumber} />
      <PlayFields slot={slot} />
      {/* The server finishes only with the score this page shows. */}
      {saved ? (
        <>
          <input type="hidden" name="framesWonA" value={saved.A} />
          <input type="hidden" name="framesWonB" value={saved.B} />
          {slot.savedScore.manualFrames?.map((frame, index) => (
            <Fragment key={index}>
              <input type="hidden" name="frameA" value={frame.A} />
              <input type="hidden" name="frameB" value={frame.B} />
            </Fragment>
          ))}
        </>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="submit" size="sm" tone="primary" disabled={!finish.ok || busy}>
          {busy ? 'Завершуємо…' : 'Завершити матч'}
        </Button>
        <span className="text-slate-600">
          {saved ? (
            <span className="font-semibold text-slate-900 tabular-nums">
              Збережений рахунок {saved.A}:{saved.B}.{' '}
            </span>
          ) : null}
          {finish.ok ? null : FINISH_REFUSALS[finish.reason]}
        </span>
      </div>
      <FormError error={error} />
    </fetcher.Form>
  )
}

function TableLabelForm({ slot }: { slot: OrganizerSlot }) {
  const { fetcher, error, busy } = useConsoleAction()

  return (
    <fetcher.Form method="post" className="flex items-center gap-1">
      <input type="hidden" name="intent" value="table" />
      <input type="hidden" name="slot" value={slot.slotNumber} />
      <label className="flex items-center gap-1">
        <span className="font-medium">Стіл</span>
        <input
          name="tableLabel"
          defaultValue={slot.tableLabel ?? ''}
          maxLength={6}
          className={cn(inputClass, 'h-9 w-24')}
          aria-invalid={error !== null}
        />
      </label>
      <Button type="submit" size="sm" disabled={busy}>
        ✓
      </Button>
    </fetcher.Form>
  )
}

function QueueRow({
  entry,
  names,
  pointsRace,
}: {
  entry: TournamentView['dispatchQueue'][number]
  names: ParticipantNames
  pointsRace: boolean
}) {
  const [open, setOpen] = useState(false)

  return (
    <article className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4">
      <header className="flex flex-wrap items-center gap-2">
        <SlotTitle slot={entry} />
        {entry.unblocksWaitingSlot ? <Chip tone="amber">Розблокує матч</Chip> : null}
        <span className="ml-auto text-slate-600 tabular-nums">
          до {entry.effectiveTargets.matchTargetFrames}
        </span>
      </header>
      <Pairing slot={entry} names={names} waitMsBySeat={entry.waitMsBySeat} />
      {open ? (
        <StartSlotForm slot={entry} pointsRace={pointsRace} onDone={() => setOpen(false)} />
      ) : (
        <Button className="w-fit" size="sm" tone="primary" onClick={() => setOpen(true)}>
          Почати
        </Button>
      )}
    </article>
  )
}

const PHASE_LABEL: Record<SlotPhase, string> = {
  live: 'Наживо',
  ready: 'Готовий',
  completed: 'Завершено',
  waiting: 'Очікує',
  bye: 'Автопрохід',
}

function AllMatchesPanel({
  tournament,
  names,
  maxPoints,
}: {
  tournament: TournamentView
  names: ParticipantNames
  maxPoints: number
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<number | null>(null)
  const close = () => setEditing(null)
  const visible = tournament.slots.filter((s) => filter === 'all' || slotPhase(s) === filter)

  const filters: ReadonlyArray<readonly [Filter, string]> = [
    ['all', 'Усі'],
    ['ready', 'Готові'],
    ['live', 'Наживо'],
    ['completed', 'Завершені'],
    ['waiting', 'Очікують'],
  ]

  return (
    <Panel
      title="Усі матчі сітки"
      action={
        <fieldset className="flex gap-1 rounded-lg bg-slate-100 p-1" aria-label="Фільтр матчів">
          {filters.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className="h-8 rounded-md px-3 font-medium text-slate-600 aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm"
            >
              {label}{' '}
              <span className="text-slate-400 tabular-nums">
                {tournament.slots.filter((s) => value === 'all' || slotPhase(s) === value).length}
              </span>
            </button>
          ))}
        </fieldset>
      }
    >
      {/* Every column but the actions keeps a gap, so a score never runs into the status. */}
      <table className="w-full border-collapse text-left [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4">
        <thead className="text-slate-500">
          <tr className="border-b border-slate-200">
            <th className="w-16 py-2 font-medium">#</th>
            <th className="w-16 py-2 font-medium">Тур</th>
            <th className="py-2 font-medium">Пари та рахунок</th>
            <th className="w-28 py-2 font-medium">Стан</th>
            <th className="w-36 py-2 font-medium">Далі</th>
            <th className="w-72 py-2">
              <span className="sr-only">Дії</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map((slot) => (
            <SlotTableRow
              key={slot.slotNumber}
              slot={slot}
              names={names}
              maxPoints={maxPoints}
              editing={editing === slot.slotNumber}
              onEdit={() => setEditing(slot.slotNumber)}
              onDone={close}
            />
          ))}
        </tbody>
      </table>
    </Panel>
  )
}

function SlotTableRow({
  slot,
  names,
  maxPoints,
  editing,
  onEdit,
  onDone,
}: {
  slot: OrganizerSlot
  names: ParticipantNames
  maxPoints: number
  editing: boolean
  onEdit: () => void
  onDone: () => void
}) {
  const clear = useConsoleAction()
  useCloseOnSuccess(clear.fetcher.state, clear.fetcher.data, onDone)
  const phase = slotPhase(slot)

  const next = [slot.winnerTo, slot.loserTo]
    .map((to, i) =>
      to.kind === 'slot' ? `${i ? '↓' : '→'} #${to.slot}` : `${i ? '↓' : '🏆'} ${placeLabel(to.place)}`,
    )
    .join('  ')

  return (
    <>
      <tr className={cn('border-b border-slate-100 align-top', phase === 'bye' && 'text-slate-500')}>
        <td className="py-2.5 font-semibold tabular-nums">#{slot.slotNumber}</td>
        <td className="py-2.5">
          <RoundLabel roundKey={slot.roundKey} />
        </td>
        <td className="py-2.5">
          <Pairing slot={slot} names={names} />
          {slot.resultSource === 'manual' ? (
            <span className="text-slate-500">
              вручну
              {/* A points race's one frame is the score beside the names. */}
              {slot.points === null && slot.manualFrames !== null && slot.manualFrames.length > 0
                ? ` · ${slot.manualFrames.map((f) => `${f.A}:${f.B}`).join(' · ')}`
                : ''}
            </span>
          ) : null}
        </td>
        <td className="py-2.5">
          <span
            className={cn(
              phase === 'live' && 'font-medium text-emerald-700',
              phase === 'ready' && 'font-medium',
            )}
          >
            {PHASE_LABEL[phase]}
          </span>
          {slot.tableLabel === null ? null : (
            <span className="block text-slate-500">Стіл {slot.tableLabel}</span>
          )}
        </td>
        <td className="py-2.5 whitespace-nowrap text-slate-600 tabular-nums">{phase === 'bye' ? '' : next}</td>
        <td className="py-2.5">
          {phase === 'completed' && !editing ? (
            <div className="flex flex-col items-end gap-1">
              <div className="flex justify-end gap-1">
                <Button size="sm" onClick={onEdit}>
                  Змінити рахунок
                </Button>
                <clear.fetcher.Form
                  method="post"
                  onSubmit={(event) => {
                    if (!window.confirm(`Скинути результат #${slot.slotNumber}?`)) event.preventDefault()
                  }}
                >
                  <input type="hidden" name="intent" value="clear" />
                  <input type="hidden" name="slot" value={slot.slotNumber} />
                  <Button
                    type="submit"
                    size="sm"
                    tone="danger"
                    disabled={!slot.canChangeOutcome || clear.busy}
                    title={slot.canChangeOutcome ? undefined : 'Наступні матчі вже почались або завершились'}
                  >
                    Скинути результат
                  </Button>
                </clear.fetcher.Form>
              </div>
              {!slot.canChangeOutcome ? (
                <span className="text-right text-[15px] text-slate-500">
                  Переможця не змінити: наступні матчі вже грають
                </span>
              ) : null}
              <FormError error={clear.error} />
            </div>
          ) : null}
        </td>
      </tr>
      {phase === 'completed' && editing ? (
        <tr className="border-b border-slate-100">
          <td colSpan={6} className="py-3">
            <ManualResultForm slot={slot} names={names} maxPoints={maxPoints} onDone={onDone} />
          </td>
        </tr>
      ) : null}
    </>
  )
}
