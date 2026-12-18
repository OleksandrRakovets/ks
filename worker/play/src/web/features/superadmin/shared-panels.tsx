import { defaultEntrantDisplayName, type TournamentView } from '@ks/application'
import type { TournamentEntrantId } from '@ks/core'
import { useState } from 'react'

import { useCloseOnSuccess } from '@/features/superadmin/slot-forms'
import { Button, FormError, inputClass, useConsoleAction } from '@/features/superadmin/ui'
import { placeLabel } from '@/features/tournament/presentation'

/** Per-round races and frame points. Live changes reach only matches that have not started yet. */
export function RoundTargetsForm({
  tournament,
  compact = false,
}: {
  tournament: TournamentView
  compact?: boolean
}) {
  const { fetcher, error, busy } = useConsoleAction()
  const singleFrame = tournament.gameKey === 'free-pyramid-long'

  return (
    <fetcher.Form method="post" className="flex flex-col gap-3">
      <input type="hidden" name="intent" value="targets" />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-28 flex-col gap-1">
          <span className="font-medium">Очки в партії</span>
          <input
            name="defaultFrameTargetPoints"
            type="number"
            min={1}
            required
            defaultValue={tournament.defaultFrameTargetPoints}
            className={inputClass}
          />
        </label>
        {singleFrame
          ? null
          : tournament.template.rounds.map((round) => (
              <label key={round.roundKey} className="flex w-20 flex-col gap-1">
                <span className="font-medium">{round.roundKey}</span>
                <input
                  name={`round.${round.roundKey}`}
                  type="number"
                  min={1}
                  required
                  defaultValue={tournament.roundTargets[round.roundKey]}
                  aria-label={`${round.roundKey}: до перемог`}
                  className={inputClass}
                />
              </label>
            ))}
        <Button type="submit" tone={compact ? 'primary' : 'secondary'} disabled={busy}>
          {busy ? 'Зберігаємо…' : 'Оновити цілі'}
        </Button>
      </div>
      <p className="text-slate-600">
        {singleFrame
          ? 'Довга піраміда — одна партія до очок.'
          : 'Числа в турах — до скількох перемог іде матч.'}{' '}
        {tournament.status === 'active' ? 'Зміни діють лише для матчів, які ще не почались.' : null}
      </p>
      <FormError error={error} />
    </fetcher.Form>
  )
}

export function EntrantsTable({ tournament, removable }: { tournament: TournamentView; removable: boolean }) {
  const [editing, setEditing] = useState<TournamentEntrantId | null>(null)
  const pairs = tournament.entrantMode === 'pairs'
  const close = () => setEditing(null)

  if (tournament.entrants.length === 0) return <p className="text-slate-600">Учасників ще немає.</p>

  return (
    <table className="w-full border-collapse text-left">
      <thead className="text-slate-500">
        <tr className="border-b border-slate-200">
          <th className="w-16 py-2 font-medium">{tournament.drawSeeds ? 'Посів' : '№'}</th>
          <th className="py-2 font-medium">{pairs ? 'Пара' : 'Гравець'}</th>
          <th className="w-48 py-2">
            <span className="sr-only">Дії</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {tournament.entrants.map((entrant, index) =>
          editing === entrant.entrantId ? (
            <tr key={entrant.entrantId} className="border-b border-slate-100">
              <td colSpan={3} className="py-2">
                <EditEntrantForm entrant={entrant} pairs={pairs} onDone={close} />
              </td>
            </tr>
          ) : (
            <tr key={entrant.entrantId} className="border-b border-slate-100">
              <td className="py-2 text-slate-500 tabular-nums">{entrant.seed ?? index + 1}</td>
              <td className="py-2">
                <span className="font-medium break-words">{entrant.displayName}</span>
                {pairs && entrant.displayName !== entrant.memberNames.join(' / ') ? (
                  <span className="block text-slate-500">{entrant.memberNames.join(' · ')}</span>
                ) : null}
              </td>
              <td className="py-2 text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" tone="ghost" onClick={() => setEditing(entrant.entrantId)}>
                    Змінити
                  </Button>
                  {removable ? (
                    <RemoveEntrant entrantId={entrant.entrantId} name={entrant.displayName} />
                  ) : null}
                </div>
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  )
}

function EditEntrantForm({
  entrant,
  pairs,
  onDone,
}: {
  entrant: TournamentView['entrants'][number]
  pairs: boolean
  onDone: () => void
}) {
  const { fetcher, error, busy } = useConsoleAction()
  useCloseOnSuccess(fetcher.state, fetcher.data, onDone)
  const generated = entrant.displayName === defaultEntrantDisplayName(entrant.memberNames)

  return (
    <fetcher.Form method="post" className="flex flex-col gap-2">
      <input type="hidden" name="intent" value="update-entrant" />
      <input type="hidden" name="entrantId" value={entrant.entrantId} />
      <div className={pairs ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'}>
        <input
          name="member1"
          required
          defaultValue={entrant.memberNames[0]}
          aria-label="Гравець 1"
          className={inputClass}
        />
        {pairs ? (
          <input
            name="member2"
            required
            defaultValue={entrant.memberNames[1]}
            aria-label="Гравець 2"
            className={inputClass}
          />
        ) : null}
        <input
          name="displayName"
          defaultValue={generated ? '' : entrant.displayName}
          placeholder={defaultEntrantDisplayName(entrant.memberNames)}
          aria-label="Назва (необов’язково)"
          className={inputClass}
        />
      </div>
      <FormError error={error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" tone="primary" disabled={busy}>
          Зберегти
        </Button>
        <Button size="sm" tone="ghost" onClick={onDone}>
          Скасувати
        </Button>
      </div>
    </fetcher.Form>
  )
}

function RemoveEntrant({ entrantId, name }: { entrantId: TournamentEntrantId; name: string }) {
  const { fetcher, busy } = useConsoleAction()

  return (
    <fetcher.Form
      method="post"
      onSubmit={(event) => {
        if (!window.confirm(`Прибрати «${name}»? Жеребкування буде скинуто.`)) event.preventDefault()
      }}
    >
      <input type="hidden" name="intent" value="remove-entrant" />
      <input type="hidden" name="entrantId" value={entrantId} />
      <Button type="submit" size="sm" tone="danger" disabled={busy}>
        Прибрати
      </Button>
    </fetcher.Form>
  )
}

export function StandingsTable({ tournament }: { tournament: TournamentView }) {
  if (tournament.standings.length === 0)
    return <p className="text-slate-600">Місця з’являться після перших вибувань.</p>

  return (
    <table className="w-full border-collapse text-left">
      <thead className="text-slate-500">
        <tr className="border-b border-slate-200">
          <th className="w-24 py-2 font-medium">Місце</th>
          <th className="py-2 font-medium">Учасник</th>
          <th className="w-20 py-2 font-medium">Посів</th>
        </tr>
      </thead>
      <tbody>
        {tournament.standings.map((s) => (
          <tr key={s.entrantId} className="border-b border-slate-100">
            <td className="py-2 font-semibold tabular-nums">{placeLabel(s.place)}</td>
            <td className="py-2 break-words">{s.displayName}</td>
            <td className="py-2 text-slate-500 tabular-nums">{s.seed}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
