import { SystemClock, UnixEpochMilliseconds } from '@ks/core'
import { useSyncExternalStore } from 'react'
import * as v from 'valibot'

import { safeNormalizeDisplayName } from '@/features/sparring/setup/player-name'

const RECENT_PLAYERS_KEY = 'ks.sparring.recentPlayers.v1'

const MAX_RECENT_PLAYERS = 5

type RecentPlayer = {
  name: string
  lastUsedAt: UnixEpochMilliseconds
}

type RecentPlayersStore = {
  version: 1
  players: Array<RecentPlayer>
}

const RecentPlayersStore = v.object({
  version: v.literal(1),
  players: v.array(v.object({ name: v.string(), lastUsedAt: UnixEpochMilliseconds })),
})

function normalizeRecentKey(name: string): string {
  return name.trim().replaceAll(/\s+/g, ' ').toLocaleLowerCase()
}

function readRecentPlayers(): Array<RecentPlayer> {
  try {
    const raw = localStorage.getItem(RECENT_PLAYERS_KEY)

    if (raw === null || raw.length === 0) return []
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), RecentPlayersStore), raw)

    return parsed.success ? parsed.output.players.slice(0, MAX_RECENT_PLAYERS) : []
  } catch {
    return []
  }
}

const EMPTY_RECENT_PLAYERS: Array<RecentPlayer> = []

let clientRecentPlayers: Array<RecentPlayer> | undefined

function writeRecentPlayers(players: Array<RecentPlayer>) {
  clientRecentPlayers = players

  try {
    localStorage.setItem(
      RECENT_PLAYERS_KEY,
      JSON.stringify({ version: 1, players } satisfies RecentPlayersStore),
    )
  } catch {
    // Recent suggestions are best-effort browser-local UX only.
  }
}

function getClientRecentPlayers(): Array<RecentPlayer> {
  clientRecentPlayers ??= readRecentPlayers()

  return clientRecentPlayers
}

function getServerRecentPlayers(): Array<RecentPlayer> {
  return EMPTY_RECENT_PLAYERS
}

function subscribeRecentPlayers() {
  return () => {}
}

export function rememberRecentPlayers(names: Array<string>) {
  const now = new SystemClock().nowMs()
  const existing = getClientRecentPlayers()
  const byName = new Map(existing.map((player) => [normalizeRecentKey(player.name), player]))

  for (const rawName of names) {
    const name = safeNormalizeDisplayName(rawName)

    if (name === null) continue
    byName.set(normalizeRecentKey(name), { name, lastUsedAt: now })
  }

  writeRecentPlayers(
    [...byName.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, MAX_RECENT_PLAYERS),
  )
}

export function useRecentPlayers() {
  return useSyncExternalStore(subscribeRecentPlayers, getClientRecentPlayers, getServerRecentPlayers)
}

export function recentPlayerSuggestions(players: Array<RecentPlayer>, excludedName: string): Array<string> {
  const excludedKey = normalizeRecentKey(excludedName)

  return players
    .filter((player) => normalizeRecentKey(player.name) !== excludedKey)
    .slice(0, MAX_RECENT_PLAYERS)
    .map((player) => player.name)
}
