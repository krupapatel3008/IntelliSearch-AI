import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useConversations } from '../hooks/useConversations'
import { Sidebar } from './Sidebar'

vi.mock('../hooks/useConversations', () => ({
  useConversations: vi.fn(),
}))

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 1, username: 'test-user', created_at: '' },
    isLoading: false,
    login: vi.fn(),
    register: vi.fn(),
    claimLegacyData: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock('../hooks/useBackendHealth', () => ({
  useBackendHealth: () => ({ status: 'online', health: null }),
}))

const refreshConversations = vi.fn()
const renameConversation = vi.fn()
const deleteConversation = vi.fn()

function mockConversations() {
  vi.mocked(useConversations).mockReturnValue({
    conversations: [
      {
        id: 'c1',
        title: 'Old title',
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T10:00:00Z',
        message_count: 2,
      },
      {
        id: 'c2',
        title: 'Empty chat',
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T10:00:00Z',
        message_count: 0,
      },
    ],
    isLoading: false,
    error: null,
    refreshConversations,
    renameConversation,
    deleteConversation,
  })
}

function renderSidebar(isCollapsed = false) {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Sidebar isOpen isCollapsed={isCollapsed} onClose={() => {}} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockConversations()
  renameConversation.mockResolvedValue(undefined)
  deleteConversation.mockResolvedValue(undefined)
})

describe('Sidebar', () => {
  it('renders primary navigation links including dashboard and semantic search', () => {
    renderSidebar()

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/dashboard',
    )
    expect(screen.getByRole('link', { name: 'Chat' })).toHaveAttribute(
      'href',
      '/chat',
    )
    expect(
      screen.getByRole('link', { name: 'Semantic search' }),
    ).toHaveAttribute('href', '/search')
    expect(screen.getByRole('link', { name: 'Documents' })).toHaveAttribute(
      'href',
      '/documents',
    )
    expect(screen.getByRole('link', { name: 'Knowledge graph' })).toHaveAttribute(
      'href',
      '/graph',
    )
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )
  })

  it('keeps every navigation route available in the collapsed state', () => {
    renderSidebar(true)

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/dashboard',
    )
    expect(screen.getByRole('link', { name: 'Chat' })).toHaveAttribute(
      'href',
      '/chat',
    )
    expect(
      screen.getByRole('link', { name: 'Semantic search' }),
    ).toHaveAttribute('href', '/search')
    expect(screen.getByRole('link', { name: 'Documents' })).toHaveAttribute(
      'href',
      '/documents',
    )
    expect(screen.getByRole('link', { name: 'Knowledge graph' })).toHaveAttribute(
      'href',
      '/graph',
    )
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.queryByText('Backend online')).not.toBeInTheDocument()
  })

  it('lists recent conversations with message history only', () => {
    renderSidebar()

    expect(screen.getByRole('link', { name: 'Old title' })).toHaveAttribute(
      'href',
      '/chat/c1',
    )
    expect(screen.queryByText('Empty chat')).not.toBeInTheDocument()
  })

  it('renames a conversation inline', async () => {
    const user = userEvent.setup()
    renderSidebar()

    await user.click(
      screen.getByRole('button', { name: 'Rename conversation: Old title' }),
    )
    const input = screen.getByRole('textbox', { name: 'Rename conversation' })
    expect(input).toHaveValue('Old title')

    await user.clear(input)
    await user.type(input, 'Fresh title')
    await user.click(screen.getByRole('button', { name: 'Save title' }))

    await waitFor(() => {
      expect(renameConversation).toHaveBeenCalledWith('c1', 'Fresh title')
    })
    await waitFor(() => {
      expect(
        screen.queryByRole('textbox', { name: 'Rename conversation' }),
      ).not.toBeInTheDocument()
    })
  })

  it('ignores blank titles and supports cancelling a rename', async () => {
    const user = userEvent.setup()
    renderSidebar()

    await user.click(
      screen.getByRole('button', { name: 'Rename conversation: Old title' }),
    )
    const input = screen.getByRole('textbox', { name: 'Rename conversation' })
    await user.clear(input)
    await user.click(screen.getByRole('button', { name: 'Save title' }))
    expect(renameConversation).not.toHaveBeenCalled()

    await user.click(
      screen.getByRole('button', { name: 'Rename conversation: Old title' }),
    )
    await user.click(screen.getByRole('button', { name: 'Cancel rename' }))
    expect(
      screen.queryByRole('textbox', { name: 'Rename conversation' }),
    ).not.toBeInTheDocument()
  })

  it('deletes a conversation', async () => {
    const user = userEvent.setup()
    renderSidebar()

    await user.click(
      screen.getByRole('button', { name: 'Delete conversation: Old title' }),
    )

    await waitFor(() => {
      expect(deleteConversation).toHaveBeenCalledWith('c1')
    })
  })
})
