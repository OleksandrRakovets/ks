import { HydratedMatchParticipant } from '@ks/core'
import type { SupportedLocale } from '@ks/i18n'
import * as v from 'valibot'

import type { ParticipantRecord, PlayerName } from './storage/records'

export function splitGuestDisplayName(displayName: string): PlayerName {
  const parts = displayName.split(' ')

  if (parts.length <= 1) return { firstName: '', lastName: displayName }

  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') }
}

export function presentParticipant(
  participant: ParticipantRecord,
  locale: SupportedLocale,
): HydratedMatchParticipant {
  const { playerRef, names } = participant

  if (!names) return v.parse(HydratedMatchParticipant, { displayName: playerRef, shortDisplayName: playerRef })

  return presentName(locale === 'en' ? names.en : names.uk)
}

/** A seat's full name and its short form, which abbreviates the first name. */
export function presentName({ firstName, lastName }: PlayerName): HydratedMatchParticipant {
  const displayName = `${firstName} ${lastName}`.trim()
  const initial = firstName.trim().charAt(0)

  return v.parse(HydratedMatchParticipant, {
    displayName,
    shortDisplayName: initial ? `${initial}. ${lastName}`.trim() : lastName.trim(),
  })
}
