import { useEffect } from 'react'
import { Outlet, redirect } from 'react-router'

import { markInAppBrowser } from '@/features/in-app-browser/detection'
import { localeContext } from '@/i18n'

import type { Route } from './+types/layout-locale'

/** Localized pages choose a narrow (`layout-base`) or wide (`layout-wide`) width tree below this route. */
export const middleware: Array<Route.MiddlewareFunction> = [
  ({ request, context }) => {
    const url = new URL(request.url)

    if (url.pathname === '/en') {
      throw redirect(`/en/${url.search}`, 308)
    }

    context.set(localeContext, url.pathname.startsWith('/en/') ? 'en' : 'uk')
  },
]

export default function LayoutLocale() {
  useEffect(markInAppBrowser, [])

  return <Outlet />
}
