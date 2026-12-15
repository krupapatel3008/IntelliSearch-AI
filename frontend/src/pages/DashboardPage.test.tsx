import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import * as api from '../services/api'
import { DashboardPage } from './DashboardPage'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    getHealth: vi.fn(),
    getOllamaHealth: vi.fn(),
    getWebSearchHealth: vi.fn(),
    listConversations: vi.fn(),
    listDocuments: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

function renderPage() {
  return render(
    <SettingsProvider>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </SettingsProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mockedApi.getHealth.mockResolvedValue({
    status: 'ok',
    service: 'IntelliSearch AI API',
    version: '0.1.0',
    environment: 'development',
    timestamp: '2026-12-15T10:00:00Z',
  })
  mockedApi.getOllamaHealth.mockResolvedValue({
    status: 'connected',
    provider: 'ollama',
    model: 'llama3.2',
    reachable: true,
    model_available: true,
    can_generate: true,
    available_models: ['llama3.2:latest'],
    message: 'Connected to Ollama. Model is ready.',
  })
  mockedApi.getWebSearchHealth.mockResolvedValue({
    provider: 'tavily',
    configured: false,
    message: 'Web search is not configured. Add TAVILY_API_KEY.',
  })
  mockedApi.listConversations.mockResolvedValue([
    {
      id: 'c1',
      title: 'RAG interview prep',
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
  ])
  mockedApi.listDocuments.mockResolvedValue([
    {
      id: 'd1',
      filename: 'energy.pdf',
      file_type: 'pdf',
      size_bytes: 2048,
      status: 'ready',
      page_count: 2,
      chunk_count: 4,
      error_message: null,
      ocr_used: false,
      ocr_page_count: 0,
      created_at: '2026-12-15T10:00:00Z',
    },
    {
      id: 'd2',
      filename: 'broken.txt',
      file_type: 'txt',
      size_bytes: 10,
      status: 'failed',
      page_count: null,
      chunk_count: 0,
      error_message: 'No readable text.',
      ocr_used: false,
      ocr_page_count: 0,
      created_at: '2026-12-15T09:00:00Z',
    },
  ])
})

describe('DashboardPage', () => {
  it('shows workspace stats, model status, and recent activity', async () => {
    renderPage()

    expect(
      screen.getByRole('heading', { name: 'Dashboard' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('4 indexed chunks · 1 failed')).toBeInTheDocument()
    expect(screen.getByText('2 saved messages in SQLite')).toBeInTheDocument()
    expect(screen.getByText('Ollama is connected and the model is ready.')).toBeInTheDocument()
    expect(screen.getByText('Not configured')).toBeInTheDocument()
    expect(screen.getByText('RAG interview prep')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /RAG interview prep/ })).toHaveAttribute(
      'href',
      '/chat/c1',
    )
    expect(screen.queryByText('Empty chat')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /energy\.pdf/ })).toHaveAttribute(
      'href',
      '/documents/d1',
    )
    expect(screen.getByRole('link', { name: /Semantic search/ })).toHaveAttribute(
      'href',
      '/search',
    )
  })

  it('shows an error when the backend cannot be reached', async () => {
    mockedApi.listDocuments.mockRejectedValue(new Error('offline'))
    mockedApi.listConversations.mockRejectedValue(new Error('offline'))
    renderPage()

    expect(
      await screen.findByText('Could not reach the backend. Make sure it is running.'),
    ).toBeInTheDocument()
  })

  it('shows empty hints for a fresh workspace', async () => {
    mockedApi.listDocuments.mockResolvedValue([])
    mockedApi.listConversations.mockResolvedValue([])
    renderPage()

    expect(
      await screen.findByRole('link', { name: 'Upload your first document' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Start a new chat' }),
    ).toBeInTheDocument()
  })
})
