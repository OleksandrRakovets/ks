import { PositiveInteger, TournamentId } from '@ks/core'
import { useLoaderData } from 'react-router'
import * as v from 'valibot'

import { QrCapacityError, qrSvg } from '@/features/superadmin/qr-svg'
import { participantNames, sideName } from '@/features/superadmin/slot-forms'
import { CopyLinkButton, RoundLabel } from '@/features/superadmin/ui'
import { tournamentMatchUrl } from '@/features/tournament/urls'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/qr'

const SlotNumber = v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), PositiveInteger)

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const id = v.safeParse(TournamentId, params.tournamentId)
  const slotNumber = v.safeParse(SlotNumber, params.slotNumber)

  if (!id.success || !slotNumber.success) throw new Response('Not found', { status: 404 })
  const result = await requireApplication(context).tournaments.readAdminTournament(id.output, 'uk')
  const slot = result.ok ? result.tournament.slots[slotNumber.output - 1] : undefined
  const liveMatchId = slot?.liveMatchId ?? null

  // A finished live match keeps its ID, but its URL now shows the Result, not scoring.
  if (!result.ok || slot === undefined || liveMatchId === null || slot.resultSource !== null)
    throw new Response('No live match for this slot', { status: 404 })
  const names = participantNames(result.tournament)
  const path = tournamentMatchUrl(id.output, result.tournament.gameKey, liveMatchId, 'uk')
  const url = new URL(path, request.url).href

  return {
    title: result.tournament.title,
    slotNumber: slot.slotNumber,
    roundKey: slot.roundKey,
    tableLabel: slot.tableLabel,
    sides: [sideName(slot.sides.A, names), sideName(slot.sides.B, names)] as const,
    url,
    svg: scoringQr(url),
  }
}

function scoringQr(url: string): string | null {
  try {
    return qrSvg(url)
  } catch (error) {
    if (error instanceof QrCapacityError) return null
    throw error
  }
}

export default function SlotQr() {
  const data = useLoaderData<typeof loader>()

  return (
    <main className="mx-auto flex max-w-3xl flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white px-6 py-4 text-center shadow-sm print:border-0 print:shadow-none">
      <p className="text-xl text-slate-600">{data.title}</p>
      <div className="flex items-center gap-3 text-2xl font-semibold text-slate-700">
        <span className="tabular-nums">#{data.slotNumber}</span>
        <span>·</span>
        <span>
          <RoundLabel roundKey={data.roundKey} />
        </span>
      </div>
      {data.tableLabel === null ? null : (
        <p className="text-6xl font-black tracking-tight">Стіл {data.tableLabel}</p>
      )}
      <p className="grid max-w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 text-2xl font-semibold">
        <span className="text-right break-words">{data.sides[0]}</span>
        <span className="text-slate-400">vs</span>
        <span className="text-left break-words">{data.sides[1]}</span>
      </p>
      {data.svg === null ? (
        <p
          role="alert"
          className="max-w-md rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900"
        >
          Посилання задовге для QR-коду. Скопіюйте його й надішліть судді або відкрийте на телефоні вручну.
        </p>
      ) : (
        <>
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(data.svg)}`}
            alt={`QR-код: ${data.url}`}
            width={420}
            height={420}
            className="size-[min(42vh,420px,100%)]"
          />
          <p className="text-lg text-slate-600">Скануйте, щоб вести рахунок</p>
        </>
      )}
      <p className="max-w-full font-mono text-[15px] break-all text-slate-500">{data.url}</p>
      <CopyLinkButton url={data.url} size="md" />
    </main>
  )
}
