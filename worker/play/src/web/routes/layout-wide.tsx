import { Outlet, useLocation } from 'react-router'

import { AppShell } from '@/components/app-shell'
import { InAppBrowserNotice } from '@/features/in-app-browser/notice'

/**
 * App Shell for reading pages that use desktop width, such as the tournament bracket tree. Phones see
 * the same single column as narrow pages; wide pages have no form or control intent.
 */
export default function LayoutWide() {
  const location = useLocation()

  return (
    <div className="w-full">
      <InAppBrowserNotice key={`${location.pathname}${location.search}${location.hash}`} fullHeight={false} />
      <div className="flex min-h-dvh w-full flex-col">
        <AppShell />
        <Outlet />
      </div>
    </div>
  )
}
