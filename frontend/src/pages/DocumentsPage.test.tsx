import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsProvider } from '../hooks/useSettings'
import * as api from '../services/api'
import type { GraphRebuildJob } from '../types/graph'
import type { DocumentItem } from '../types/document'
import { DocumentsPage } from './DocumentsPage'

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    listDocuments: vi.fn(),
    uploadDocument: vi.fn(),
    deleteDocument: vi.fn(),
    rebuildKnowledgeGraph: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

const completedGraphJob: GraphRebuildJob = {
  job_id: 'job-1',
  status: 'completed',
  total: 1,
  processed: 1,
  succeeded: 1,
  skipped: 0,
  failed: 0,
  current_document: null,
  current_batch: 0,
  total_batches: 0,
  force: true,
  started_at: '2026-12-15T12:00:00Z',
  finished_at: '2026-12-15T12:00:01Z',
  errors: [],
}

const readyDocument: DocumentItem = {
  id: 'd1',
  filename: 'biology.pdf',
  file_type: 'pdf',
  size_bytes: 2048,
  status: 'ready',
  page_count: 2,
  chunk_count: 6,
  error_message: null,
  ocr_used: false,
  ocr_page_count: 0,
  created_at: '2026-12-15T10:00:00Z',
}

const failedDocument: DocumentItem = {
  id: 'd2',
  filename: 'broken.txt',
  file_type: 'txt',
  size_bytes: 12,
  status: 'failed',
  page_count: null,
  chunk_count: 0,
  error_message: 'No readable text could be extracted from this file.',
  ocr_used: false,
  ocr_page_count: 0,
  created_at: '2026-12-15T09:00:00Z',
}

const processingDocument: DocumentItem = {
  id: 'd3',
  filename: 'notes.txt',
  file_type: 'txt',
  size_bytes: 12,
  status: 'processing',
  page_count: null,
  chunk_count: null,
  error_message: null,
  ocr_used: false,
  ocr_page_count: 0,
  created_at: '2026-12-15T11:00:00Z',
}

function renderPage() {
  return render(
    <SettingsProvider>
      <MemoryRouter>
        <DocumentsPage />
      </MemoryRouter>
    </SettingsProvider>,
  )
}

function selectFiles(files: File[]) {
  const input = screen.getByLabelText('Upload documents')
  fireEvent.change(input, { target: { files } })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

describe('DocumentsPage', () => {
  it('loads and renders document metadata and statuses', async () => {
    mockedApi.listDocuments.mockResolvedValue([readyDocument, failedDocument])
    renderPage()

    const filenameLink = await screen.findByRole('link', {
      name: 'biology.pdf',
    })
    expect(filenameLink).toHaveAttribute('href', '/documents/d1')
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByText(/2 pages/)).toBeInTheDocument()
    expect(screen.getByText(/6 chunks/)).toBeInTheDocument()
    expect(screen.getByText('broken.txt')).toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(
      screen.getByText('No readable text could be extracted from this file.'),
    ).toBeInTheDocument()
  })

  it('shows an empty state when there are no documents', async () => {
    mockedApi.listDocuments.mockResolvedValue([])
    renderPage()

    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
  })

  it('uploads valid files with current chunk settings', async () => {
    mockedApi.listDocuments.mockResolvedValue([])
    mockedApi.uploadDocument.mockResolvedValue(processingDocument)
    renderPage()
    await screen.findByText('No documents yet')

    const file = new File(['hello world'], 'notes.txt', { type: 'text/plain' })
    selectFiles([file])

    await waitFor(() => {
      expect(mockedApi.uploadDocument).toHaveBeenCalledWith(file, {
        chunkSize: 800,
        chunkOverlap: 120,
      })
    })
    expect(await screen.findByText('notes.txt')).toBeInTheDocument()
    expect(screen.getByText('Processing')).toBeInTheDocument()
  })

  it('shows an upload and indexing progress state while the upload request is pending', async () => {
    mockedApi.listDocuments.mockResolvedValue([])
    let resolveUpload: (value: DocumentItem) => void = () => {}
    mockedApi.uploadDocument.mockReturnValue(
      new Promise<DocumentItem>((resolve) => {
        resolveUpload = resolve
      }),
    )
    renderPage()
    await screen.findByText('No documents yet')

    selectFiles([new File(['hello world'], 'pending.txt', { type: 'text/plain' })])

    expect(await screen.findByText('Uploading & indexing')).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: 'Uploading pending.txt' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Uploading, extracting text, and generating embeddings…'),
    ).toBeInTheDocument()

    resolveUpload(processingDocument)
    await waitFor(() => {
      expect(screen.queryByText('Uploading & indexing')).not.toBeInTheDocument()
    })
  })

  it('rejects unsupported files locally and shows upload errors', async () => {
    mockedApi.listDocuments.mockResolvedValue([])
    mockedApi.uploadDocument.mockRejectedValue(
      new api.ApiError('"notes.txt" has already been uploaded.', 409),
    )
    renderPage()
    await screen.findByText('No documents yet')

    selectFiles([new File(['MZ'], 'virus.exe')])
    expect(
      await screen.findByText(/"virus\.exe" is not supported/),
    ).toBeInTheDocument()
    expect(mockedApi.uploadDocument).not.toHaveBeenCalled()

    selectFiles([new File(['hello'], 'notes.txt', { type: 'text/plain' })])
    expect(
      await screen.findByText('"notes.txt" has already been uploaded.'),
    ).toBeInTheDocument()
  })

  it('deletes a document and removes it from the list', async () => {
    mockedApi.listDocuments.mockResolvedValue([readyDocument])
    mockedApi.deleteDocument.mockResolvedValue(undefined)
    renderPage()

    await screen.findByText('biology.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Delete biology.pdf' }))

    await waitFor(() => {
      expect(mockedApi.deleteDocument).toHaveBeenCalledWith('d1')
    })
    await waitFor(() => {
      expect(screen.queryByText('biology.pdf')).not.toBeInTheDocument()
    })
    expect(screen.getByText('No documents yet')).toBeInTheDocument()
  })

  it('shows OCR badges for OCR-processed documents and surfaces OCR errors', async () => {
    mockedApi.listDocuments.mockResolvedValue([
      {
        ...readyDocument,
        id: 'd4',
        filename: 'scan.pdf',
        ocr_used: true,
        ocr_page_count: 2,
      },
      {
        ...failedDocument,
        id: 'd5',
        filename: 'blurry.png',
        file_type: 'png',
        error_message:
          'OCR ran on this image but no readable text could be recognized.',
        ocr_used: false,
        ocr_page_count: 0,
      },
    ])
    renderPage()

    expect(await screen.findByText('scan.pdf')).toBeInTheDocument()
    expect(screen.getByText('OCR · 2 pages')).toBeInTheDocument()
    expect(
      screen.getByText(
        'OCR ran on this image but no readable text could be recognized.',
      ),
    ).toBeInTheDocument()
  })

  it('polls while a document is processing until it is ready', async () => {
    vi.useFakeTimers()
    try {
      mockedApi.listDocuments
        .mockResolvedValueOnce([processingDocument])
        .mockResolvedValueOnce([
          {
            ...processingDocument,
            status: 'ready',
            chunk_count: 3,
          },
        ])
      renderPage()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText('Processing')).toBeInTheDocument()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500)
      })
      expect(mockedApi.listDocuments).toHaveBeenCalledTimes(2)
      expect(screen.getByText('Ready')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows slide counts, web source links, and OCR confidence metadata', async () => {
    mockedApi.listDocuments.mockResolvedValue([
      {
        ...readyDocument,
        id: 'd6',
        filename: 'deck.pptx',
        file_type: 'pptx',
        source_type: 'ppt',
        page_count: 12,
        slide_count: 12,
        graph_status: 'completed',
      },
      {
        ...readyDocument,
        id: 'd7',
        filename: 'Research article',
        file_type: 'web',
        source_type: 'web',
        source_url: 'https://example.com/article',
        published_date: '2026-01-02',
        graph_status: 'completed',
      },
      {
        ...readyDocument,
        id: 'd8',
        filename: 'scan.png',
        file_type: 'png',
        source_type: 'image',
        page_count: 1,
        ocr_used: true,
        ocr_page_count: 1,
        ocr_confidence: 87.4,
        graph_status: 'completed',
      },
    ])
    renderPage()

    expect(await screen.findByText(/12 slides/)).toBeInTheDocument()
    const sourceLink = screen.getByRole('link', {
      name: 'https://example.com/article',
    })
    expect(sourceLink).toHaveAttribute('href', 'https://example.com/article')
    expect(sourceLink).toHaveAttribute('target', '_blank')
    expect(screen.getByText(/Web source/)).toBeInTheDocument()
    expect(screen.getByText('87% OCR confidence')).toBeInTheDocument()
    expect(screen.getAllByText('Graph: ready')).toHaveLength(3)
  })

  it('shows graph processing status and retries a failed graph', async () => {
    const user = userEvent.setup()
    const failedGraphDocument: DocumentItem = {
      ...readyDocument,
      graph_status: 'failed',
      graph_error:
        'Graph processing failed for this document. Try rebuilding the graph.',
    }
    mockedApi.listDocuments
      .mockResolvedValueOnce([failedGraphDocument])
      .mockResolvedValueOnce([
        { ...failedGraphDocument, graph_status: 'completed', graph_error: null },
      ])
    mockedApi.rebuildKnowledgeGraph.mockResolvedValue(completedGraphJob)
    renderPage()

    expect(await screen.findByText('Graph: failed')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Graph processing failed for this document. Try rebuilding the graph.',
      ),
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Retry graph for biology.pdf' }),
    )

    await waitFor(() => {
      expect(mockedApi.rebuildKnowledgeGraph).toHaveBeenCalledWith({
        documentId: 'd1',
        force: true,
      })
    })
    await waitFor(() => {
      expect(screen.getByText('Graph: ready')).toBeInTheDocument()
    })
    expect(mockedApi.listDocuments).toHaveBeenCalledTimes(2)
  })
})
