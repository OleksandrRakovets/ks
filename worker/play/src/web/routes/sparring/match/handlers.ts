import { MatchCommand, MatchId, TournamentId } from '@ks/core'
import { type GameKey, registry } from '@ks/gameplay/definitions'
import { keys, type SupportedLocale } from '@ks/i18n'
import { redirect } from 'react-router'
import * as v from 'valibot'

import type {
  ControlActionData,
  FinishedMatchData,
  MatchPageData,
  MatchPageDecision,
  MatchPageLinks,
  ProtocolPageData,
} from '@/features/sparring/match/types'
import { matchProtocolUrl, matchSetupUrl, matchUrl } from '@/features/sparring/urls'
import { tournamentMatchUrl, tournamentUrl } from '@/features/tournament/urls'
import { localeFromContext, localizedPath } from '@/i18n'
import type { AppLoadContext } from '@/server/context.server'
import { requireApplication } from '@/server/context.server'
import { noticeCookie } from '@/server/notice.server'

type RouteArgs = {
  params: { matchId?: string; tournamentId?: string }
  request: Request
  context: AppLoadContext
}

/** The Match's owner: a tournament when the route sits under one, otherwise sparring. */
type Owner = TournamentId | null

const SubmittedMatchCommand = v.pipe(v.string(), v.parseJson(), MatchCommand)

export async function loadMatchPage<K extends GameKey>(
  args: RouteArgs,
  expectedGameKey: K,
): Promise<MatchPageData<K>> {
  const matchId = matchIdFromParams(args.params)
  const owner = ownerFromParams(args.params)
  const locale = localeFromContext(args.context)
  const application = requireApplication(args.context)

  const result =
    owner === null
      ? await application.sparring.readMatch(matchId, locale, expectedGameKey)
      : await application.tournaments.readMatch(owner, matchId, locale, expectedGameKey)

  if (!result.ok) {
    switch (result.reason) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Keep the single-reason contract exhaustive.
      case 'unknown-match':
        throw new Response('Unknown match', { status: 404 })
      default:
        throw new Error('Unhandled match read failure', { cause: result.reason satisfies never })
    }
  }

  return decideMatchPage(
    { ...result, gameTitle: registry[expectedGameKey].meta.title[locale] },
    owner === null
      ? sparringLinks(matchId, expectedGameKey, locale, result.lifecycle === 'finished' ? result : null)
      : tournamentLinks(owner, matchId, expectedGameKey, locale),
  )
}

export async function loadMatchProtocolPage<K extends GameKey>(
  args: RouteArgs,
  expectedGameKey: K,
): Promise<ProtocolPageData<K>> {
  const protocol = await loadMatchProtocol(args, expectedGameKey)
  const owner = ownerFromParams(args.params)
  const locale = localeFromContext(args.context)

  return decideMatchPage(
    protocol,
    owner === null
      ? sparringLinks(protocol.matchId, expectedGameKey, locale, null)
      : tournamentLinks(owner, protocol.matchId, expectedGameKey, locale),
  )
}

/** Match page action: a single `intent=discard` field selects discard; otherwise the form carries one Command. */
export async function matchAction(
  args: RouteArgs,
  expectedGameKey: GameKey,
): Promise<ControlActionData | Response> {
  const matchId = matchIdFromParams(args.params)
  const owner = ownerFromParams(args.params)
  const form = await args.request.formData()

  if (!form.has('intent')) return commandMatchAction(args.context, owner, matchId, form, expectedGameKey)

  if (form.getAll('intent').length !== 1 || form.get('intent') !== 'discard' || form.has('command'))
    return { ok: false, errorKey: keys.match.control.invalidCommandPayload }

  return discardMatchAction(args.context, owner, matchId, expectedGameKey)
}

async function commandMatchAction(
  context: AppLoadContext,
  owner: Owner,
  matchId: MatchId,
  form: FormData,
  expectedGameKey: GameKey,
): Promise<ControlActionData> {
  const command = v.safeParse(SubmittedMatchCommand, form.get('command'))

  if (!command.success) {
    return { ok: false, errorKey: keys.match.control.invalidCommandPayload }
  }

  const application = requireApplication(context)

  const result =
    owner === null
      ? await application.sparring.submitMatchCommand(matchId, command.output, expectedGameKey)
      : await application.tournaments.submitMatchCommand(owner, matchId, command.output, expectedGameKey)

  if (!result.ok) {
    switch (result.reason) {
      case 'unknown-match':
        throw new Response('Unknown match', { status: 404 })
      case 'match-finished':
      case 'match-locked':
        return { ok: false, errorKey: keys.match.control.matchLocked }
      case 'invalid-command':
      case 'command-id-conflict':
        return { ok: false, errorKey: keys.match.control.invalidCommandPayload }
      default:
        throw new Error('Unhandled command failure', { cause: result.reason satisfies never })
    }
  }

  if (result.outcome._tag === 'rejected')
    return {
      ok: false,
      errorKey:
        result.outcome.reason.code === 'correction-not-available'
          ? keys.match.control.correctionUnavailable
          : keys.match.control.commandRejectedByRules,
    }

  return { ok: true }
}

async function discardMatchAction(
  context: AppLoadContext,
  owner: Owner,
  matchId: MatchId,
  expectedGameKey: GameKey,
): Promise<ControlActionData | Response> {
  const application = requireApplication(context)

  const result =
    owner === null
      ? await application.sparring.discardMatch(matchId, expectedGameKey)
      : await application.tournaments.discardMatch(owner, matchId, expectedGameKey)

  if (!result.ok) {
    switch (result.reason) {
      case 'unknown-match':
        throw new Response('Unknown match', { status: 404 })
      case 'match-locked':
        return { ok: false, errorKey: keys.match.control.matchLocked }
      default:
        throw new Error('Unhandled discard failure', { cause: result.reason satisfies never })
    }
  }

  const locale = localeFromContext(context)

  // The slot returns to the bracket's queue, which the tournament page shows.
  if (owner !== null) return redirect(tournamentUrl(owner, locale), 303)

  return redirect(localizedPath('/sparring/', locale), {
    status: 303,
    headers: { 'Set-Cookie': noticeCookie('match-discarded') },
  })
}

function matchIdFromParams(params: RouteArgs['params']): MatchId {
  const matchId = v.safeParse(MatchId, params.matchId)

  if (!matchId.success) throw new Response('Invalid matchId', { status: 400 })

  return matchId.output
}

function ownerFromParams(params: RouteArgs['params']): Owner {
  if (params.tournamentId === undefined) return null
  const tournamentId = v.safeParse(TournamentId, params.tournamentId)

  if (!tournamentId.success) throw new Response('Invalid tournamentId', { status: 400 })

  return tournamentId.output
}

async function loadMatchProtocol<K extends GameKey>(args: RouteArgs, expectedGameKey: K) {
  const matchId = matchIdFromParams(args.params)
  const owner = ownerFromParams(args.params)
  const locale = localeFromContext(args.context)
  const application = requireApplication(args.context)

  const result =
    owner === null
      ? await application.sparring.readMatchProtocol(matchId, locale, expectedGameKey)
      : await application.tournaments.readMatchProtocol(owner, matchId, locale, expectedGameKey)

  if (!result.ok) {
    switch (result.reason) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Keep the single-reason contract exhaustive.
      case 'unknown-match':
        throw new Response('Unknown match', { status: 404 })
      default:
        throw new Error('Unhandled Protocol read failure', { cause: result.reason satisfies never })
    }
  }

  return { ...result, gameTitle: registry[expectedGameKey].meta.title[locale] }
}

function decideMatchPage<Data extends { lifecycle: 'active' | 'finished' }>(
  match: Data,
  links: MatchPageLinks,
): MatchPageDecision<Data> {
  // SAFETY: lifecycle is the checked discriminant used by both Extract branches.
  return match.lifecycle === 'finished'
    ? { page: 'result', match: match as Extract<Data, { lifecycle: 'finished' }>, links }
    : { page: 'control', match: match as Extract<Data, { lifecycle: 'active' }>, links }
}

/**
 * A sparring Match page's links. Operators always exit to the live list, wherever they entered the
 * match from; a finished Match page offers a rematch, except for a long pyramid without its rollover.
 */
function sparringLinks(
  matchId: MatchId,
  gameKey: GameKey,
  locale: SupportedLocale,
  finished: Pick<FinishedMatchData, 'participants' | 'targets' | 'gameConfiguration'> | null,
): MatchPageLinks {
  return {
    match: matchUrl(gameKey, matchId, locale),
    protocol: matchProtocolUrl(gameKey, matchId, locale),
    live: `/api/sparring-match/${matchId}/live/`,
    exit: localizedPath('/sparring/matches/', locale),
    rematch: finished === null ? null : rematchUrl(gameKey, locale, finished),
  }
}

/** A Tournament Match's links: its pages and socket sit under its tournament, which it exits to. */
function tournamentLinks(
  tournamentId: TournamentId,
  matchId: MatchId,
  gameKey: GameKey,
  locale: SupportedLocale,
): MatchPageLinks {
  const match = tournamentMatchUrl(tournamentId, gameKey, matchId, locale)

  return {
    match,
    protocol: `${match}protocol/`,
    live: `/api/tournament-match/${matchId}/live/`,
    exit: tournamentUrl(tournamentId, locale),
    rematch: null,
  }
}

function rematchUrl(
  gameKey: GameKey,
  locale: SupportedLocale,
  {
    participants,
    targets,
    gameConfiguration,
  }: Pick<FinishedMatchData, 'participants' | 'targets' | 'gameConfiguration'>,
): string | null {
  if (gameKey === 'free-pyramid-long' && gameConfiguration?.rackRollover === undefined) return null
  const rematch = { playerNames: { A: participants.A.displayName, B: participants.B.displayName }, targets }

  return matchSetupUrl(
    gameKey,
    locale,
    gameConfiguration === undefined ? rematch : { ...rematch, gameConfiguration },
  )
}
