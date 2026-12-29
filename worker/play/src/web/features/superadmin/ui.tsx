import type { TournamentStatus, TournamentView } from '@ks/application'
import { keys } from '@ks/i18n'
import { type ComponentProps, type ReactNode, useEffect, useState } from 'react'
import { useFetcher } from 'react-router'

import { cn } from '@/components/ui/utils'
import { formatLabel } from '@/features/tournament/presentation'
import { translators } from '@/root'

export type FinishRefusal = Extract<
  NonNullable<TournamentView['slots'][number]['finish']>,
  { ok: false }
>['reason']

/** Why the server refuses to finish a slot: shown beside the button and as the command's failure. */
export const FINISH_REFUSALS: Readonly<Record<FinishRefusal, string>> = {
  'no-score': 'Спершу збережіть рахунок.',
  'score-changed': 'Рахунок змінився, оновіть сторінку.',
  'score-out-of-range': 'Рахунок партій: від -1 (технічна поразка) до дистанції матчу.',
  'target-not-reached': 'Жодна сторона ще не набрала потрібну кількість партій.',
  'both-at-target': 'Обидві сторони не можуть набрати дистанцію матчу. Виправте рахунок.',
  'both-forfeited': 'Технічна поразка (-1) не може бути в обох сторін.',
  'slot-changed': 'Матч щойно змінили в іншій вкладці. Оновіть сторінку й повторіть.',
  'no-live-match': 'Цей матч зараз не грають.',
}

export function RoundLabel({ roundKey }: { roundKey: keyof typeof keys.tournament.rounds }) {
  const t = translators.uk

  return t(keys.tournament.rounds[roundKey])
}

/** Organizer console copy is Ukrainian JSX; it is not part of Play's localized surfaces. */
export type ActionResult = { readonly ok: true } | { readonly ok: false; readonly error: string }

type Tone = 'primary' | 'secondary' | 'danger' | 'ghost' | 'warning'

export function buttonClass(tone: Tone = 'secondary', size: 'sm' | 'md' = 'md') {
  return cn(
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-45',
    size === 'sm' ? 'h-9 px-3 text-[15px]' : 'h-10 px-4 text-base',
    tone === 'primary' && 'border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700',
    tone === 'secondary' && 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50',
    tone === 'danger' && 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
    tone === 'warning' && 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100',
    tone === 'ghost' && 'border-transparent bg-transparent text-slate-700 hover:bg-slate-100',
  )
}

export function Button({
  tone,
  size,
  className,
  type = 'button',
  ...props
}: ComponentProps<'button'> & { tone?: Tone; size?: 'sm' | 'md' }) {
  // oxlint-disable-next-line react/button-has-type -- `type` defaults to 'button'; forms pass 'submit'.
  return <button type={type} className={cn(buttonClass(tone, size), className)} {...props} />
}

export const inputClass =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none placeholder:text-slate-400 focus-visible:border-emerald-600 focus-visible:ring-3 focus-visible:ring-emerald-500/20 disabled:bg-slate-100'

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn('flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm', className)}
    >
      <header className="flex min-h-14 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </header>
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </section>
  )
}

export function StatusBadge({ status }: { status: TournamentStatus }) {
  const label = { draft: 'Чернетка', registration: 'Реєстрація', active: 'Триває', finished: 'Завершено' }[
    status
  ]

  return (
    <span
      className={cn(
        'inline-flex h-7 items-center rounded-full border px-2.5 text-[15px] font-semibold',
        status === 'draft' && 'border-amber-300 bg-amber-50 text-amber-900',
        status === 'registration' && 'border-sky-300 bg-sky-50 text-sky-800',
        status === 'active' && 'border-emerald-300 bg-emerald-50 text-emerald-800',
        status === 'finished' && 'border-slate-300 bg-slate-100 text-slate-700',
      )}
    >
      {label}
    </span>
  )
}

export function Chip({
  tone = 'slate',
  children,
}: {
  tone?: 'slate' | 'emerald' | 'amber' | 'sky'
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex h-7 items-center rounded-md px-2 text-[15px] font-semibold whitespace-nowrap',
        tone === 'slate' && 'bg-slate-100 text-slate-700',
        tone === 'emerald' && 'bg-emerald-100 text-emerald-800',
        tone === 'amber' && 'bg-amber-100 text-amber-900',
        tone === 'sky' && 'bg-sky-100 text-sky-800',
      )}
    >
      {children}
    </span>
  )
}

/** One fetcher per form, so each form shows its own pending state and failure. */
export function useConsoleAction() {
  const fetcher = useFetcher<ActionResult>()
  const error = fetcher.state === 'idle' && fetcher.data?.ok === false ? fetcher.data.error : null

  return { fetcher, error, busy: fetcher.state !== 'idle' }
}

export function FormError({ error }: { error: string | null }) {
  return error === null ? null : (
    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">
      {error}
    </p>
  )
}

/**
 * Copies a link. Feedback belongs to the URL it was given for, so a new URL starts fresh; when the
 * clipboard rejects, the link appears selected for a manual copy.
 */
export function CopyLinkButton({ url, size = 'sm' }: { url: string; size?: 'sm' | 'md' }) {
  const [state, setState] = useState<{ url: string; status: 'copied' | 'failed' } | null>(null)
  const status = state?.url === url ? state.status : null

  useEffect(() => {
    if (status !== 'copied') return undefined
    const timer = window.setTimeout(() => setState(null), 1800)

    return () => window.clearTimeout(timer)
  }, [status])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setState({ url, status: 'copied' })
    } catch {
      setState({ url, status: 'failed' })
    }
  }

  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2" aria-live="polite">
      <Button size={size} className="print:hidden" onClick={() => void copy()}>
        {status === 'copied' ? '✓ Скопійовано' : 'Копіювати посилання'}
      </Button>
      {status === 'failed' ? (
        <label className="flex min-w-0 flex-col gap-1 text-left text-[15px] text-slate-600">
          Не вдалося скопіювати. Виділіть і скопіюйте вручну:
          <input
            readOnly
            value={url}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- The manual copy fallback is the next step.
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            className={cn(inputClass, 'h-9 min-w-72 font-mono text-[15px]')}
          />
        </label>
      ) : null}
    </span>
  )
}

export function formatName(format: TournamentView['bracketFormat']) {
  return format.startsWith('s') ? `${formatLabel(format)} (олімпійка)` : formatLabel(format)
}
