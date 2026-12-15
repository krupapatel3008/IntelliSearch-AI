import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import * as api from '../services/api'
import { ChatPage } from './ChatPage'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    getWebSearchHealth: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

vi.mock('../hooks/useConversations', () => ({
  useConversations: () => ({
    refreshConversations: vi.fn(),
    deleteConversation: vi.fn(),
  }),
}))

vi.mock('../hooks/useConversation', () => ({
  useConversation: () => ({
    conversation: null,
    isLoading: false,
    error: null,
    notFound: false,
    reload: vi.fn(),
  }),
}))

function renderChatPage() {
  return render(
    <SettingsProvider>
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat/:conversationId?" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>
    </SettingsProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mockedApi.getWebSearchHealth.mockResolvedValue({
    provider: 'tavily',
    configured: true,
    message: 'Web search is configured.',
  })
})

describe('ChatPage answer mode', () => {
  it('defaults to chat mode and switches to documents mode', async () => {
    const user = userEvent.setup()
    renderChatPage()

    const chatButton = screen.getByRole('button', { name: 'Chat' })
    const documentsButton = screen.getByRole('button', { name: 'Documents' })
    expect(chatButton).toHaveAttribute('aria-pressed', 'true')
    expect(documentsButton).toHaveAttribute('aria-pressed', 'false')

    await user.click(documentsButton)

    expect(documentsButton).toHaveAttribute('aria-pressed', 'true')
    expect(chatButton).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.getByText(/Answers use your uploaded documents \(top 5\)/),
    ).toBeInTheDocument()

    const stored = JSON.parse(
      localStorage.getItem('intellisearch-settings-v1') ?? '{}',
    ) as { chatMode?: string }
    expect(stored.chatMode).toBe('documents')
  })

  it('switches to web mode and persists the preference', async () => {
    const user = userEvent.setup()
    renderChatPage()

    await user.click(screen.getByRole('button', { name: 'Web' }))

    expect(screen.getByRole('button', { name: 'Web' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      screen.getByText('Searches the web and answers with cited sources.'),
    ).toBeInTheDocument()
    const stored = JSON.parse(
      localStorage.getItem('intellisearch-settings-v1') ?? '{}',
    ) as { chatMode?: string }
    expect(stored.chatMode).toBe('web')
  })

  it('selects a matching mode from empty-state suggestions', async () => {
    const user = userEvent.setup()
    renderChatPage()

    await user.click(
      screen.getByRole('button', {
        name: /^Search the web/,
      }),
    )

    expect(screen.getByRole('button', { name: 'Web' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
      'What are the latest developments in open-source LLMs?',
    )
  })

  it('shows a clear warning when web search is not configured', async () => {
    const user = userEvent.setup()
    mockedApi.getWebSearchHealth.mockResolvedValue({
      provider: 'tavily',
      configured: false,
      message: 'TAVILY_API_KEY is not set on the backend.',
    })
    renderChatPage()

    await user.click(screen.getByRole('button', { name: 'Web' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Web search is unavailable: TAVILY_API_KEY is not set on the backend.',
    )
    expect(mockedApi.getWebSearchHealth).toHaveBeenCalled()
  })
})
