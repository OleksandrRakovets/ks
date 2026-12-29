import { Outlet, useLocation } from 'react-router'

import { AppShell } from '@/components/app-shell'
import { InAppBrowserNotice } from '@/features/in-app-browser/notice'

/**
 * App Shell for pages that use desktop width, such as the tournament bracket. Phones see the same
 * single column as narrow pages; wide pages have no form or control intent. A page marked
 * `data-fixed-viewport` gets exactly the viewport below the shell; the in-app notice scrolls away above it.
 */
export default function LayoutWide() {
  const location = useLocation()

  return (
    <div className="w-full">
      <InAppBrowserNotice key={`${location.pathname}${location.search}${location.hash}`} fullHeight={false} />
      <div className="flex min-h-dvh w-full flex-col has-[[data-fixed-viewport]]:h-dvh">
        <AppShell />
        <Outlet />
      </div>
    </div>
  )
}
