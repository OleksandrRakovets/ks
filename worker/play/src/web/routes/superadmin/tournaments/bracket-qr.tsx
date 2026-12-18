import { TournamentId } from '@ks/core'
import { useLoaderData } from 'react-router'
import * as v from 'valibot'

import { QrCapacityError, qrSvg } from '@/features/superadmin/qr-svg'
import { CopyLinkButton } from '@/features/superadmin/ui'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/bracket-qr'

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const id = v.safeParse(TournamentId, params.tournamentId)

  if (!id.success) throw new Response('Not found', { status: 404 })
  const result = await requireApplication(context).tournaments.readPublicTournament(id.output, 'uk')

  if (!result.ok) throw new Response('Unknown tournament', { status: 404 })

  const url = new URL(`/tournaments/${id.output}/`, request.url).href
  let svg = null

  try {
    svg = qrSvg(url)
  } catch (error) {
    if (!(error instanceof QrCapacityError)) throw error
  }

  return { title: result.tournament.title, url, svg }
}

export default function BracketQr() {
  const { title, url, svg } = useLoaderData<typeof loader>()

  return (
    <main className="mx-auto flex max-w-3xl flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white px-6 py-4 text-center shadow-sm print:border-0 print:shadow-none">
      <h1 className="max-w-full text-3xl font-bold tracking-tight break-words">{title}</h1>
      {svg === null ? (
        <p
          role="alert"
          className="max-w-md rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900"
        >
          Посилання задовге для QR-коду. Скопіюйте його й надішліть учасникам або відкрийте на телефоні вручну.
        </p>
      ) : (
        <>
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
            alt={`QR-код: ${url}`}
            width={420}
            height={420}
            className="size-[min(42vh,420px,100%)]"
          />
          <p className="text-lg text-slate-600">Скануйте, щоб відкрити сітку турніру</p>
        </>
      )}
      <p className="max-w-full font-mono text-[15px] break-all text-slate-500">{url}</p>
      <div className="print:hidden">
        <CopyLinkButton url={url} size="md" />
      </div>
    </main>
  )
}
