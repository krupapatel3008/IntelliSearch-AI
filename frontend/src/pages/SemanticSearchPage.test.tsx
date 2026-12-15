import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../services/api'
import { SemanticSearchPage } from './SemanticSearchPage'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    semanticSearch: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

function renderPage() {
  return render(
    <MemoryRouter>
      <SemanticSearchPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SemanticSearchPage', () => {
  it('validates blank queries before calling the API', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: 'Search' }))

    expect(
      screen.getByText('Enter a search query to search your documents.'),
    ).toBeInTheDocument()
    expect(mockedApi.semanticSearch).not.toHaveBeenCalled()
  })

  it('shows ranked results with similarity scores and source links', async () => {
    const user = userEvent.setup()
    mockedApi.semanticSearch.mockResolvedValue({
      query: 'solar energy',
      top_k: 10,
      results: [
        {
          chunk_id: 'd1:0',
          document_id: 'd1',
          filename: 'energy.pdf',
          file_type: 'pdf',
          page: 2,
          chunk_index: 0,
          content: 'Solar panels convert sunlight into electricity.',
          similarity: 0.8421,
        },
        {
          chunk_id: 'd2:1',
          document_id: 'd2',
          filename: 'notes.txt',
          file_type: 'txt',
          page: null,
          chunk_index: 1,
          content: 'Batteries store energy for later use.',
          similarity: 0.413,
        },
      ],
    })
    renderPage()

    await user.type(
      screen.getByLabelText('Search query'),
      '  solar energy  ',
    )
    await user.selectOptions(screen.getByLabelText('Number of results'), '20')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => {
      expect(mockedApi.semanticSearch).toHaveBeenCalledWith({
        query: 'solar energy',
        topK: 20,
      })
    })
    expect(await screen.findByText(/2 results for/)).toBeInTheDocument()
    expect(screen.getByText('Solar panels convert sunlight into electricity.')).toBeInTheDocument()
    expect(screen.getByText('Page 2')).toBeInTheDocument()
    expect(screen.getByText('Chunk 2')).toBeInTheDocument()
    expect(screen.getByText('Similarity 84%')).toBeInTheDocument()
    expect(screen.getByText('Similarity 41%')).toBeInTheDocument()

    const links = screen.getAllByRole('link', { name: 'Open source document' })
    expect(links[0]).toHaveAttribute('href', '/documents/d1?chunk=0')
    expect(links[1]).toHaveAttribute('href', '/documents/d2?chunk=1')
    expect(screen.getByRole('link', { name: 'energy.pdf' })).toHaveAttribute(
      'href',
      '/documents/d1?chunk=0',
    )
  })

  it('shows an empty state when no excerpts match', async () => {
    const user = userEvent.setup()
    mockedApi.semanticSearch.mockResolvedValue({
      query: 'unrelated topic',
      top_k: 10,
      results: [],
    })
    renderPage()

    await user.type(screen.getByLabelText('Search query'), 'unrelated topic')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    expect(await screen.findByText('No matching excerpts')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Manage documents' })).toHaveAttribute(
      'href',
      '/documents',
    )
  })

  it('shows an error with a retry action when the search fails', async () => {
    const user = userEvent.setup()
    mockedApi.semanticSearch
      .mockRejectedValueOnce(new Error('Could not search your documents right now.'))
      .mockResolvedValueOnce({
        query: 'solar',
        top_k: 10,
        results: [],
      })
    renderPage()

    await user.type(screen.getByLabelText('Search query'), 'solar')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    expect(
      await screen.findByText('Could not search your documents right now.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No matching excerpts')).toBeInTheDocument()
    expect(mockedApi.semanticSearch).toHaveBeenCalledTimes(2)
  })

  it('labels slide, OCR image, and saved web source results', async () => {
    const user = userEvent.setup()
    mockedApi.semanticSearch.mockResolvedValue({
      query: 'retrieval',
      top_k: 10,
      results: [
        {
          chunk_id: 'd1:0',
          document_id: 'd1',
          filename: 'AI_Research.pptx',
          file_type: 'pptx',
          page: 5,
          chunk_index: 0,
          content: 'Retrieval-Augmented Generation slide.',
          similarity: 0.9,
        },
        {
          chunk_id: 'd2:0',
          document_id: 'd2',
          filename: 'whiteboard.png',
          file_type: 'png',
          page: null,
          chunk_index: 0,
          content: 'OCR text about embeddings.',
          similarity: 0.7,
        },
        {
          chunk_id: 'd3:1',
          document_id: 'd3',
          filename: 'Retrieval article',
          file_type: 'web',
          page: null,
          chunk_index: 1,
          content: 'Saved web source excerpt.',
          similarity: 0.6,
        },
      ],
    })
    renderPage()

    await user.type(screen.getByLabelText('Search query'), 'retrieval')
    await user.click(screen.getByRole('button', { name: 'Search' }))

    expect(await screen.findByText('Slide 5')).toBeInTheDocument()
    expect(screen.getByText('Image OCR')).toBeInTheDocument()
    expect(screen.getByText('Web source')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open source web page' })).toHaveAttribute(
      'href',
      '/documents/d3?chunk=1',
    )
    expect(screen.getByRole('link', { name: 'AI_Research.pptx' })).toHaveAttribute(
      'href',
      '/documents/d1?chunk=0',
    )
  })
})
