import {
  CircleUserRound,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  UserRound,
} from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { useAuth } from '../hooks/useAuth'
import { ThemeToggle } from './ThemeToggle'

function getPageTitle(pathname: string): string {
  if (pathname.startsWith('/dashboard')) return 'Dashboard'
  if (pathname.startsWith('/search')) return 'Semantic search'
  if (/^\/documents\/[^/]+/.test(pathname)) return 'Document'
  if (pathname.startsWith('/documents')) return 'Documents'
  if (pathname.startsWith('/profile')) return 'Profile'
  if (pathname.startsWith('/settings')) return 'Settings'
  return 'Chat'
}

interface TopBarProps {
  onOpenSidebar: () => void
  onToggleSidebar: () => void
  sidebarCollapsed: boolean
}

export function TopBar({
  onOpenSidebar,
  onToggleSidebar,
  sidebarCollapsed,
}: TopBarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const profileButtonRef = useRef<HTMLButtonElement>(null)
  const firstMenuItemRef = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    setProfileMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!profileMenuOpen) return

    function closeOnOutsidePointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !profileMenuRef.current?.contains(event.target)
      ) {
        setProfileMenuOpen(false)
      }
    }

    document.addEventListener('pointerdown', closeOnOutsidePointer)
    firstMenuItemRef.current?.focus()
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [profileMenuOpen])

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    )
    const activeElement = document.activeElement
    const currentIndex =
      activeElement instanceof HTMLElement ? items.indexOf(activeElement) : -1

    if (event.key === 'Escape') {
      event.preventDefault()
      setProfileMenuOpen(false)
      profileButtonRef.current?.focus()
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex =
        currentIndex < 0
          ? 0
          : (currentIndex + direction + items.length) % items.length
      items[nextIndex]?.focus()
    }

    if (event.key === 'Home') {
      event.preventDefault()
      items[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  async function handleLogout() {
    setProfileMenuOpen(false)
    let message: string | null = null
    try {
      await logout()
    } catch {
      message =
        'Signed out on this device, but the server could not revoke the session.'
    }
    navigate('/login', {
      replace: true,
      state: message ? { authMessage: message } : null,
    })
  }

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
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:inline-flex"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen aria-hidden="true" className="size-5" />
          ) : (
            <PanelLeftClose aria-hidden="true" className="size-5" />
          )}
        </button>
        <h1 className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
          {getPageTitle(location.pathname)}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <ThemeToggle />
        {user && (
          <div className="relative" ref={profileMenuRef}>
            <button
              ref={profileButtonRef}
              type="button"
              onClick={() => setProfileMenuOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setProfileMenuOpen(true)
                } else if (event.key === 'Escape' && profileMenuOpen) {
                  event.preventDefault()
                  setProfileMenuOpen(false)
                }
              }}
              aria-label={`Account menu for ${user.username}`}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-controls="account-menu"
              className="flex size-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <CircleUserRound aria-hidden="true" className="size-5" />
            </button>

            {profileMenuOpen && (
              <div
                id="account-menu"
                role="menu"
                aria-label="Account menu"
                onKeyDown={handleMenuKeyDown}
                className="absolute right-0 top-[calc(100%+0.625rem)] z-50 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10 dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="border-b border-slate-100 px-4 py-4 dark:border-slate-800">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {user.username}
                  </p>
                  <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                    {user.email || 'No email on file'}
                  </p>
                  {user.email && !user.email_verified && (
                    <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Email not verified
                    </p>
                  )}
                </div>
                <div className="p-2">
                  <Link
                    ref={firstMenuItemRef}
                    role="menuitem"
                    to="/profile"
                    onClick={() => setProfileMenuOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-700 outline-none transition hover:bg-slate-100 focus-visible:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800"
                  >
                    <UserRound aria-hidden="true" className="size-4 text-slate-500" />
                    Profile / My Account
                  </Link>
                  <Link
                    role="menuitem"
                    to="/settings"
                    onClick={() => setProfileMenuOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-700 outline-none transition hover:bg-slate-100 focus-visible:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800"
                  >
                    <Settings aria-hidden="true" className="size-4 text-slate-500" />
                    Settings
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-rose-700 outline-none transition hover:bg-rose-50 focus-visible:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/30 dark:focus-visible:bg-rose-950/30"
                  >
                    <LogOut aria-hidden="true" className="size-4" />
                    Logout
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  )
}
