import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../services/api'
import type { DocumentDetail } from '../types/document'
import { DocumentDetailPage } from './DocumentDetailPage'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    getDocumentDetail: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

const readyDetail: DocumentDetail = {
  document: {
    id: 'd1',
    filename: 'energy.pdf',
    file_type: 'pdf',
    size_bytes: 2048,
    status: 'ready',
    page_count: 2,
    chunk_count: 2,
    error_message: null,
    ocr_used: false,
    ocr_page_count: 0,
    created_at: '2026-12-15T10:00:00Z',
  },
  chunks: [
    {
      chunk_index: 0,
      page: 1,
      content: 'Solar panels convert sunlight into electricity.',
    },
    {
      chunk_index: 1,
      page: 2,
      content: 'Wind turbines generate power from moving air.',
    },
  ],
  total_chunks: 2,
}

function renderPage(entry = '/documents/d1') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/documents/:documentId" element={<DocumentDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DocumentDetailPage', () => {
  it('renders document metadata, indexed chunks, and highlights the cited chunk', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue(readyDetail)
    renderPage('/documents/d1?chunk=1')

    expect(
      await screen.findByRole('heading', { name: 'energy.pdf' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByText(/2 pages/)).toBeInTheDocument()
    expect(screen.getByText('Indexed chunks (2)')).toBeInTheDocument()
    expect(
      screen.getByText('Solar panels convert sunlight into electricity.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Wind turbines generate power from moving air.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Page 1')).toBeInTheDocument()
    expect(screen.getByText('Page 2')).toBeInTheDocument()
    expect(screen.getByText('Cited excerpt')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to documents' })).toHaveAttribute(
      'href',
      '/documents',
    )
    expect(mockedApi.getDocumentDetail).toHaveBeenCalledWith('d1')
  })

  it('shows OCR metadata and a knowledge graph link', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue({
      ...readyDetail,
      document: {
        ...readyDetail.document,
        ocr_used: true,
        ocr_page_count: 1,
      },
    })
    renderPage()

    expect(await screen.findByText('OCR · 1 page')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'View in knowledge graph' }),
    ).toHaveAttribute('href', '/graph?document=d1')
  })

  it('shows a friendly not-found state for missing documents', async () => {
    mockedApi.getDocumentDetail.mockRejectedValue(
      new api.ApiError('Document not found', 404),
    )
    renderPage('/documents/missing')

    expect(await screen.findByText('Document not found')).toBeInTheDocument()
  })

  it('shows failure details and an empty state for failed documents', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue({
      document: {
        ...readyDetail.document,
        status: 'failed',
        page_count: null,
        chunk_count: 0,
        error_message: 'No readable text could be extracted from this file.',
      },
      chunks: [],
      total_chunks: 0,
    })
    renderPage()

    expect(await screen.findByText('Failed')).toBeInTheDocument()
    expect(
      screen.getByText('No readable text could be extracted from this file.'),
    ).toBeInTheDocument()
    expect(screen.getByText('No indexed chunks')).toBeInTheDocument()
  })

  it('shows an error with retry when loading fails', async () => {
    const user = userEvent.setup()
    mockedApi.getDocumentDetail
      .mockRejectedValueOnce(new Error('Backend unavailable'))
      .mockResolvedValueOnce(readyDetail)
    renderPage()

    expect(await screen.findByText('Backend unavailable')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'energy.pdf' }),
      ).toBeInTheDocument()
    })
    expect(mockedApi.getDocumentDetail).toHaveBeenCalledTimes(2)
  })

  it('shows an image preview, original link, and OCR confidence for images', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue({
      document: {
        ...readyDetail.document,
        id: 'img1',
        filename: 'whiteboard.png',
        file_type: 'png',
        source_type: 'image',
        page_count: 1,
        ocr_used: true,
        ocr_page_count: 1,
        ocr_status: 'completed',
        ocr_confidence: 91.6,
        extraction_method: 'image_ocr',
        has_original: true,
        graph_status: 'completed',
      },
      chunks: [
        {
          chunk_index: 0,
          page: 1,
          content: 'Q3 revenue grew 18 percent.',
        },
      ],
      total_chunks: 1,
    })
    renderPage('/documents/img1')

    const preview = await screen.findByRole('img', {
      name: 'Original image whiteboard.png',
    })
    expect(preview).toHaveAttribute('src', '/api/documents/img1/file')
    expect(screen.getByText('OCR confidence 92%')).toBeInTheDocument()
    expect(screen.getByText('Image OCR')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Open original image' }),
    ).toHaveAttribute('href', '/api/documents/img1/file')
    expect(screen.getByText('Graph: completed')).toBeInTheDocument()
  })

  it('labels PowerPoint chunks as slides with slide counts', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue({
      document: {
        ...readyDetail.document,
        id: 'p1',
        filename: 'AI_Research.pptx',
        file_type: 'pptx',
        source_type: 'ppt',
        page_count: 2,
        slide_count: 2,
        extraction_method: 'pptx',
        has_original: true,
        graph_status: 'completed',
      },
      chunks: [
        {
          chunk_index: 0,
          page: 1,
          content: 'Introduction to retrieval augmented generation.',
        },
        {
          chunk_index: 1,
          page: 2,
          content: 'Evaluation results on open datasets.',
        },
      ],
      total_chunks: 2,
    })
    renderPage('/documents/p1')

    expect(await screen.findByText(/2 slides/)).toBeInTheDocument()
    expect(screen.getByText('Slide 1')).toBeInTheDocument()
    expect(screen.getByText('Slide 2')).toBeInTheDocument()
    expect(screen.queryByText('Page 1')).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Open original file' }),
    ).toHaveAttribute('href', '/api/documents/p1/file')
  })

  it('shows the original URL and dates for saved web sources', async () => {
    mockedApi.getDocumentDetail.mockResolvedValue({
      document: {
        ...readyDetail.document,
        id: 'w1',
        filename: 'Example Research Article',
        file_type: 'web',
        source_type: 'web',
        page_count: null,
        source_url: 'https://example.com/research',
        published_date: '2026-01-02',
        retrieved_at: '2026-12-15T10:00:00Z',
        extraction_method: 'web_page',
        graph_status: 'completed',
      },
      chunks: [
        {
          chunk_index: 0,
          page: null,
          content: 'Readable page content extracted from the web source.',
        },
      ],
      total_chunks: 1,
    })
    renderPage('/documents/w1')

    const urlLink = await screen.findByRole('link', {
      name: 'https://example.com/research',
    })
    expect(urlLink).toHaveAttribute('href', 'https://example.com/research')
    expect(urlLink).toHaveAttribute('target', '_blank')
    expect(screen.getByText(/Web source · 1 chunk/)).toBeInTheDocument()
    expect(screen.getByText(/Published 2026-01-02/)).toBeInTheDocument()
    expect(screen.getByText(/Retrieved/)).toBeInTheDocument()
    expect(screen.getByText('Web source text')).toBeInTheDocument()
  })
})
