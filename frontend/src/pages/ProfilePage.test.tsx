import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ProfilePage } from './ProfilePage'

const authMock = vi.hoisted(() => ({
  user: {
    id: 8,
    username: 'researcher',
    email: 'researcher@example.com',
    email_verified: false,
    created_at: '2026-01-02T00:00:00Z',
  },
  updateProfile: vi.fn(),
  requestEmailOtp: vi.fn(),
}))

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => authMock,
}))

describe('ProfilePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.requestEmailOtp.mockResolvedValue({
      message: 'If eligible, an email will be sent.',
      cooldown_seconds: 60,
      expires_in_seconds: 300,
    })
  })

  it('shows the authenticated account data', () => {
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('researcher')).toBeInTheDocument()
    expect(screen.getByText('researcher@example.com')).toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveValue('researcher')
    expect(screen.getByLabelText('Email address')).toHaveValue(
      'researcher@example.com',
    )
    expect(screen.getByText('Email not verified')).toBeInTheDocument()
  })

  it('saves edited username and email', async () => {
    const user = userEvent.setup()
    authMock.updateProfile.mockResolvedValue(undefined)

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    )

    await user.clear(screen.getByLabelText('Username'))
    await user.type(screen.getByLabelText('Username'), 'updated-user')
    await user.clear(screen.getByLabelText('Email address'))
    await user.type(screen.getByLabelText('Email address'), 'updated@example.com')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(authMock.updateProfile).toHaveBeenCalledWith(
      'updated-user',
      'updated@example.com',
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Your profile has been updated.',
    )
  })

  it('shows a friendly duplicate-value error', async () => {
    const user = userEvent.setup()
    authMock.updateProfile.mockRejectedValue(
      new Error('That email address is already in use.'),
    )

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That email address is already in use.',
    )
  })

  it('requests verification for the authenticated account email', async () => {
    const user = userEvent.setup()

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: 'Send verification code' }))
    expect(authMock.requestEmailOtp).toHaveBeenCalledWith(
      'researcher@example.com',
      'verify_email',
    )
  })
})
