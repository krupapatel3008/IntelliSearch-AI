import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../services/api'
import type {
  GraphDocumentStatus,
  GraphRebuildJob,
  KnowledgeGraph,
} from '../types/graph'
import { applyDraggedPosition, layoutKnowledgeGraph } from '../utils/knowledgeGraphLayout'
import {
  applyGraphVisibility,
  buildKnowledgeGraphView,
  DEFAULT_GRAPH_VISIBILITY,
} from '../utils/knowledgeGraphView'
import { KnowledgeGraphPage } from './KnowledgeGraphPage'

const flowMocks = vi.hoisted(() => ({
  zoomTo: vi.fn(),
  fitView: vi.fn(),
}))

interface MockFlowNode {
  id: string
  width?: number
  position?: { x: number; y: number }
  data: {
    label: string
    kind?: string
    entityType?: string
    highlighted?: boolean
    dimmed?: boolean
  }
}

interface MockFlowEdge {
  id: string
  label?: string
  style?: {
    stroke?: string
    strokeWidth?: number
  }
}

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    nodes,
    edges,
    children,
    onlyRenderVisibleElements,
    onNodeClick,
    onPaneClick,
    onNodesChange,
  }: {
    nodes: MockFlowNode[]
    edges: MockFlowEdge[]
    children?: React.ReactNode
    onlyRenderVisibleElements?: boolean
    onNodeClick?: (event: unknown, node: MockFlowNode) => void
    onPaneClick?: () => void
    onNodesChange?: (changes: unknown[]) => void
  }) => (
    <div
      data-testid="react-flow"
      data-virtualized={onlyRenderVisibleElements ? 'true' : 'false'}
    >
      <span data-testid="node-count">{nodes.length}</span>
      <span data-testid="edge-count">{edges.length}</span>
      {edges.map((edge) => (
        <span
          key={edge.id}
          data-testid="graph-edge"
          data-stroke={edge.style?.stroke}
          data-stroke-width={edge.style?.strokeWidth}
        />
      ))}
      {nodes.map((node) => (
        <button
          key={node.id}
          type="button"
          data-kind={node.data.kind}
          data-highlighted={node.data.highlighted ? 'true' : 'false'}
          data-dimmed={node.data.dimmed ? 'true' : 'false'}
          data-width={node.width}
          data-x={node.position?.x}
          onClick={(event) => onNodeClick?.(event, node)}
        >
          {node.data.label}
        </button>
      ))}
      <button type="button" onClick={() => onPaneClick?.()}>
        Graph pane
      </button>
      <button
        type="button"
        onClick={() =>
          onNodesChange?.([
            {
              id: nodes[0]?.id,
              type: 'position',
              position: { x: 40, y: 50 },
              dragging: false,
            },
          ])
        }
      >
        Drag first node
      </button>
      {children}
    </div>
  ),
  ReactFlowProvider: ({ children }: { children: React.ReactNode }) => children,
  useReactFlow: () => flowMocks,
  BackgroundVariant: {
    Dots: 'dots',
  },
  Background: () => null,
  Controls: () => null,
  MiniMap: () => <div data-testid="minimap" />,
  Handle: () => null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
}))

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    getKnowledgeGraph: vi.fn(),
    getGraphStatus: vi.fn(),
    rebuildKnowledgeGraph: vi.fn(),
  }
})

const mockedApi = vi.mocked(api)

const graphFixture: KnowledgeGraph = {
  nodes: [
    {
      id: 'e1',
      name: 'IntelliSearch AI',
      entity_type: 'technology',
      mention_count: 2,
      document_count: 1,
      document_ids: ['d1'],
    },
    {
      id: 'e2',
      name: 'FastAPI',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['d1'],
    },
    {
      id: 'e3',
      name: 'ChromaDB',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['d1'],
    },
  ],
  edges: [
    {
      id: 'r1',
      source: 'e1',
      target: 'e2',
      relation: 'uses',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'd1',
          document_name: 'notes.pdf',
          chunk_index: 2,
          page: 1,
          sentence: 'IntelliSearch AI uses FastAPI and ChromaDB.',
        },
      ],
    },
  ],
  documents: [{ id: 'd1', filename: 'notes.pdf' }],
  stats: { entity_count: 3, relationship_count: 1, document_count: 1 },
}

const emptyGraph: KnowledgeGraph = {
  nodes: [],
  edges: [],
  documents: [],
  stats: { entity_count: 0, relationship_count: 0, document_count: 0 },
}

const ragGraph: KnowledgeGraph = {
  nodes: [
    {
      id: 'rag',
      name: 'RAG',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['rag-doc'],
    },
    {
      id: 'embeddings',
      name: 'Embeddings',
      entity_type: 'concept',
      mention_count: 1,
      document_count: 1,
      document_ids: ['rag-doc'],
    },
    {
      id: 'vector-db',
      name: 'Vector database',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['rag-doc'],
    },
  ],
  edges: [
    {
      id: 'rag-uses-embeddings',
      source: 'rag',
      target: 'embeddings',
      relation: 'uses',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'rag-doc',
          document_name: 'rag-notes.txt',
          chunk_index: 0,
          page: null,
          sentence: 'RAG uses embeddings.',
        },
      ],
    },
    {
      id: 'vector-db-stores-embeddings',
      source: 'vector-db',
      target: 'embeddings',
      relation: 'stores',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'rag-doc',
          document_name: 'rag-notes.txt',
          chunk_index: 1,
          page: null,
          sentence: 'Vector databases store embeddings.',
        },
      ],
    },
  ],
  documents: [{ id: 'rag-doc', filename: 'rag-notes.txt' }],
  stats: { entity_count: 3, relationship_count: 2, document_count: 1 },
}

const runningJob: GraphRebuildJob = {
  job_id: 'job-1',
  status: 'running',
  total: 2,
  processed: 0,
  succeeded: 0,
  skipped: 0,
  failed: 0,
  current_document: null,
  force: false,
  started_at: '2026-12-15T10:00:00Z',
  finished_at: null,
  errors: [],
}

const completedJob: GraphRebuildJob = {
  ...runningJob,
  status: 'completed',
  processed: 2,
  succeeded: 1,
  skipped: 1,
  finished_at: '2026-12-15T10:00:02Z',
}

const pendingDoc: GraphDocumentStatus = {
  id: 'd1',
  filename: 'notes.pdf',
  file_type: 'pdf',
  source_type: 'pdf',
  status: 'ready',
  chunk_count: 5,
  graph_status: 'pending',
  graph_error: null,
  graph_processed_at: null,
}

const completedDoc: GraphDocumentStatus = {
  ...pendingDoc,
  graph_status: 'completed',
  graph_processed_at: '2026-12-15T10:00:02Z',
}

const multiSourceGraph: KnowledgeGraph = {
  nodes: [
    {
      id: 'e1',
      name: 'IntelliSearch AI',
      entity_type: 'technology',
      mention_count: 2,
      document_count: 1,
      document_ids: ['d2'],
    },
    {
      id: 'e2',
      name: 'FastAPI',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['d2'],
    },
    {
      id: 'e3',
      name: 'ChromaDB',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 2,
      document_ids: ['d3', 'd4'],
    },
    {
      id: 'e4',
      name: 'Tavily',
      entity_type: 'technology',
      mention_count: 1,
      document_count: 1,
      document_ids: ['d4'],
    },
  ],
  edges: [
    {
      id: 'r1',
      source: 'e1',
      target: 'e2',
      relation: 'uses',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'd2',
          document_name: 'AI_Research.pptx',
          file_type: 'pptx',
          source_type: 'ppt',
          chunk_index: 0,
          page: 3,
          slide: 3,
          sentence: 'IntelliSearch AI uses FastAPI for the backend.',
        },
      ],
    },
    {
      id: 'r2',
      source: 'e1',
      target: 'e3',
      relation: 'stores in',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'd3',
          document_name: 'whiteboard.png',
          file_type: 'png',
          source_type: 'image',
          chunk_index: 0,
          page: null,
          sentence: 'The whiteboard mentions ChromaDB for retrieval.',
        },
      ],
    },
    {
      id: 'r3',
      source: 'e3',
      target: 'e4',
      relation: 'indexes',
      evidence_count: 1,
      evidence: [
        {
          document_id: 'd4',
          document_name: 'saved-web-source',
          file_type: 'web',
          source_type: 'web',
          chunk_index: 2,
          page: null,
          source_url: 'https://example.com/page',
          sentence: 'ChromaDB indexes saved web sources.',
        },
      ],
    },
  ],
  documents: [
    { id: 'd2', filename: 'AI_Research.pptx' },
    { id: 'd3', filename: 'whiteboard.png' },
    { id: 'd4', filename: 'saved-web-source' },
  ],
  stats: { entity_count: 4, relationship_count: 3, document_count: 3 },
}

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderPage(entry = '/graph') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/graph"
          element={
            <>
              <KnowledgeGraphPage />
              <LocationDisplay />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  mockedApi.getGraphStatus
    .mockReset()
    .mockResolvedValue({ job: null, documents: [] })

  mockedApi.getKnowledgeGraph
    .mockReset()
    .mockResolvedValue(emptyGraph)

  mockedApi.rebuildKnowledgeGraph.mockReset()
  flowMocks.zoomTo.mockReset()
  flowMocks.fitView.mockReset()
})

function flow() {
  return screen.getByTestId('react-flow')
}

describe('KnowledgeGraphPage', () => {
  it('keeps large graphs complete while virtualizing visible nodes and edges', async () => {
    const documentIds = Array.from({ length: 30 }, (_, index) => `d${index}`)
    const largeGraph: KnowledgeGraph = {
      nodes: Array.from({ length: 180 }, (_, index) => ({
        id: `e${index}`,
        name: `Concept ${index}`,
        entity_type: 'concept',
        mention_count: 1,
        document_count: 1,
        document_ids: [documentIds[index % documentIds.length]],
      })),
      edges: Array.from({ length: 110 }, (_, index) => ({
        id: `r${index}`,
        source: `e${index % 180}`,
        target: `e${(index + 1) % 180}`,
        relation: 'uses',
        evidence_count: 2,
        evidence: [0, 1].map((evidenceIndex) => ({
          document_id: documentIds[index % documentIds.length],
          document_name: `Document ${index % documentIds.length}`,
          chunk_index: evidenceIndex,
          page: null,
          sentence: `Synthetic source evidence ${index}-${evidenceIndex}.`,
        })),
      })),
      documents: documentIds.map((id, index) => ({
        id,
        filename: `Document ${index}`,
      })),
      stats: {
        entity_count: 180,
        relationship_count: 110,
        document_count: documentIds.length,
      },
    }
    mockedApi.getKnowledgeGraph.mockResolvedValue(largeGraph)
    renderPage()

    expect(await screen.findByRole('button', { name: 'Concept 0' })).toBeInTheDocument()
    expect(screen.getByTestId('node-count')).toHaveTextContent('540')
    expect(screen.getByTestId('edge-count')).toHaveTextContent('840')
    expect(flow()).toHaveAttribute('data-virtualized', 'true')
    expect(screen.queryByTestId('minimap')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Minimap hidden for large graph',
    )
  })

  it('renders connected RAG concepts with relationship and evidence nodes', async () => {
    mockedApi.getKnowledgeGraph.mockResolvedValue(ragGraph)
    renderPage()

    expect(await screen.findByRole('button', { name: 'RAG' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Embeddings' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Vector database' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'uses' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'stores' })).toHaveLength(1)
    expect(
      screen.getByRole('button', { name: 'Excerpt · Chunk 1' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('node-count')).toHaveTextContent('8')
    expect(screen.getByTestId('edge-count')).toHaveTextContent('11')
    const edgeColors = screen
      .getAllByTestId('graph-edge')
      .map((edge) => edge.getAttribute('data-stroke'))
    expect(edgeColors).toContain('#10b981')
    expect(edgeColors).toContain('#8b5cf6')
    expect(edgeColors).toContain('#f59e0b')
  })
  it('renders the graph and shows relationships, evidence, and source links for a clicked node', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    renderPage()

    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
    expect(screen.getByTestId('node-count')).toHaveTextContent('6')
    expect(screen.getByTestId('edge-count')).toHaveTextContent('7')
    expect(screen.getByTestId('minimap')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: '3 entities' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: '1 relationships' })).toBeInTheDocument()
    expect(mockedApi.getKnowledgeGraph).toHaveBeenCalledWith(undefined)

    await user.click(
      within(flow()).getByRole('button', { name: 'IntelliSearch AI' }),
    )

    expect(screen.getByRole('heading', { name: 'IntelliSearch AI' })).toBeInTheDocument()
    expect(screen.getByText('technology · 2 mentions')).toBeInTheDocument()
    expect(
      screen.getByText(/IntelliSearch AI uses FastAPI and ChromaDB\./),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('complementary', { name: 'Graph inspector' })).getByRole(
        'button',
        { name: 'uses' },
      ),
    ).toBeInTheDocument()
    const documentLinks = screen.getAllByRole('link', { name: 'notes.pdf' })
    expect(
      documentLinks.some(
        (link) => link.getAttribute('href') === '/documents/d1?chunk=2',
      ),
    ).toBe(true)
    expect(
      documentLinks.some((link) => link.getAttribute('href') === '/documents/d1'),
    ).toBe(true)
    expect(screen.getByText('· Page 1')).toBeInTheDocument()
    expect(screen.getByText('· Chunk 3')).toBeInTheDocument()
  })

  it('shows a gentle message for a node without extracted relationships', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue({
      ...graphFixture,
      nodes: [
        ...graphFixture.nodes,
        {
          id: 'e4',
          name: 'Solo Concept',
          entity_type: 'concept',
          mention_count: 1,
          document_count: 1,
          document_ids: ['d1'],
        },
      ],
      stats: { ...graphFixture.stats, entity_count: 4 },
    })
    renderPage()

    await user.click(
      within(await screen.findByTestId('react-flow')).getByRole('button', {
        name: 'Solo Concept',
      }),
    )
    expect(
      screen.getByText(
        'No relationships involving this entity were extracted from the document text.',
      ),
    ).toBeInTheDocument()
  })

  it('filters the graph by document via the query string', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    renderPage()

    await screen.findByTestId('react-flow')
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by document' }),
      'd1',
    )

    await waitFor(() => {
      expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith('d1')
    })
    expect(screen.getByTestId('location')).toHaveTextContent('/graph?document=d1')
  })

  it('loads filtered graphs from the document query parameter and can clear the filter', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph
      .mockResolvedValueOnce({ ...emptyGraph, documents: [{ id: 'd1', filename: 'notes.pdf' }] })
      .mockResolvedValueOnce(graphFixture)
    renderPage('/graph?document=d1')

    expect(
      await screen.findByText('No entities found in this document'),
    ).toBeInTheDocument()
    expect(mockedApi.getKnowledgeGraph).toHaveBeenCalledWith('d1')

    await user.click(screen.getByRole('button', { name: 'Show all documents' }))
    await waitFor(() => {
      expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith(undefined)
    })
    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
  })

  it('shows an empty state when there is no graph data', async () => {
    mockedApi.getKnowledgeGraph.mockResolvedValue(emptyGraph)
    renderPage()

    expect(await screen.findByText('No knowledge graph yet')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Go to documents' }),
    ).toHaveAttribute('href', '/documents')
  })

  it('shows an error with retry when loading fails', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph
      .mockRejectedValueOnce(new Error('Backend unavailable'))
      .mockResolvedValueOnce(graphFixture)
    renderPage()

    expect(await screen.findByText('Backend unavailable')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
    expect(mockedApi.getKnowledgeGraph).toHaveBeenCalledTimes(2)
  })

  it('generates a graph from existing documents and polls progress until completion', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    mockedApi.getGraphStatus
      .mockResolvedValueOnce({ job: null, documents: [pendingDoc] })
      .mockResolvedValueOnce({
        job: { ...runningJob, processed: 1, succeeded: 1, current_document: 'notes.pdf' },
        documents: [pendingDoc],
      })
      .mockImplementation(() => Promise.resolve({
        job: completedJob,
        documents: [completedDoc],
      }))
    mockedApi.rebuildKnowledgeGraph.mockResolvedValue(runningJob)
    renderPage()

    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
    expect(
      screen.getByText(/0 of 1 ready document already have graph data\./),
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Generate graph from existing documents' }),
    )

    await waitFor(() => {
      expect(mockedApi.rebuildKnowledgeGraph).toHaveBeenCalledWith({
        documentId: undefined,
        force: false,
      })
    })
    expect(await screen.findByText('Generating graph…')).toBeInTheDocument()

    expect(
      screen.getByRole('progressbar', { name: 'Graph generation progress' }),
    ).toHaveAttribute('aria-valuenow', '1')
    expect(screen.getByText('Generating graph…')).toBeInTheDocument()

    await waitFor(
      () => {
        expect(
          screen.getByText(/Graph generated for 1 document \(1 skipped\)\./),
        ).toBeInTheDocument()
      },
      { timeout: 4000 },
    )
    expect(mockedApi.getKnowledgeGraph.mock.calls.length).toBeGreaterThanOrEqual(2)
  }, 10000)

  it('shows rebuild errors and lets the user retry a failed document', async () => {
    const user = userEvent.setup()
    const failedDoc: GraphDocumentStatus = {
      ...pendingDoc,
      id: 'd2',
      filename: 'broken.pdf',
      graph_status: 'failed',
      graph_error: 'Extraction failed',
    }
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    mockedApi.getGraphStatus
      .mockResolvedValueOnce({ job: null, documents: [failedDoc] })
      .mockResolvedValueOnce({
        job: {
          ...completedJob,
          total: 1,
          processed: 1,
          succeeded: 1,
          skipped: 0,
        },
        documents: [completedDoc],
      })
    mockedApi.rebuildKnowledgeGraph
      .mockRejectedValueOnce(new Error('Graph rebuild is already running.'))
      .mockResolvedValueOnce({ ...completedJob, total: 1, processed: 1, succeeded: 1, skipped: 0 })
    renderPage()

    expect(await screen.findByRole('button', { name: 'Retry failed (1)' })).toBeInTheDocument()
    expect(screen.getAllByText('broken.pdf').length).toBeGreaterThan(0)
    expect(screen.getByText(/Extraction failed/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry failed (1)' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Graph rebuild is already running.',
    )

    await user.click(
      screen.getByRole('button', { name: 'Retry graph for broken.pdf' }),
    )
    await waitFor(() => {
      expect(mockedApi.rebuildKnowledgeGraph).toHaveBeenLastCalledWith({
        documentId: 'd2',
        force: true,
      })
    })
    await waitFor(() => {
      expect(
        screen.getByText('Graph generated for 1 document.'),
      ).toBeInTheDocument()
    })
  })

  it('filters by source type and debounces entity search', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    renderPage()

    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()

    const sourceGroup = screen.getByRole('group', { name: 'Filter by source type' })
    await user.click(within(sourceGroup).getByRole('button', { name: 'PPT/PPTX' }))

    await waitFor(() => {
      expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith(undefined, {
        sourceType: 'ppt',
        query: '',
      })
    })

    await user.type(screen.getByLabelText('Search entities'), 'FastAPI')
    await waitFor(
      () => {
        expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith(undefined, {
          sourceType: 'ppt',
          query: 'FastAPI',
        })
      },
      { timeout: 2000 },
    )

    await user.click(screen.getByRole('button', { name: 'Clear entity search' }))
    await waitFor(
      () => {
        expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith(undefined, {
          sourceType: 'ppt',
          query: '',
        })
      },
      { timeout: 2000 },
    )
  })

  it('shows multi-source evidence details and navigates between connected entities', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(multiSourceGraph)
    renderPage()

    await user.click(
      within(await screen.findByTestId('react-flow')).getByRole('button', {
        name: 'IntelliSearch AI',
      }),
    )
    expect(
      screen.getByRole('heading', { name: 'Connected entities (2)' }),
    ).toBeInTheDocument()
    const connectedSection = screen.getByRole('heading', {
      name: 'Connected entities (2)',
    }).parentElement as HTMLElement

    await user.click(
      within(connectedSection).getByRole('button', { name: 'FastAPI' }),
    )
    expect(screen.getByRole('heading', { name: 'FastAPI' })).toBeInTheDocument()
    expect(screen.getByText('· PPT/PPTX')).toBeInTheDocument()
    expect(screen.getByText('· Slide 3')).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('link', { name: 'AI_Research.pptx' })
        .some((link) => link.getAttribute('href') === '/documents/d2?chunk=0'),
    ).toBe(true)

    await user.click(
      within(screen.getByTestId('react-flow')).getByRole('button', {
        name: 'ChromaDB',
      }),
    )
    expect(screen.getByText('· Image OCR')).toBeInTheDocument()
    expect(
      screen.getByText(/The whiteboard mentions ChromaDB for retrieval\./),
    ).toBeInTheDocument()
    expect(screen.getByText('· Web source')).toBeInTheDocument()
    const originalUrl = screen.getByRole('link', { name: 'Original URL' })
    expect(originalUrl).toHaveAttribute('href', 'https://example.com/page')
    expect(originalUrl).toHaveAttribute('target', '_blank')
    expect(
      screen
        .getAllByRole('link', { name: 'saved-web-source' })
        .some((link) => link.getAttribute('href') === '/documents/d4?chunk=2'),
    ).toBe(true)
  })

  it('shows filtered empty state and clears filters', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph
      .mockResolvedValueOnce(graphFixture)
      .mockResolvedValueOnce(emptyGraph)
      .mockResolvedValueOnce(graphFixture)
    renderPage()

    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
    const sourceGroup = screen.getByRole('group', { name: 'Filter by source type' })
    await user.click(within(sourceGroup).getByRole('button', { name: 'Web' }))

    expect(await screen.findByText('No matching entities')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))

    expect(await screen.findByTestId('react-flow')).toBeInTheDocument()
    expect(mockedApi.getKnowledgeGraph).toHaveBeenLastCalledWith(undefined)
  })

  it('projects documents, relationships, and evidence and highlights their connections', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    renderPage()

    const canvas = await screen.findByTestId('react-flow')
    expect(within(canvas).getByRole('button', { name: 'notes.pdf' })).toHaveAttribute(
      'data-kind',
      'document',
    )
    expect(within(canvas).getByRole('button', { name: 'uses' })).toHaveAttribute(
      'data-kind',
      'relationship',
    )
    expect(
      within(canvas).getByRole('button', { name: 'Page 1 · Chunk 3' }),
    ).toHaveAttribute('data-kind', 'evidence')

    await user.click(within(canvas).getByRole('button', { name: 'IntelliSearch AI' }))
    expect(
      within(canvas).getByRole('button', { name: 'notes.pdf' }),
    ).toHaveAttribute('data-highlighted', 'true')
    expect(within(canvas).getByRole('button', { name: 'uses' })).toHaveAttribute(
      'data-highlighted',
      'true',
    )
    expect(within(canvas).getByRole('button', { name: 'FastAPI' })).toHaveAttribute(
      'data-dimmed',
      'true',
    )
    expect(
      within(canvas).getByRole('button', { name: 'Page 1 · Chunk 3' }),
    ).toHaveAttribute('data-dimmed', 'true')

    await user.click(within(canvas).getByRole('button', { name: 'notes.pdf' }))
    const inspector = screen.getByRole('complementary', { name: 'Graph inspector' })
    expect(within(inspector).getByRole('heading', { name: 'notes.pdf' })).toBeInTheDocument()
    expect(within(inspector).getByRole('link', { name: 'Open document' })).toHaveAttribute(
      'href',
      '/documents/d1',
    )
    expect(within(inspector).getByRole('heading', { name: 'Shared entities (3)' })).toBeInTheDocument()

    await user.click(within(canvas).getByRole('button', { name: 'uses' }))
    expect(within(inspector).getByRole('heading', { name: 'uses' })).toBeInTheDocument()
    expect(
      within(inspector).getByText(/IntelliSearch AI uses FastAPI and ChromaDB\./),
    ).toBeInTheDocument()

    await user.click(within(canvas).getByRole('button', { name: 'Page 1 · Chunk 3' }))
    expect(
      within(inspector).getByRole('heading', { name: 'Page 1 · Chunk 3' }),
    ).toBeInTheDocument()
    expect(within(inspector).getByText('· Page 1')).toBeInTheDocument()
    expect(within(inspector).getByText('· Chunk 3')).toBeInTheDocument()
    expect(
      within(inspector).getByRole('link', { name: 'notes.pdf' }),
    ).toHaveAttribute('href', '/documents/d1?chunk=2')
  })

  it('filters node types and drives zoom, node size, fit, and reset', async () => {
    const user = userEvent.setup()
    mockedApi.getKnowledgeGraph.mockResolvedValue(graphFixture)
    renderPage()

    const canvas = await screen.findByTestId('react-flow')
    const entity = within(canvas).getByRole('button', { name: 'IntelliSearch AI' })
    expect(entity).toHaveAttribute('data-width', '124')

    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '25' } })
    expect(flowMocks.zoomTo).toHaveBeenCalledWith(0.25)
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '200' } })
    expect(flowMocks.zoomTo).toHaveBeenCalledWith(2)

    fireEvent.change(screen.getByLabelText('Node size'), { target: { value: '160' } })
    await waitFor(() => {
      expect(
        within(flow()).getByRole('button', { name: 'IntelliSearch AI' }),
      ).toHaveAttribute('data-width', '198')
    })

    await user.click(screen.getByRole('button', { name: 'Fit to screen' }))
    expect(flowMocks.fitView).toHaveBeenCalled()

    const notes = within(flow()).getByRole('button', { name: 'notes.pdf' })
    await user.click(screen.getByRole('button', { name: 'Drag first node' }))
    await waitFor(() => {
      expect(notes).toHaveAttribute('data-x', '40')
    })
    await user.click(screen.getByRole('button', { name: 'Reset graph view' }))
    await waitFor(() => {
      expect(
        within(flow()).getByRole('button', { name: 'notes.pdf' }),
      ).not.toHaveAttribute('data-x', '40')
    })
    expect(flowMocks.zoomTo).toHaveBeenCalledWith(1)
    expect(
      within(flow()).getByRole('button', { name: 'IntelliSearch AI' }),
    ).toHaveAttribute('data-width', '124')

    const typeFilters = screen.getByRole('group', { name: 'Filter by node type' })
    await user.click(within(typeFilters).getByRole('button', { name: 'Evidence' }))
    expect(screen.getByTestId('node-count')).toHaveTextContent('5')
    expect(screen.getByTestId('edge-count')).toHaveTextContent('5')
    expect(
      within(flow()).queryByRole('button', { name: 'Page 1 · Chunk 3' }),
    ).not.toBeInTheDocument()

    for (const label of ['Documents', 'Entities', 'Relationships']) {
      await user.click(within(typeFilters).getByRole('button', { name: label }))
    }
    expect(await screen.findByText('All node types are hidden')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show all node types' }))
    expect(screen.getByTestId('node-count')).toHaveTextContent('6')
    expect(screen.getByTestId('edge-count')).toHaveTextContent('7')
  })

  it('builds a stable force layout and keeps dragged nodes pinned', () => {
    const view = buildKnowledgeGraphView(graphFixture)
    expect(view.nodes.map((node) => node.kind)).toEqual([
      'document',
      'entity',
      'entity',
      'entity',
      'relationship',
      'evidence',
    ])
    expect(view.edges).toHaveLength(7)
    expect(view.nodes.find((node) => node.kind === 'evidence')?.label).toBe(
      'Page 1 · Chunk 3',
    )

    const hidden = applyGraphVisibility(view, {
      ...DEFAULT_GRAPH_VISIBILITY,
      evidence: false,
      document: false,
    })
    expect(hidden.nodes.every((node) => node.kind === 'entity' || node.kind === 'relationship')).toBe(true)
    expect(hidden.edges.every((edge) => edge.kind === 'relation')).toBe(true)

    const once = layoutKnowledgeGraph(view.nodes, view.edges, { nodeSize: 124 })
    const twice = layoutKnowledgeGraph(view.nodes, view.edges, { nodeSize: 124 })
    expect([...once.entries()]).toEqual([...twice.entries()])
    for (const position of once.values()) {
      expect(Number.isFinite(position.x)).toBe(true)
      expect(Number.isFinite(position.y)).toBe(true)
    }

    const pinnedId = view.nodes[0].id
    const pinned = applyDraggedPosition(once, pinnedId, { x: 5, y: 6 })
    const relaid = layoutKnowledgeGraph(view.nodes, view.edges, {
      nodeSize: 124,
      pinned,
    })
    expect(relaid.get(pinnedId)).toEqual({ x: 5, y: 6 })
  })
})
