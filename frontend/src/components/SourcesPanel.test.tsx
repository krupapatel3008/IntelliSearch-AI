import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../services/api'
import type { ChatMessage } from '../types/chat'
import { SourcesPanel } from './SourcesPanel'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    saveWebSources: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

function makeMessage(): ChatMessage {
  return {
    id: 'm1',
    conversation_id: 'c1',
    role: 'assistant',
    content: 'Answer [1][2].',
    created_at: '2026-12-15T10:00:00Z',
    citations: [
      {
        id: 1,
        title: 'energy.pdf',
        source_type: 'document',
        url: null,
        page: 2,
        snippet: 'Solar panels convert sunlight into electricity.',
        document_id: 'd1',
        chunk_index: 1,
      },
      {
        id: 2,
        title: 'Example Web Source',
        source_type: 'web',
        url: 'https://example.com/article',
        page: null,
        snippet: 'Web snippet.',
      },
    ],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SourcesPanel', () => {
  it('links document citations to the indexed source chunk and web citations externally', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <SourcesPanel message={makeMessage()} onClose={onClose} />
      </MemoryRouter>,
    )

    expect(screen.getByText('energy.pdf')).toBeInTheDocument()
    expect(screen.getByText('· Page 2')).toBeInTheDocument()
    const openSource = screen.getByRole('link', { name: 'Open source' })
    expect(openSource).toHaveAttribute('href', '/documents/d1?chunk=1')

    await user.click(openSource)
    expect(onClose).toHaveBeenCalled()

    const external = screen.getByRole('link', { name: 'Example Web Source' })
    expect(external).toHaveAttribute('href', 'https://example.com/article')
    expect(external).toHaveAttribute('target', '_blank')
  })

  it('shows slide and OCR metadata for non-PDF document citations', () => {
    render(
      <MemoryRouter>
        <SourcesPanel
          message={{
            ...makeMessage(),
            citations: [
              {
                id: 1,
                title: 'AI_Research.pptx',
                source_type: 'document',
                url: null,
                page: 4,
                slide: 4,
                file_type: 'pptx',
                snippet: 'Slide text.',
                document_id: 'd2',
                chunk_index: 3,
              },
              {
                id: 2,
                title: 'whiteboard.png',
                source_type: 'document',
                url: null,
                page: 1,
                file_type: 'png',
                snippet: 'OCR text.',
                document_id: 'd3',
                chunk_index: 0,
              },
            ],
          }}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('PPT / PPTX')).toBeInTheDocument()
    expect(screen.getByText('· Slide 4')).toBeInTheDocument()
    expect(screen.getByText('Image OCR')).toBeInTheDocument()
    expect(screen.getByText('· Page 1')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'Open source' })
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/documents/d2?chunk=3',
      '/documents/d3?chunk=0',
    ])
  })

  it('saves selected web results to the knowledge base only after explicit selection', async () => {
    const user = userEvent.setup()
    mockedApi.saveWebSources.mockResolvedValue({
      saved_count: 1,
      results: [
        {
          url: 'https://example.com/article',
          status: 'saved',
          document: {
            id: 'd9',
            filename: 'Example Web Source',
            file_type: 'web',
            status: 'processing',
          },
          message: 'Saved to your knowledge base and queued for indexing.',
        },
      ],
    })
    render(
      <MemoryRouter>
        <SourcesPanel message={makeMessage()} onClose={vi.fn()} />
      </MemoryRouter>,
    )

    const saveButton = screen.getByRole('button', {
      name: /Add Web Results to Knowledge Base/,
    })
    expect(saveButton).toBeDisabled()
    expect(mockedApi.saveWebSources).not.toHaveBeenCalled()

    const checkbox = screen.getByRole('checkbox', {
      name: 'Select web source 2: Example Web Source',
    })
    expect(checkbox).toHaveAttribute('aria-checked', 'false')
    await user.click(checkbox)
    expect(checkbox).toHaveAttribute('aria-checked', 'true')
    expect(saveButton).toBeEnabled()

    await user.click(saveButton)

    await waitFor(() => {
      expect(mockedApi.saveWebSources).toHaveBeenCalledWith([
        {
          title: 'Example Web Source',
          url: 'https://example.com/article',
          content: 'Web snippet.',
          published_date: null,
        },
      ])
    })
    expect(
      await screen.findByText(/Saved 1 of 1 selected web result/),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open document' })).toHaveAttribute(
      'href',
      '/documents/d9',
    )
  })

  it('shows an error when saving web results fails', async () => {
    const user = userEvent.setup()
    mockedApi.saveWebSources.mockRejectedValue(
      new Error('Could not save the selected web results.'),
    )
    render(
      <MemoryRouter>
        <SourcesPanel message={makeMessage()} onClose={vi.fn()} />
      </MemoryRouter>,
    )

    await user.click(
      screen.getByRole('checkbox', {
        name: 'Select web source 2: Example Web Source',
      }),
    )
    await user.click(
      screen.getByRole('button', { name: /Add Web Results to Knowledge Base/ }),
    )

    expect(
      await screen.findByText('Could not save the selected web results.'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('checkbox', {
        name: 'Select web source 2: Example Web Source',
      }),
    ).toHaveAttribute('aria-checked', 'true')
  })
})
