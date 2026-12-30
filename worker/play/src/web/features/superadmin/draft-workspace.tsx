import {
  compatibleBracketFormats,
  defaultParticipantDisplayName,
  listBracketTemplates,
  type TournamentView,
} from '@ks/application'
import { isPointsRace } from '@ks/gameplay/definitions'
import { useEffect, useRef, useState } from 'react'

import { ParticipantsTable, RoundTargetsForm } from '@/features/superadmin/shared-panels'
import { participantNames, sideName } from '@/features/superadmin/slot-forms'
import {
  Button,
  Chip,
  formatName,
  FormError,
  inputClass,
  Panel,
  useConsoleAction,
} from '@/features/superadmin/ui'

export function DraftWorkspace({ tournament }: { tournament: TournamentView }) {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <SettingsPanel tournament={tournament} />
        <ParticipantsPanel tournament={tournament} />
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <DrawPanel tournament={tournament} />
        <LaunchPanel tournament={tournament} />
      </div>
    </div>
  )
}

function SettingsPanel({ tournament }: { tournament: TournamentView }) {
  const { fetcher, error, busy } = useConsoleAction()
  const count = tournament.participants.length
  const compatible = new Set(compatibleBracketFormats(count))

  return (
    <Panel title="Налаштування">
      <fetcher.Form method="post" className="flex flex-col gap-4">
        <input type="hidden" name="intent" value="settings" />
        <label className="flex flex-col gap-1">
          <span className="font-medium">Назва</span>
          <input name="title" defaultValue={tournament.title} required maxLength={80} className={inputClass} />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">Формат сітки · можна змінити до запуску</legend>
          <div className="grid grid-cols-4 gap-2">
            {listBracketTemplates().map((template) => (
              <label
                key={template.key}
                className="flex cursor-pointer flex-col rounded-lg border border-slate-300 px-3 py-2 has-checked:border-emerald-600 has-checked:bg-emerald-50 has-checked:ring-2 has-checked:ring-emerald-600/20"
              >
                <input
                  type="radio"
                  name="bracketFormat"
                  value={template.key}
                  defaultChecked={template.key === tournament.bracketFormat}
                  className="sr-only"
                />
                <span className="font-semibold tabular-nums">{formatName(template.key)}</span>
                <span className={compatible.has(template.key) ? 'text-emerald-700' : 'text-slate-500'}>
                  {template.minParticipants}–{template.maxParticipants}
                  {compatible.has(template.key) ? ' ✓' : ''}
                </span>
              </label>
            ))}
          </div>
          <p className="text-slate-600">
            ✓ — формат підходить для {count} учасників. Зміна розміру сітки скидає жеребкування.
          </p>
        </fieldset>
        <FormError error={error} />
        <Button type="submit" tone="primary" className="w-fit" disabled={busy}>
          Зберегти
        </Button>
      </fetcher.Form>
      {!isPointsRace(tournament.gameKey) ? <RoundTargetsForm tournament={tournament} /> : null}
    </Panel>
  )
}

function ParticipantsPanel({ tournament }: { tournament: TournamentView }) {
  const { fetcher, error, busy } = useConsoleAction()
  const form = useRef<HTMLFormElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const second = useRef<HTMLInputElement>(null)
  const pairs = tournament.participantMode === 'pairs'
  const [defaultLabel, setDefaultLabel] = useState('')

  function previewLabel() {
    const names = [first.current, second.current]
      .flatMap((input) => (input === null ? [] : [input.value.trim()]))
      .filter((name) => name !== '')

    setDefaultLabel(names.length ? defaultParticipantDisplayName(names) : '')
  }

  // Fast entry: clear the form and return to the first name after each added participant.
  useEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.ok === true) {
      form.current?.reset()
      first.current?.focus()
    }
  }, [fetcher.state, fetcher.data])

  return (
    <Panel title={`${pairs ? 'Пари' : 'Гравці'} · ${tournament.participants.length}`}>
      <fetcher.Form
        ref={form}
        method="post"
        onInput={previewLabel}
        onReset={() => setDefaultLabel('')}
        className="flex flex-col gap-3"
      >
        <input type="hidden" name="intent" value="add-participant" />
        <div className={pairs ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'}>
          <input
            ref={first}
            name="member1"
            required
            maxLength={40}
            placeholder="Гравець 1"
            aria-label="Гравець 1"
            className={inputClass}
          />
          {pairs ? (
            <input
              ref={second}
              name="member2"
              required
              maxLength={40}
              placeholder="Гравець 2"
              aria-label="Гравець 2"
              className={inputClass}
            />
          ) : null}
          <input
            name="displayName"
            maxLength={80}
            placeholder={defaultLabel || 'Назва (необов’язково)'}
            aria-label="Назва пари (необов’язково)"
            className={inputClass}
          />
        </div>
        <FormError error={error} />
        <Button type="submit" tone="primary" className="w-fit" disabled={busy}>
          + Додати {pairs ? 'пару' : 'гравця'} <kbd className="text-sm opacity-75">Enter</kbd>
        </Button>
      </fetcher.Form>
      <ParticipantsTable tournament={tournament} removable />
    </Panel>
  )
}

function DrawPanel({ tournament }: { tournament: TournamentView }) {
  const { fetcher, error, busy } = useConsoleAction()
  const swap = useConsoleAction()
  // const [seeded, setSeeded] = useState(4)
  const names = participantNames(tournament)
  const r1 = tournament.slots.filter((slot) => slot.roundKey === 'R1')
  const seeds = tournament.drawSeeds ?? []

  return (
    <Panel title="Жеребкування">
      <fetcher.Form method="post" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="intent" value="draw" />
        <Button type="submit" name="mode" value="random" tone="primary" disabled={busy}>
          Випадкове жеребкування
        </Button>
        {/* Hidden until the seeding UX is polished.
        <div className="flex items-end gap-1">
          <label className="flex w-20 flex-col gap-1">
            <span className="text-slate-600">Топ-N</span>
            <input
              name="seededCount"
              type="number"
              min={0}
              max={tournament.participants.length}
              value={seeded}
              onChange={(e) => setSeeded(Number(e.target.value))}
              className={inputClass}
            />
          </label>
          <Button type="submit" name="mode" value="seeded" disabled={busy}>
            Посів топ-{seeded} + випадкові
          </Button>
        </div>
        */}
        <Button type="submit" name="mode" value="manual" disabled={busy}>
          За порядком списку
        </Button>
      </fetcher.Form>
      <FormError error={error} />

      {r1.length === 0 ? (
        <p className="text-slate-600">Жеребкування ще немає. Після нього тут з’являться пари першого туру.</p>
      ) : (
        <>
          <swap.fetcher.Form
            method="post"
            className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3"
          >
            <input type="hidden" name="intent" value="swap" />
            {(['a', 'b'] as const).map((field, i) => (
              <label key={field} className="flex flex-col gap-1">
                <span className="text-slate-600">{i === 0 ? 'Посів' : 'з посівом'}</span>
                <select name={field} required className={`${inputClass} w-64`} defaultValue="">
                  <option value="" disabled>
                    Оберіть
                  </option>
                  {seeds.map((id, index) => (
                    <option key={index} value={index + 1}>
                      {index + 1}. {id === null ? 'BYE' : names.get(id)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <Button type="submit" disabled={swap.busy}>
              ⇄ Поміняти
            </Button>
          </swap.fetcher.Form>
          <FormError error={swap.error} />
          <ol className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {r1.map((slot) => {
              const bye = slot.status === 'bye'

              return (
                <li
                  key={slot.slotNumber}
                  className={`grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2 rounded-lg border px-3 py-2 ${bye ? 'border-amber-200 bg-amber-50/60' : 'border-slate-200'}`}
                >
                  <span className="row-span-2 self-center font-semibold text-slate-500 tabular-nums">
                    #{slot.slotNumber}
                  </span>
                  {(['A', 'B'] as const).map((seat) => {
                    const side = slot.sides[seat]

                    return (
                      <span
                        key={seat}
                        className={side.kind === 'bye' ? 'text-amber-800 italic' : 'break-words'}
                      >
                        <span className="mr-2 text-slate-500 tabular-nums">
                          {side.kind === 'participant' ? side.seed : '—'}
                        </span>
                        {sideName(side, names)}
                      </span>
                    )
                  })}
                  {bye ? (
                    <span className="col-start-2 mt-1 w-fit">
                      <Chip tone="amber">Автопрохід</Chip>
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </>
      )}
    </Panel>
  )
}

function LaunchPanel({ tournament }: { tournament: TournamentView }) {
  const publish = useConsoleAction()
  const start = useConsoleAction()
  const remove = useConsoleAction()
  const ready = tournament.drawSeeds !== null
  const draft = tournament.status === 'draft'

  return (
    <Panel title="Запуск">
      {draft ? (
        <p className="text-slate-700">
          Відкрита реєстрація показує список учасників на публічній сторінці. Сітку й розклад гравці побачать
          лише після запуску, а учасників і формат можна змінювати й далі.
        </p>
      ) : null}
      <p className="text-slate-700">
        Запуск фіксує жеребкування. Після нього можна виправляти імена, але не склад учасників і не формат.
      </p>
      <div className="flex flex-wrap gap-2">
        {draft ? (
          <publish.fetcher.Form
            method="post"
            onSubmit={(event) => {
              if (!window.confirm('Відкрити реєстрацію? Список учасників стане публічним.'))
                event.preventDefault()
            }}
          >
            <input type="hidden" name="intent" value="publish" />
            <Button type="submit" tone="secondary" disabled={publish.busy}>
              Відкрити реєстрацію
            </Button>
          </publish.fetcher.Form>
        ) : null}
        <start.fetcher.Form
          method="post"
          onSubmit={(event) => {
            if (!window.confirm('Запустити турнір? Жеребкування буде зафіксоване.')) event.preventDefault()
          }}
        >
          <input type="hidden" name="intent" value="start" />
          <Button type="submit" tone="primary" disabled={!ready || start.busy}>
            Запустити турнір
          </Button>
        </start.fetcher.Form>
        {draft ? (
          <remove.fetcher.Form
            method="post"
            onSubmit={(event) => {
              if (!window.confirm('Видалити чернетку разом з усіма учасниками?')) event.preventDefault()
            }}
          >
            <input type="hidden" name="intent" value="delete" />
            <Button type="submit" tone="danger" disabled={remove.busy}>
              Видалити чернетку
            </Button>
          </remove.fetcher.Form>
        ) : null}
      </div>
      {ready ? null : <p className="text-amber-800">Спершу проведіть жеребкування.</p>}
      <FormError error={publish.error ?? start.error ?? remove.error} />
    </Panel>
  )
}
