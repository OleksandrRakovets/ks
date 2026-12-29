import type { TournamentView } from '@ks/application'
import type { TournamentParticipantId } from '@ks/core'
import { useEffect, useState } from 'react'

import { Button, FormError, inputClass, useConsoleAction } from '@/features/superadmin/ui'
import type { SlotSide } from '@/features/tournament/presentation'

export type OrganizerSlot = TournamentView['slots'][number]

export type ParticipantNames = ReadonlyMap<TournamentParticipantId, string>

export function participantNames(tournament: Pick<TournamentView, 'participants'>): ParticipantNames {
  return new Map(tournament.participants.map((e) => [e.participantId, e.displayName]))
}

export function sideName(side: SlotSide, names: ParticipantNames): string {
  switch (side.kind) {
    case 'participant':
      return names.get(side.participantId) ?? '—'
    case 'bye':
      return 'Без суперника'
    case 'pending':
      return side.outcome === 'winner' ? `Переможець #${side.fromSlot}` : `Програв #${side.fromSlot}`
    default:
      throw new Error('Unknown slot side', { cause: side satisfies never })
  }
}

/**
 * Starts a slot with a Live Match, or for console scoring only. Blank race and point fields keep the
 * round defaults; single-frame games such as long pyramid always race to 1.
 */
export function StartSlotForm({
  slot,
  singleFrame,
  onDone,
}: {
  slot: OrganizerSlot
  singleFrame: boolean
  onDone: () => void
}) {
  const { fetcher, error, busy } = useConsoleAction()
  const targets = slot.effectiveTargets
  const [mode, setMode] = useState<'live' | 'console'>('live')
  useCloseOnSuccess(fetcher.state, fetcher.data, onDone)
  const live = mode === 'live'

  return (
    <fetcher.Form
      method="post"
      className="flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4"
    >
      <input type="hidden" name="intent" value={live ? 'start-live' : 'start-console'} />
      <input type="hidden" name="slot" value={slot.slotNumber} />
      <fieldset>
        <legend className="mb-1 font-medium">Рахунок</legend>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['live', 'Наживо'],
              ['console', 'Лише в консолі'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className={choiceClass}>
              <input
                type="radio"
                name="scoring"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-medium">Стіл</span>
          <input
            name="tableLabel"
            defaultValue={slot.tableLabel ?? ''}
            placeholder="VIP1"
            required
            maxLength={6}
            className={inputClass}
          />
        </label>
        {live ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-medium">Перший розбій</legend>
            <div className="flex gap-1">
              {(
                [
                  ['A', 'A'],
                  ['B', 'B'],
                  ['random', 'Жереб'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={choiceClass}>
                  <input
                    type="radio"
                    name="firstBreakerSeat"
                    value={value}
                    defaultChecked={value === 'random'}
                    className="sr-only"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
      <details className="text-slate-700">
        <summary className="cursor-pointer font-medium">Інші цілі для цього матчу</summary>
        <div className="mt-2 grid grid-cols-3 gap-3">
          <label className="flex flex-col gap-1">
            <span>До перемог</span>
            {singleFrame ? (
              <input type="number" value={1} disabled aria-readonly className={inputClass} />
            ) : (
              <input
                name="matchTargetFrames"
                type="number"
                min={1}
                placeholder={String(targets.matchTargetFrames)}
                className={inputClass}
              />
            )}
          </label>
          {live ? (
            <>
              <label className="flex flex-col gap-1">
                <span>Очки A</span>
                <input
                  name="targetA"
                  type="number"
                  min={1}
                  placeholder={String(targets.frameTargetPointsBySeat.A)}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Очки B</span>
                <input
                  name="targetB"
                  type="number"
                  min={1}
                  placeholder={String(targets.frameTargetPointsBySeat.B)}
                  className={inputClass}
                />
              </label>
            </>
          ) : null}
        </div>
      </details>
      <FormError error={error} />
      <div className="flex gap-2">
        <Button type="submit" tone="primary" disabled={busy}>
          {busy ? 'Починаємо…' : 'Почати'}
        </Button>
        <Button tone="ghost" onClick={onDone}>
          Скасувати
        </Button>
      </div>
    </fetcher.Form>
  )
}

const choiceClass =
  'flex h-10 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 font-medium has-checked:border-emerald-600 has-checked:bg-emerald-600 has-checked:text-white'

type FrameRow = { key: number; a: string; b: string }

/**
 * Saves the score of play still going, or edits a recorded result, without a Protocol; frame details
 * are optional.
 */
export function ManualResultForm({
  slot,
  names,
  maxPoints,
  onDone,
}: {
  slot: OrganizerSlot
  names: ParticipantNames
  /** The most balls one side can score in a frame. */
  maxPoints: number
  onDone: () => void
}) {
  const { fetcher, error, busy } = useConsoleAction()

  const [rows, setRows] = useState<Array<FrameRow>>(() =>
    (slot.savedScore?.manualFrames ?? []).map((f, key) => ({ key, a: String(f.A), b: String(f.B) })),
  )

  const [nextKey, setNextKey] = useState(rows.length)
  useCloseOnSuccess(fetcher.state, fetcher.data, onDone)
  const saved = slot.savedScore?.framesWonBySeat
  const playing = slot.resultSource === null
  const target = slot.effectiveTargets.matchTargetFrames

  return (
    <fetcher.Form
      method="post"
      className="flex flex-col gap-3 rounded-lg border border-sky-200 bg-sky-50/60 p-4"
    >
      <input type="hidden" name="intent" value={playing ? 'score' : 'manual'} />
      <input type="hidden" name="slot" value={slot.slotNumber} />
      <div className="grid grid-cols-[minmax(0,1fr)_5rem_auto_5rem_minmax(0,1fr)] items-center gap-2">
        <span className="text-right font-medium break-words">{sideName(slot.sides.A, names)}</span>
        <input
          name="framesWonA"
          type="number"
          min={-1}
          max={target}
          required
          defaultValue={saved?.A}
          aria-label="Партій виграла сторона A"
          className={inputClass}
        />
        <span className="text-xl font-semibold">:</span>
        <input
          name="framesWonB"
          type="number"
          min={-1}
          max={target}
          required
          defaultValue={saved?.B}
          aria-label="Партій виграла сторона B"
          className={inputClass}
        />
        <span className="font-medium break-words">{sideName(slot.sides.B, names)}</span>
      </div>
      <p className="text-center text-[15px] text-slate-500">
        Партії: до {target}. −1 означає технічну поразку, наприклад за неявку.
      </p>
      <div className="flex flex-col gap-2">
        <p className="font-medium">Деталі партій (необов’язково)</p>
        {rows.map((row, index) => (
          <div key={row.key} className="grid grid-cols-[4rem_5rem_auto_5rem_auto] items-center gap-2">
            <span className="text-slate-500">Партія {index + 1}</span>
            <input
              name="frameA"
              type="number"
              min={0}
              max={maxPoints}
              defaultValue={row.a}
              aria-label={`Партія ${index + 1}, очки A`}
              className={inputClass}
            />
            <span>:</span>
            <input
              name="frameB"
              type="number"
              min={0}
              max={maxPoints}
              defaultValue={row.b}
              aria-label={`Партія ${index + 1}, очки B`}
              className={inputClass}
            />
            <Button
              size="sm"
              tone="ghost"
              aria-label={`Прибрати партію ${index + 1}`}
              onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
            >
              ✕
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          className="w-fit"
          onClick={() => {
            setRows([...rows, { key: nextKey, a: '', b: '' }])
            setNextKey(nextKey + 1)
          }}
        >
          + Додати партію
        </Button>
      </div>
      {playing ? (
        <PlayFields slot={slot} />
      ) : (
        <label className="flex max-w-60 flex-col gap-1">
          <span className="font-medium">Стіл (необов’язково)</span>
          <input name="tableLabel" defaultValue={slot.tableLabel ?? ''} maxLength={6} className={inputClass} />
        </label>
      )}
      <FormError error={error} />
      <div className="flex gap-2">
        <Button type="submit" tone="primary" disabled={busy}>
          {busy ? 'Зберігаємо…' : 'Зберегти рахунок'}
        </Button>
        <Button tone="ghost" onClick={onDone}>
          Скасувати
        </Button>
      </div>
    </fetcher.Form>
  )
}

/** Names the play a form was opened for, so a stale one cannot touch a later start of the slot. */
export function PlayFields({ slot }: { slot: OrganizerSlot }) {
  if (slot.liveMatchId !== null) return <input type="hidden" name="liveMatchId" value={slot.liveMatchId} />

  if (slot.startedAt === null) throw new Error(`Slot ${slot.slotNumber} has no play to name`)

  return <input type="hidden" name="consoleStartedAt" value={slot.startedAt} />
}

export function useCloseOnSuccess(state: string, data: { ok: boolean } | undefined, close: () => void) {
  useEffect(() => {
    if (state === 'idle' && data?.ok === true) close()
  }, [state, data, close])
}
