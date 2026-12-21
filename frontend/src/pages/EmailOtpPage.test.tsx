import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import { EmailOtpPage } from './EmailOtpPage'

const authMock = vi.hoisted(() => ({
  requestEmailOtp: vi.fn(),
  verifyEmailOtp: vi.fn(),
}))

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMock,
}))

describe('EmailOtpPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.requestEmailOtp.mockResolvedValue({
      message: 'If eligible, an email will be sent.',
      cooldown_seconds: 60,
      expires_in_seconds: 300,
    })
    authMock.verifyEmailOtp.mockResolvedValue(undefined)
  })

  it('accepts a pasted six-digit code and completes verification', async () => {
    const user = userEvent.setup()
    authMock.verifyEmailOtp.mockImplementation(async () => undefined)

    render(
      <SettingsProvider>
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/verify-email',
              state: {
                email: 'researcher@example.com',
                purpose: 'verify_email',
                codeRequested: true,
              },
            },
          ]}
        >
          <Routes>
            <Route
              path="/verify-email"
              element={<EmailOtpPage purpose="verify_email" />}
            />
            <Route path="/dashboard" element={<p>Workspace ready</p>} />
          </Routes>
        </MemoryRouter>
      </SettingsProvider>,
    )

    const firstDigit = screen.getByRole('textbox', { name: 'Digit 1 of 6' })
    await user.click(firstDigit)
    await user.paste('123456')

    expect(screen.getByRole('textbox', { name: 'Digit 1 of 6' })).toHaveValue('1')
    expect(screen.getByRole('textbox', { name: 'Digit 6 of 6' })).toHaveValue('6')
    expect(screen.getByText('Code expires in 5:00.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Resend code in 60s/ })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Verify and continue' }))
    expect(authMock.verifyEmailOtp).toHaveBeenCalledWith(
      'researcher@example.com',
      'verify_email',
      '123456',
    )
    expect(await screen.findByText('Workspace ready')).toBeInTheDocument()
  })

  it('requests a passwordless login code for the entered email', async () => {
    const user = userEvent.setup()

    render(
      <SettingsProvider>
        <MemoryRouter initialEntries={['/email-login']}>
          <EmailOtpPage purpose="passwordless_login" />
        </MemoryRouter>
      </SettingsProvider>,
    )

    await user.type(
      screen.getByLabelText('Email address'),
      'researcher@example.com',
    )
    await user.click(screen.getByRole('button', { name: 'Send code' }))

    expect(authMock.requestEmailOtp).toHaveBeenCalledWith(
      'researcher@example.com',
      'passwordless_login',
    )
    expect(await screen.findByRole('group', { name: 'Six-digit verification code' }))
      .toBeInTheDocument()
  })

  it('uses the signup-verification purpose after registration', async () => {
    const user = userEvent.setup()

    render(
      <SettingsProvider>
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/verify-email',
              state: {
                email: 'new-user@example.com',
                purpose: 'signup_verification',
                codeRequested: true,
              },
            },
          ]}
        >
          <Routes>
            <Route
              path="/verify-email"
              element={<EmailOtpPage purpose="verify_email" />}
            />
            <Route path="/dashboard" element={<p>Workspace ready</p>} />
          </Routes>
        </MemoryRouter>
      </SettingsProvider>,
    )

    await user.click(screen.getByRole('textbox', { name: 'Digit 1 of 6' }))
    await user.paste('123456')
    await user.click(screen.getByRole('button', { name: 'Verify and continue' }))

    expect(authMock.verifyEmailOtp).toHaveBeenCalledWith(
      'new-user@example.com',
      'signup_verification',
      '123456',
    )
  })
})
