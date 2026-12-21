import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import { AuthPage } from './AuthPage'

const authMocks = vi.hoisted(() => ({
  user: null,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  claimLegacyData: vi.fn(),
}))

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMocks,
}))

function renderAuthPage(mode: 'login' | 'signup' | 'claim') {
  return render(
    <SettingsProvider>
      <MemoryRouter>
        <AuthPage mode={mode} />
      </MemoryRouter>
    </SettingsProvider>,
  )
}

beforeEach(() => {
  localStorage.removeItem('intellisearch-settings-v1')
  document.documentElement.classList.remove('dark')
  authMocks.user = null
  authMocks.isLoading = false
  authMocks.login.mockReset().mockResolvedValue(undefined)
  authMocks.register.mockReset().mockResolvedValue(undefined)
  authMocks.claimLegacyData.mockReset().mockResolvedValue(undefined)
})

describe('AuthPage', () => {
  it('presents passwordless sign-in as a secondary option without legacy claim', () => {
    renderAuthPage('login')

    const password = screen.getByLabelText('Password')
    const forgotPassword = screen.getByRole('link', { name: 'Forgot password?' })
    const signIn = screen.getByRole('button', { name: 'Sign in' })
    const emailLogin = screen.getByRole('link', {
      name: 'Continue with email code',
    })
    const createAccount = screen.getByRole('link', { name: 'Create account' })

    expect(
      password.compareDocumentPosition(forgotPassword) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      forgotPassword.compareDocumentPosition(signIn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByRole('separator', { name: 'Or' })).toBeInTheDocument()
    expect(emailLogin).toHaveAttribute('href', '/email-login')
    expect(createAccount).toHaveAttribute('href', '/signup')
    expect(screen.queryByRole('link', { name: 'Claim existing data' })).toBeNull()
    expect(screen.queryByText('Sign in with email code')).toBeNull()
  })

  it('switches the authentication shell between light and dark themes', async () => {
    const user = userEvent.setup()
    renderAuthPage('login')

    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'))

    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'))
  })

  it('shows registration requirements and rejects a weak password inline', async () => {
    const user = userEvent.setup()
    renderAuthPage('signup')

    await user.type(screen.getByLabelText('Username'), 'researcher')
    await user.type(screen.getByLabelText('Email address'), 'r@example.com')
    await user.type(screen.getByLabelText('Password'), 'abcdefghi1!xy')
    await user.type(screen.getByLabelText('Confirm password'), 'abcdefghi1!xy')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(screen.getByText('At least 12 characters')).toBeInTheDocument()
    expect(screen.getByText('One uppercase letter')).toBeInTheDocument()
    expect(screen.getByText('One number')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'meet all of the requirements',
    )
    expect(authMocks.register).not.toHaveBeenCalled()
  })

  it('toggles visibility for password and confirmation inputs', async () => {
    const user = userEvent.setup()
    renderAuthPage('signup')

    const password = screen.getByLabelText('Password')
    const confirmation = screen.getByLabelText('Confirm password')
    expect(password).toHaveAttribute('type', 'password')
    expect(confirmation).toHaveAttribute('type', 'password')

    await user.click(screen.getByRole('button', { name: 'Show password' }))
    await user.click(
      screen.getByRole('button', { name: 'Show confirm password' }),
    )
    expect(password).toHaveAttribute('type', 'text')
    expect(confirmation).toHaveAttribute('type', 'text')

    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    await user.click(
      screen.getByRole('button', { name: 'Hide confirm password' }),
    )
    expect(password).toHaveAttribute('type', 'password')
    expect(confirmation).toHaveAttribute('type', 'password')
  })

  it('applies the same password rules to legacy claims', () => {
    renderAuthPage('claim')

    expect(screen.getByLabelText('Email address')).toBeInTheDocument()
    expect(screen.getByLabelText('Confirm password')).toBeInTheDocument()
    expect(screen.getByLabelText('One-time claim secret')).toHaveAttribute(
      'type',
      'password',
    )
    expect(screen.getByText('One special character')).toBeInTheDocument()
  })

  it('submits the claim secret without persisting it and clears it after success', async () => {
    const user = userEvent.setup()
    const claimSecret = 'test-only-legacy-claim-secret-not-real-0001'
    localStorage.clear()
    sessionStorage.clear()
    renderAuthPage('claim')

    await user.type(screen.getByLabelText('Username'), 'researcher')
    await user.type(screen.getByLabelText('Email address'), 'r@example.com')
    await user.type(screen.getByLabelText('Password'), 'ABCDEFGH1!XY')
    await user.type(screen.getByLabelText('Confirm password'), 'ABCDEFGH1!XY')
    await user.type(screen.getByLabelText('One-time claim secret'), claimSecret)
    await user.click(screen.getByRole('button', { name: 'Claim data and sign in' }))

    expect(authMocks.claimLegacyData).toHaveBeenCalledWith(
      'researcher',
      'ABCDEFGH1!XY',
      'r@example.com',
      claimSecret,
    )
    expect(screen.getByLabelText('One-time claim secret')).toHaveValue('')
    const storedValues = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.getItem(localStorage.key(index) ?? '') ?? '',
    )
    expect(storedValues.join('')).not.toContain(claimSecret)
    expect(sessionStorage.length).toBe(0)
  })

  it('rejects a confirmation that does not match the password', async () => {
    const user = userEvent.setup()
    renderAuthPage('signup')

    await user.type(screen.getByLabelText('Username'), 'researcher')
    await user.type(screen.getByLabelText('Email address'), 'r@example.com')
    await user.type(screen.getByLabelText('Password'), 'Secure-pass9')
    await user.type(screen.getByLabelText('Confirm password'), 'Other-pass89')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your passwords do not match.',
    )
    expect(authMocks.register).not.toHaveBeenCalled()
  })

  it('keeps login compatible with passwords that do not meet signup rules', async () => {
    const user = userEvent.setup()
    renderAuthPage('login')

    await user.type(screen.getByLabelText('Username'), 'researcher')
    await user.type(screen.getByLabelText('Password'), 'x')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(authMocks.login).toHaveBeenCalledWith('researcher', 'x')
  })

  it('submits a valid new password and matching confirmation', async () => {
    const user = userEvent.setup()
    renderAuthPage('signup')

    await user.type(screen.getByLabelText('Username'), 'researcher')
    await user.type(screen.getByLabelText('Email address'), 'r@example.com')
    await user.type(screen.getByLabelText('Password'), 'Secure-pass9')
    await user.type(screen.getByLabelText('Confirm password'), 'Secure-pass9')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(authMocks.register).toHaveBeenCalledWith(
      'researcher',
      'Secure-pass9',
      'r@example.com',
    )
  })

  it.each(['login', 'claim'] as const)(
    'toggles password visibility on the %s form',
    async (mode) => {
      const user = userEvent.setup()
      renderAuthPage(mode)

      const password = screen.getByLabelText('Password')
      expect(password).toHaveAttribute('type', 'password')
      await user.click(screen.getByRole('button', { name: 'Show password' }))
      expect(password).toHaveAttribute('type', 'text')
    },
  )
})
