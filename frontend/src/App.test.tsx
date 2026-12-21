import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'

describe('authentication routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState({}, '', '/documents')
  })

  it('redirects protected pages to login without a session', async () => {
    render(<App />)

    expect(
      await screen.findByRole('heading', {
        name: 'Sign in to your workspace',
      }),
    ).toBeInTheDocument()
  })

  it('makes signup and legacy-claim forms reachable from login', async () => {
    render(<App />)

    fireEvent.click(
      await screen.findByRole('link', { name: 'Create account' }),
    )
    expect(
      screen.getByRole('heading', { name: 'Create your account' }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('link', { name: 'Claim existing data' }),
    )
    expect(
      screen.getByRole('heading', { name: 'Claim your local data' }),
    ).toBeInTheDocument()
  })

  it('clears an expired stored token and redirects to login', async () => {
    sessionStorage.setItem('intellisearch-access-token', 'expired-token')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Invalid or expired session.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    render(<App />)

    expect(
      await screen.findByRole('heading', {
        name: 'Sign in to your workspace',
      }),
    ).toBeInTheDocument()
    expect(sessionStorage.getItem('intellisearch-access-token')).toBeNull()
  })
})
