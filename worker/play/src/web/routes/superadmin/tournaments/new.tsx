import {
  BracketFormatKey,
  listBracketTemplates,
  TournamentParticipantMode,
  TournamentTitle,
} from '@ks/application'
import { PositiveInteger } from '@ks/core'
import { GameKey, isPointsRace, registry } from '@ks/gameplay/definitions'
import { useState } from 'react'
import { Form, redirect, useActionData, useNavigation } from 'react-router'
import * as v from 'valibot'

import { Button, formatName, FormError, inputClass, Panel } from '@/features/superadmin/ui'
import { readForm } from '@/routes/superadmin/tournaments/handlers'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/new'

const Positive = v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), PositiveInteger)

const CreateForm = v.object({
  title: TournamentTitle,
  gameKey: GameKey,
  participantMode: TournamentParticipantMode,
  bracketFormat: BracketFormatKey,
  defaultMatchTargetFrames: Positive,
  defaultFrameTargetPoints: Positive,
  rackRollover: v.optional(v.picklist(['14', '15'])),
})

export async function action({ request, context }: Route.ActionArgs) {
  const parsed = v.safeParse(CreateForm, Object.fromEntries(await readForm(request)))

  if (!parsed.success) throw new Response('Invalid tournament form', { status: 400 })
  const { rackRollover, defaultMatchTargetFrames, ...fields } = parsed.output

  const result = await requireApplication(context).tournaments.createTournament({
    ...fields,
    defaultMatchTargetFrames: isPointsRace(fields.gameKey) ? 1 : defaultMatchTargetFrames,
    ...(fields.gameKey === 'free-pyramid-long'
      ? { gameConfiguration: { rackRollover: rackRollover === '15' ? 15 : 14 } }
      : null),
  })

  if (!result.ok) return { error: 'Перевірте поля: деякі значення некоректні.' }

  throw redirect(`/superadmin/tournaments/${result.tournamentId}/`)
}

const GAMES = Object.keys(registry).filter((key): key is GameKey => v.is(GameKey, key))

export default function NewTournament() {
  const error = useActionData<typeof action>()?.error ?? null
  const busy = useNavigation().state !== 'idle'
  const [gameKey, setGameKey] = useState<GameKey>('combined-pyramid-old')
  const pointsRace = isPointsRace(gameKey)

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="text-3xl font-bold tracking-tight">Новий турнір</h1>
      <Panel title="Основне">
        <Form method="post" className="flex flex-col gap-5">
          <label className="flex flex-col gap-1">
            <span className="font-medium">Назва</span>
            <input
              name="title"
              required
              maxLength={80}
              placeholder="Кубок клубу · грудень"
              className={inputClass}
            />
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="flex flex-col gap-1">
              <span className="font-medium">Гра</span>
              <select
                name="gameKey"
                value={gameKey}
                onChange={(event) => setGameKey(v.parse(GameKey, event.target.value))}
                className={inputClass}
              >
                {GAMES.map((key) => (
                  <option key={key} value={key}>
                    {registry[key].meta.title.uk}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 font-medium">Учасники</legend>
              <div className="flex gap-2">
                {(
                  [
                    ['pairs', 'Пари'],
                    ['singles', 'Одиночний'],
                  ] as const
                ).map(([value, label]) => (
                  <label
                    key={value}
                    className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-lg border border-slate-300 font-medium has-checked:border-emerald-600 has-checked:bg-emerald-50"
                  >
                    <input
                      type="radio"
                      name="participantMode"
                      value={value}
                      defaultChecked={value === 'pairs'}
                      className="sr-only"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Формат сітки</legend>
            <div className="grid grid-cols-4 gap-2">
              {listBracketTemplates().map((t) => (
                <label
                  key={t.key}
                  className="flex cursor-pointer flex-col rounded-lg border border-slate-300 px-3 py-2 has-checked:border-emerald-600 has-checked:bg-emerald-50"
                >
                  <input
                    type="radio"
                    name="bracketFormat"
                    value={t.key}
                    defaultChecked={t.key === '16-4'}
                    className="sr-only"
                  />
                  <span className="font-semibold">{formatName(t.key)}</span>
                  <span className="text-slate-600 tabular-nums">
                    {t.minParticipants}–{t.maxParticipants} учасників
                  </span>
                </label>
              ))}
            </div>
            <p className="text-slate-600">
              16-4: подвійне вибування на 16 до четвірки плей-оф. Формат можна змінити до запуску.
            </p>
          </fieldset>
          {/* Keying by game resets defaults to the game registry's values. */}
          <div key={gameKey} className="grid grid-cols-3 gap-4">
            <label className="flex flex-col gap-1">
              <span className="font-medium">До перемог</span>
              <input
                name="defaultMatchTargetFrames"
                type="number"
                min={1}
                required
                defaultValue={pointsRace ? 1 : 3}
                readOnly={pointsRace}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Очки в партії</span>
              <input
                name="defaultFrameTargetPoints"
                type="number"
                min={1}
                required
                defaultValue={registry[gameKey].meta.defaultFrameTargetPointsBySeat.A}
                className={inputClass}
              />
            </label>
            {gameKey === 'free-pyramid-long' ? (
              <label className="flex flex-col gap-1">
                <span className="font-medium">Перезбирання</span>
                <select name="rackRollover" defaultValue="14" className={inputClass}>
                  <option value="14">14 куль (класика)</option>
                  <option value="15">15 куль</option>
                </select>
              </label>
            ) : null}
          </div>
          <FormError error={error} />
          <Button type="submit" tone="primary" className="w-fit" disabled={busy}>
            {busy ? 'Створюємо…' : 'Створити чернетку'}
          </Button>
        </Form>
      </Panel>
    </main>
  )
}
