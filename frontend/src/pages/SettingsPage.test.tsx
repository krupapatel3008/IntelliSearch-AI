import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import {
  getHealth,
  getOllamaHealth,
  getWebSearchHealth,
} from '../services/api'
import type { OllamaHealthResponse } from '../types/api'
import { SettingsPage } from './SettingsPage'

vi.mock('../services/api', () => ({
  getHealth: vi.fn(),
  getOllamaHealth: vi.fn(),
  getWebSearchHealth: vi.fn(),
}))

const connectedHealth: OllamaHealthResponse = {
  status: 'connected',
  provider: 'ollama',
  model: 'llama3.2',
  reachable: true,
  model_available: true,
  can_generate: true,
  available_models: ['llama3.2:latest'],
  message:
    "Connected to Ollama. Model 'llama3.2' is installed and ready for local answers.",
}

function renderSettingsPage() {
  return render(
    <SettingsProvider>
      <SettingsPage />
    </SettingsProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(getHealth).mockResolvedValue({
    status: 'ok',
    service: 'IntelliSearch AI API',
    version: '0.1.0',
    environment: 'development',
    timestamp: '2026-12-15T10:00:00Z',
  })
  vi.mocked(getOllamaHealth).mockReset()
  vi.mocked(getOllamaHealth).mockResolvedValue(connectedHealth)
  vi.mocked(getWebSearchHealth).mockReset()
  vi.mocked(getWebSearchHealth).mockResolvedValue({
    provider: 'tavily',
    configured: false,
    message:
      'Web search is not configured. Add TAVILY_API_KEY to backend/.env and restart the backend.',
  })
})

describe('SettingsPage Ollama status', () => {
  it('defaults to Ollama (Local AI) with llama3.2 and shows connected status', async () => {
    renderSettingsPage()

    expect(screen.getByLabelText('Provider')).toHaveValue('ollama')
    expect(screen.getByLabelText('Model')).toHaveValue('llama3.2')
    expect(screen.getByLabelText('Provider')).toHaveDisplayValue(
      'Ollama (Local AI)',
    )
    expect(getOllamaHealth).toHaveBeenCalledWith('llama3.2')

    await waitFor(() => {
      expect(screen.getByText('Ollama status: Connected')).toBeInTheDocument()
    })
    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('Installed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeEnabled()
  })

  it('re-runs the check when Test Connection is clicked', async () => {
    const user = userEvent.setup()
    renderSettingsPage()
    await waitFor(() => {
      expect(screen.getByText('Ollama status: Connected')).toBeInTheDocument()
    })
    vi.mocked(getOllamaHealth).mockResolvedValue({
      ...connectedHealth,
      status: 'model_missing',
      model_available: false,
      can_generate: false,
      message:
        "Ollama is running, but the model 'llama3.2' is not installed. Run 'ollama pull llama3.2' in a terminal, then test again.",
    })

    await user.click(screen.getByRole('button', { name: 'Test Connection' }))

    await waitFor(() => {
      expect(
        screen.getByText('Ollama status: Disconnected'),
      ).toBeInTheDocument()
    })
    expect(getOllamaHealth).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Installed')).not.toBeInTheDocument()
    expect(screen.getByText('Not installed')).toBeInTheDocument()
    expect(
      screen.getByText('ollama pull llama3.2', { selector: 'p' }),
    ).toBeInTheDocument()
  })

  it('shows clear instructions when the model is missing', async () => {
    vi.mocked(getOllamaHealth).mockResolvedValue({
      ...connectedHealth,
      status: 'model_missing',
      model_available: false,
      can_generate: false,
      message:
        "Ollama is running, but the model 'llama3.2' is not installed. Run 'ollama pull llama3.2' in a terminal, then test again.",
    })

    renderSettingsPage()

    await waitFor(() => {
      expect(
        screen.getByText('Ollama status: Disconnected'),
      ).toBeInTheDocument()
    })
    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('Not installed')).toBeInTheDocument()
    expect(screen.getByText('Download the model:')).toBeInTheDocument()
    expect(
      screen.getByText('ollama pull llama3.2', { selector: 'p' }),
    ).toBeInTheDocument()
  })

  it('shows clear instructions when the Ollama server is unreachable', async () => {
    vi.mocked(getOllamaHealth).mockResolvedValue({
      ...connectedHealth,
      status: 'server_unreachable',
      reachable: false,
      model_available: false,
      can_generate: false,
      message:
        'Could not reach Ollama at http://localhost:11434. Make sure Ollama is installed (brew install ollama) and running (ollama serve), then try again.',
    })

    renderSettingsPage()

    await waitFor(() => {
      expect(
        screen.getByText('Ollama status: Disconnected'),
      ).toBeInTheDocument()
    })
    expect(screen.getByText('Not reachable')).toBeInTheDocument()
    expect(screen.getByText('Start Ollama on your Mac:')).toBeInTheDocument()
    expect(screen.getByText('brew install ollama')).toBeInTheDocument()
    expect(screen.getByText('ollama serve')).toBeInTheDocument()
  })

  it('shows a friendly error when the backend check fails', async () => {
    vi.mocked(getOllamaHealth).mockRejectedValue(
      new Error('Could not reach the backend. Make sure it is running.'),
    )

    renderSettingsPage()

    await waitFor(() => {
      expect(
        screen.getByText('Ollama status: Disconnected'),
      ).toBeInTheDocument()
    })
    expect(
      screen.getByText('Could not reach the backend. Make sure it is running.'),
    ).toBeInTheDocument()
  })
})

describe('SettingsPage web search status', () => {
  it('shows that web search is not configured', async () => {
    renderSettingsPage()

    expect(
      await screen.findByText('Web search: Not configured'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Web search is not configured. Add TAVILY_API_KEY to backend/.env and restart the backend.',
      ),
    ).toBeInTheDocument()
  })

  it('shows configured status and refreshes on demand', async () => {
    const user = userEvent.setup()
    vi.mocked(getWebSearchHealth)
      .mockResolvedValueOnce({
        provider: 'tavily',
        configured: false,
        message: 'Web search is not configured.',
      })
      .mockResolvedValueOnce({
        provider: 'tavily',
        configured: true,
        message: 'Web search is configured with Tavily and ready for Web mode.',
      })

    renderSettingsPage()
    await screen.findByText('Web search: Not configured')

    await user.click(
      screen.getAllByRole('button', { name: 'Refresh' })[0],
    )

    await waitFor(() => {
      expect(screen.getByText('Web search: Configured')).toBeInTheDocument()
    })
    expect(getWebSearchHealth).toHaveBeenCalledTimes(2)
  })
})
