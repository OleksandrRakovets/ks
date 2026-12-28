import { Link, Outlet } from 'react-router'

import { superadminContext } from '@/server/context.server'

import type { Route } from './+types/layout'

/** 404s every console loader and action the Worker did not verify, such as a path variant its gate missed. */
export const middleware: Array<Route.MiddlewareFunction> = [
  ({ context }) => {
    if (!context.get(superadminContext)) throw new Response('Not Found', { status: 404 })
  },
]

/**
 * Organizer console: an unlocalized Ukrainian, light, desktop-first layout tree, deliberately
 * independent of Play's dark narrow App Shell and theme cookie.
 */
export default function SuperadminLayout() {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 [color-scheme:light]">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-6 px-6">
          <Link to="/superadmin/tournaments/" className="text-lg font-bold tracking-tight">
            KS · Організатор
          </Link>
          <nav className="flex gap-4 text-slate-600">
            <Link to="/superadmin/tournaments/" className="hover:text-slate-900">
              Турніри
            </Link>
          </nav>
        </div>
      </header>
      <div className="mx-auto max-w-[1400px] px-6 py-8">
        <Outlet />
      </div>
    </div>
  )
}
