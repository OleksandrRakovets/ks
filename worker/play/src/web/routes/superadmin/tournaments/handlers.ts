import {
  type Application,
  BracketFormatKey,
  type FinishSlotInput,
  type RecordManualSlotResultInput,
  RoundTargets,
  type StartSlotConsoleMatchInput,
  type StartSlotLiveMatchInput,
} from '@ks/application'
import {
  Integer,
  MatchId,
  NonNegativeInteger,
  PositiveInteger,
  type Seat,
  type TournamentId,
  TournamentParticipantId,
  UnixEpochMilliseconds,
} from '@ks/core'
import { redirect } from 'react-router'
import * as v from 'valibot'

import { type ActionResult, FINISH_REFUSALS } from '@/features/superadmin/ui'

type Tournaments = Application['tournaments']

type FormValue = string | Readonly<Record<string, number>>

/** A malformed field: the console's forms cannot produce one, so it maps to one generic 400. */
class InvalidFormError extends Error {
  override name = 'InvalidFormError'
}

/** Builds an input whose optional fields are added only when given, as `exactOptional` requires. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] }

type Reason = Extract<Awaited<ReturnType<Tournaments[keyof Tournaments]>>, { ok: false }>['reason']

type Failure = Readonly<{ ok: false; reason: Reason }>

// Absent fields read as empty; file fields are never valid here.
const FormText = v.pipe(
  v.nullable(v.string()),
  v.transform((value) => value?.trim() ?? ''),
)

const Count = v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number), NonNegativeInteger)

const Instant = v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number), UnixEpochMilliseconds)

/** -1 marks a forfeit. */
const Frames = v.pipe(v.string(), v.regex(/^(-1|\d+)$/), v.transform(Number), Integer)

const Positive = v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), PositiveInteger)

/**
 * Organizer console form actions. Malformed fields return a 400 like Setup's; application failures
 * return Ukrainian copy for the form that caused them.
 */
export async function tournamentAction(
  tournaments: Tournaments,
  id: TournamentId,
  form: FormData,
): Promise<ActionResult | Response> {
  try {
    return await runAction(tournaments, id, form)
  } catch (error) {
    if (error instanceof InvalidFormError) return new Response(error.message, { status: 400 })
    throw error
  }
}

/** Decodes a console form body; a body the browser forms cannot produce is a 400. */
export async function readForm(request: Request): Promise<FormData> {
  try {
    return await request.formData()
  } catch (error) {
    if (error instanceof TypeError) throw new Response('Invalid form body', { status: 400 })
    throw error
  }
}

async function runAction(tournaments: Tournaments, id: TournamentId, form: FormData) {
  const text = (name: string) => formText(form.get(name))

  const optional = (name: string) => text(name) || undefined
  const slot = () => parse(Positive, text('slot'))

  const seenPlay = () => {
    const input: Mutable<FinishSlotInput> = {}

    if (form.has('liveMatchId')) input.liveMatchId = parse(MatchId, text('liveMatchId'))

    if (form.has('consoleStartedAt')) input.consoleStartedAt = parse(Instant, text('consoleStartedAt'))

    return input
  }

  const memberNames = () => {
    const names = [text('member1'), text('member2')].filter(Boolean)

    return names.length === 2 ? ([names[0], names[1]] as const) : ([names[0] ?? ''] as const)
  }

  const participantInput = () => {
    const displayName = optional('displayName')

    return displayName === undefined
      ? { memberNames: memberNames() }
      : { memberNames: memberNames(), displayName }
  }

  /** The frames won and frame details of a form; null when a frame has no points on either side. */
  const frameScore = () => {
    const framesWonA = parse(Frames, text('framesWonA'))
    const framesWonB = parse(Frames, text('framesWonB'))
    const a = form.getAll('frameA').map(formText)
    const b = form.getAll('frameB').map(formText)

    if (a.length !== b.length) throw new InvalidFormError('Invalid frames')

    if (a.some((points, i) => !points && !b[i])) return null

    // An empty side scored nothing.
    const manualFrames = a.map((A, i) => ({ A: parse(Count, A || '0'), B: parse(Count, b[i] || '0') }))

    return manualFrames.length > 0 ? { framesWonA, framesWonB, manualFrames } : { framesWonA, framesWonB }
  }

  const intent = text('intent')

  switch (intent) {
    case 'settings': {
      const bracketFormat = parse(BracketFormatKey, text('bracketFormat'))

      return outcome(await tournaments.updateTournamentSettings(id, { title: text('title'), bracketFormat }))
    }

    case 'targets': {
      const roundTargets = Object.fromEntries(
        [...form.keys()].flatMap((key) =>
          key.startsWith('round.') ? [[key.slice(6), parse(Positive, text(key))]] : [],
        ),
      )

      return outcome(
        await tournaments.updateTournamentSettings(id, {
          roundTargets: parse(RoundTargets, roundTargets),
        }),
      )
    }

    case 'add-participant':
      return outcome(await tournaments.addParticipant(id, participantInput()))
    case 'update-participant':
      return outcome(
        await tournaments.updateParticipant(
          id,
          parse(TournamentParticipantId, text('participantId')),
          participantInput(),
        ),
      )
    case 'remove-participant':
      return outcome(
        await tournaments.removeParticipant(id, parse(TournamentParticipantId, text('participantId'))),
      )
    case 'draw': {
      const mode = text('mode')

      return outcome(
        await tournaments.generateDraw(
          id,
          mode === 'seeded'
            ? { mode, seededCount: parse(Count, text('seededCount')) }
            : parse(v.picklist(['random', 'manual']), mode) === 'random'
              ? { mode: 'random' }
              : { mode: 'manual' },
        ),
      )
    }

    case 'swap': {
      const a = parse(Positive, text('a'))
      const b = parse(Positive, text('b'))
      const current = await tournaments.readAdminTournament(id, 'uk')

      if (!current.ok) return outcome(current)
      const seeds = [...(current.tournament.drawSeeds ?? [])]

      if (a > seeds.length || b > seeds.length) throw new InvalidFormError('Invalid seed')
      ;[seeds[a - 1], seeds[b - 1]] = [seeds[b - 1]!, seeds[a - 1]!]

      return outcome(await tournaments.setManualDraw(id, seeds))
    }

    case 'publish':
      return outcome(await tournaments.publishRegistration(id))
    case 'start':
      return outcome(await tournaments.startTournament(id))
    case 'delete': {
      const result = await tournaments.deleteTournament(id)

      if (result.ok) throw redirect('/superadmin/tournaments/')

      return outcome(result)
    }

    case 'start-live': {
      const breaker = text('firstBreakerSeat')

      const seat: Seat =
        breaker === 'random' ? (Math.random() < 0.5 ? 'A' : 'B') : parse(v.picklist(['A', 'B']), breaker)

      const race = optional('matchTargetFrames')
      const targetA = optional('targetA')
      const targetB = optional('targetB')

      if ((targetA === undefined) !== (targetB === undefined))
        return {
          ok: false,
          error: 'Вкажіть очки для обох сторін або залиште обидва поля порожніми.',
        } satisfies ActionResult

      // The contract's optional fields reject explicit undefined, so add only the overrides given.
      const input: Mutable<StartSlotLiveMatchInput> = {
        firstBreakerSeat: seat,
        tableLabel: text('tableLabel'),
      }

      if (race !== undefined) input.matchTargetFrames = parse(Positive, race)

      if (targetA !== undefined && targetB !== undefined)
        input.frameTargetPointsBySeat = { A: parse(Positive, targetA), B: parse(Positive, targetB) }

      return outcome(await tournaments.startSlotLiveMatch(id, slot(), input))
    }

    case 'start-console': {
      const race = optional('matchTargetFrames')
      const input: Mutable<StartSlotConsoleMatchInput> = { tableLabel: text('tableLabel') }

      if (race !== undefined) input.matchTargetFrames = parse(Positive, race)

      return outcome(await tournaments.startSlotConsoleMatch(id, slot(), input))
    }

    case 'table':
      return outcome(await tournaments.updateSlotTableLabel(id, slot(), optional('tableLabel') ?? null))
    case 'discard':
      return outcome(
        form.has('consoleStartedAt')
          ? await tournaments.cancelSlotConsoleMatch(id, slot(), parse(Instant, text('consoleStartedAt')))
          : await tournaments.discardSlotLiveMatch(id, slot(), parse(MatchId, text('liveMatchId'))),
      )
    // `score` saves the score of play still going; `manual` edits a recorded result.
    case 'score':
    case 'manual': {
      // Only a console page from before Finish ends play with `manual`; it must not edit a newer result.
      if (intent === 'manual' && (form.has('liveMatchId') || form.has('consoleStartedAt')))
        return outcome({ ok: false, reason: 'slot-changed' })

      const score = frameScore()

      if (!score)
        return {
          ok: false,
          error: 'У партії без очок заповніть хоча б одну сторону або приберіть партію.',
        } satisfies ActionResult

      if (intent === 'score')
        return outcome(await tournaments.saveSlotScore(id, slot(), { ...score, ...seenPlay() }))

      const input: Mutable<RecordManualSlotResultInput> = { ...score }

      if (form.has('tableLabel')) input.tableLabel = optional('tableLabel') ?? null

      return outcome(await tournaments.recordManualSlotResult(id, slot(), input))
    }

    case 'finish': {
      const input: Mutable<FinishSlotInput> = seenPlay()
      const seenScore = form.has('framesWonA') ? frameScore() : null

      if (seenScore) input.seenScore = seenScore

      return outcome(await tournaments.finishSlot(id, slot(), input))
    }

    case 'clear':
      return outcome(await tournaments.clearSlotResult(id, slot()))
    default:
      throw new InvalidFormError('Unknown intent')
  }
}

function formText(value: FormDataEntryValue | null): string {
  const result = v.safeParse(FormText, value)

  if (!result.success) throw new InvalidFormError('Invalid form field')

  return result.output
}

function parse<const TSchema extends v.GenericSchema<FormValue, unknown>>(
  schema: TSchema,
  value: FormValue,
): v.InferOutput<TSchema> {
  const result = v.safeParse(schema, value)

  if (!result.success) throw new InvalidFormError('Invalid form field')

  return result.output
}

function outcome(result: Readonly<{ ok: true }> | Failure): ActionResult {
  return result.ok ? { ok: true } : { ok: false, error: failureCopy(result.reason) }
}

const FAILURES: Readonly<Record<Reason, string>> = {
  'unknown-tournament': 'Турнір не знайдено.',
  'invalid-input': 'Перевірте поля: деякі значення некоректні.',
  'invalid-status': 'Ця дія недоступна на поточному етапі турніру.',
  'round-started': 'Тур уже розпочався. Його дистанцію змінити не можна.',
  'tournament-changed': 'Турнір щойно змінили в іншій вкладці. Оновіть сторінку й повторіть.',
  'unknown-participant': 'Учасника не знайдено.',
  'duplicate-display-name': 'Учасник з такою назвою вже є.',
  'participants-present': 'Спершу приберіть учасників.',
  'invalid-draw': 'Для цього формату замало або забагато учасників.',
  'slot-not-ready': 'Матч ще не готовий: чекає на суперників.',
  'live-match-active': 'Матч уже грають.',
  'no-result': 'У матчу немає результату.',
  'downstream-locked': 'Наступні матчі вже почались або завершились.',
  'initialization-conflict': 'Не вдалося створити матч. Спробуйте ще раз.',
  'unknown-match': 'Матч уже не існує.',
  'match-locked': 'Матч уже завершується, його не скасувати.',
  ...FINISH_REFUSALS,
}

function failureCopy(reason: Reason): string {
  return FAILURES[reason]
}
