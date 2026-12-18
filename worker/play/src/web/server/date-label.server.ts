import * as v from 'valibot'

// Cloudflare omits request.cf in previews, as in the Worker entry's Clock time zone.
const RequestTimeZone = v.optional(v.string())

/** Formats a day as DD.MM.YYYY in the visitor's Cloudflare time zone, the zone of Match list days. */
export function requestDateLabel(request: Request, instant: number): string {
  return new Intl.DateTimeFormat('uk', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: v.parse(RequestTimeZone, request.cf?.timezone),
  }).format(instant)
}
