import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import { PasswordResetPage } from './PasswordResetPage'

const apiMocks = vi.hoisted(() => ({
  requestEmailOtp: vi.fn(),
  verifyPasswordResetOtp: vi.fn(),
}))
const authMocks = vi.hoisted(() => ({
  completePasswordReset: vi.fn(),
}))

vi.mock('../services/api', () => apiMocks)
vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMocks,
}))

function renderPage() {
  return render(
    <SettingsProvider>
      <MemoryRouter initialEntries={['/forgot-password']}>
        <Routes>
          <Route path="/forgot-password" element={<PasswordResetPage />} />
          <Route path="/login" element={<p>Password reset complete</p>} />
        </Routes>
      </MemoryRouter>
    </SettingsProvider>,
  )
}

describe('PasswordResetPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.requestEmailOtp.mockResolvedValue({
      message: 'If eligible, an email will be sent.',
      cooldown_seconds: 60,
      expires_in_seconds: 300,
    })
    apiMocks.verifyPasswordResetOtp.mockResolvedValue({
      reset_token: 'short-lived-reset-grant',
      expires_at: '2026-12-20T12:10:00Z',
    })
    authMocks.completePasswordReset.mockResolvedValue({
      message: 'Your password has been updated. Please sign in.',
    })
  })

  it('requests a code, verifies it, and submits a new password', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('Email address'), 'user@example.com')
    await user.click(screen.getByRole('button', { name: 'Send reset code' }))
    expect(apiMocks.requestEmailOtp).toHaveBeenCalledWith(
      'user@example.com',
      'password_reset',
    )

    const firstDigit = screen.getByRole('textbox', { name: 'Digit 1 of 6' })
    await user.click(firstDigit)
    await user.paste('123456')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))
    expect(apiMocks.verifyPasswordResetOtp).toHaveBeenCalledWith(
      'user@example.com',
      '123456',
    )

    const password = await screen.findByLabelText('New password')
    await user.type(password, 'ABCDEFGH1!XY')
    await user.type(screen.getByLabelText('Confirm password'), 'ABCDEFGH1!XY')
    await user.click(screen.getByRole('button', { name: 'Update password' }))

    expect(authMocks.completePasswordReset).toHaveBeenCalledWith(
      'user@example.com',
      'short-lived-reset-grant',
      'ABCDEFGH1!XY',
    )
    expect(await screen.findByText('Password reset complete')).toBeInTheDocument()
  })

  it('enforces the shared password policy and exposes accessible visibility toggles', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(screen.getByLabelText('Email address'), 'user@example.com')
    await user.click(screen.getByRole('button', { name: 'Send reset code' }))
    await screen.findByRole('group', { name: 'Six-digit verification code' })
    await user.click(screen.getByRole('textbox', { name: 'Digit 1 of 6' }))
    await user.paste('123456')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))

    const password = await screen.findByLabelText('New password')
    const confirmation = screen.getByLabelText('Confirm password')
    await user.type(password, 'abcdefghi1!xy')
    await user.type(confirmation, 'abcdefghi1!xy')
    await user.click(screen.getByRole('button', { name: 'Update password' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'uppercase letter, a number, and a special character',
    )
    expect(authMocks.completePasswordReset).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Show new password' }))
    expect(password).toHaveAttribute('type', 'text')
    await user.click(screen.getByRole('button', { name: 'Hide new password' }))
    expect(password).toHaveAttribute('type', 'password')
  })
})
