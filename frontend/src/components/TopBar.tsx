import { Cpu, Menu } from 'lucide-react'
import { useLocation } from 'react-router-dom'

import { useSettings } from '../hooks/useSettings'
import { BackendStatus } from './BackendStatus'
import { ThemeToggle } from './ThemeToggle'

function getPageTitle(pathname: string): string {
  if (pathname.startsWith('/dashboard')) return 'Dashboard'
  if (pathname.startsWith('/search')) return 'Semantic search'
  if (/^\/documents\/[^/]+/.test(pathname)) return 'Document'
  if (pathname.startsWith('/documents')) return 'Documents'
  if (pathname.startsWith('/settings')) return 'Settings'
  return 'Chat'
}

export function TopBar({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const location = useLocation()
  const { settings } = useSettings()

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/80 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Open sidebar"
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
        >
          <Menu className="size-5" />
        </button>
        <h1 className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
          {getPageTitle(location.pathname)}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <span
          title="Active model (change in Settings)"
          className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 sm:inline-flex"
        >
          <Cpu className="size-3.5" />
          {settings.model}
        </span>
        <span className="hidden md:inline-flex">
          <BackendStatus />
        </span>
        <ThemeToggle />
      </div>
    </header>
  )
}
