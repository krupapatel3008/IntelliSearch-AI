import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TopBar } from './TopBar'

const authMock = vi.hoisted(() => ({
  user: {
    id: 8,
    username: 'researcher',
    email: 'researcher@example.com',
    email_verified: false,
    created_at: '2026-01-02T00:00:00Z',
  },
  logout: vi.fn(),
}))

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMock,
}))

vi.mock('./ThemeToggle', () => ({
  ThemeToggle: () => null,
}))

function CurrentLocation() {
  const location = useLocation()
  return <p>Current route: {location.pathname}</p>
}

function renderTopBar() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <TopBar
        onOpenSidebar={vi.fn()}
        onToggleSidebar={vi.fn()}
        sidebarCollapsed={false}
      />
      <CurrentLocation />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authMock.logout.mockReset().mockResolvedValue(undefined)
})

describe('TopBar', () => {
  it('offers responsive sidebar controls without exposing model or backend status', () => {
    renderTopBar()

    expect(screen.getByRole('button', { name: 'Open sidebar' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Collapse sidebar' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('llama3.2')).not.toBeInTheDocument()
    expect(screen.queryByText('Backend online')).not.toBeInTheDocument()
  })

  it('shows authenticated details and closes the account menu on outside click', async () => {
    const user = userEvent.setup()
    renderTopBar()

    await user.click(
      screen.getByRole('button', { name: 'Account menu for researcher' }),
    )

    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(screen.getByText('researcher@example.com')).toBeInTheDocument()
    expect(screen.getByText('Email not verified')).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Profile / My Account' }),
    ).toHaveAttribute('href', '/profile')
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )

    await user.click(screen.getByRole('heading', { name: 'Dashboard' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes on Escape and restores focus to the account button', async () => {
    const user = userEvent.setup()
    renderTopBar()

    const accountButton = screen.getByRole('button', {
      name: 'Account menu for researcher',
    })
    await user.click(accountButton)
    expect(
      screen.getByRole('menuitem', { name: 'Profile / My Account' }),
    ).toHaveFocus()

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(accountButton).toHaveFocus()
  })

  it('closes after profile navigation and uses the existing logout flow', async () => {
    const user = userEvent.setup()
    renderTopBar()

    await user.click(
      screen.getByRole('button', { name: 'Account menu for researcher' }),
    )
    await user.click(
      screen.getByRole('menuitem', { name: 'Profile / My Account' }),
    )
    expect(screen.getByText('Current route: /profile')).toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Account menu for researcher' }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Logout' }))

    await waitFor(() =>
      expect(authMock.logout).toHaveBeenCalledOnce(),
    )
    expect(screen.getByText('Current route: /login')).toBeInTheDocument()
  })
})
