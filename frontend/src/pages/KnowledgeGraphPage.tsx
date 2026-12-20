
import dagre from '@dagrejs/dagre'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  MarkerType,
  Position,
  ReactFlow,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  Globe,
  Loader2,
  Network,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { Link, useSearchParams } from 'react-router-dom'

import {
  getGraphStatus,
  getKnowledgeGraph,
  rebuildKnowledgeGraph,
} from '../services/api'

import type {
  GraphDocument,
  GraphDocumentStatus,
  GraphEdge,
  GraphEvidence,
  GraphNode,
  GraphRebuildJob,
  GraphSourceTypeFilter,
  GraphStatusResponse,
  KnowledgeGraph,
} from '../types/graph'

import {
  isImageFileType,
  isPptFileType,
} from '../utils/files'

// --------------------------------------------------
// Types and constants
// --------------------------------------------------

type EntityNodeData = {
  label: string
  entityType: string
}

type EntityFlowNode = FlowNode<EntityNodeData, 'entity'>

const SOURCE_FILTERS: {
  value: GraphSourceTypeFilter
  label: string
}[] = [
  { value: 'all', label: 'All' },
  { value: 'pdf', label: 'PDF' },
  { value: 'ppt', label: 'PPT/PPTX' },
  { value: 'image', label: 'Images' },
  { value: 'web', label: 'Web' },
]

const NODE_WIDTH = 190
const NODE_HEIGHT = 76

const TYPE_STYLES: Record<string, string> = {
  person:
    'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950',
  organization:
    'border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950',
  location:
    'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950',
  technology:
    'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950',
  concept:
    'border-cyan-300 bg-cyan-50 dark:border-cyan-800 dark:bg-cyan-950',
}

// --------------------------------------------------
// Custom graph node
// --------------------------------------------------

function EntityNode({ data, selected }: NodeProps) {
  const { label, entityType } = data as EntityNodeData

  const style =
    TYPE_STYLES[entityType.toLowerCase()] ??
    'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'

  return (
    <div
      className={`relative min-w-[150px] max-w-[210px] rounded-xl border px-3 py-2 shadow-sm transition-all ${style} ${
        selected
          ? 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-950'
          : 'hover:shadow-md'
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!size-2 !border-2 !border-white !bg-indigo-500"
      />

      <div className="break-words text-center text-xs font-semibold text-slate-800 dark:text-slate-100">
        {label}
      </div>

      <div className="mt-1 text-center text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {entityType}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="!size-2 !border-2 !border-white !bg-indigo-500"
      />
    </div>
  )
}

const nodeTypes = {
  entity: EntityNode,
} as unknown as NodeTypes

// --------------------------------------------------
// Graph layout
// --------------------------------------------------

function layoutNodes(
  nodes: GraphNode[],
  edges: GraphEdge[],
  selectedNodeId: string | null,
): EntityFlowNode[] {
  if (nodes.length === 0) return []

  const graph = new dagre.graphlib.Graph()

  graph.setDefaultEdgeLabel(() => ({}))

  graph.setGraph({
    rankdir: 'TB',
    nodesep: 75,
    ranksep: 105,
    edgesep: 35,
    marginx: 50,
    marginy: 50,
    ranker: 'network-simplex',
  })

  nodes.forEach((node) => {
    graph.setNode(node.id, {
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    })
  })

  edges.forEach((edge) => {
    if (
      edge.source !== edge.target &&
      graph.hasNode(edge.source) &&
      graph.hasNode(edge.target)
    ) {
      graph.setEdge(edge.source, edge.target, {
        weight: 2,
      })
    }
  })

  dagre.layout(graph)

  return nodes.map((node) => {
    const position = graph.node(node.id)

    const x = Number.isFinite(position?.x)
      ? position.x
      : NODE_WIDTH / 2

    const y = Number.isFinite(position?.y)
      ? position.y
      : NODE_HEIGHT / 2

    return {
      id: node.id,
      type: 'entity',
      position: {
        x: x - NODE_WIDTH / 2,
        y: y - NODE_HEIGHT / 2,
      },
      data: {
        label: node.name,
        entityType: node.entity_type,
      },
      selected: node.id === selectedNodeId,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    }
  })
}

// --------------------------------------------------
// Graph edges
// --------------------------------------------------

function buildEdges(edges: GraphEdge[]): FlowEdge[] {
  return edges
    .filter((edge) => edge.source !== edge.target)
    .map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'smoothstep',
      label: edge.relation,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: '#818cf8',
      },
      style: {
        stroke: '#818cf8',
        strokeWidth: 1.8,
      },
      labelStyle: {
        fontSize: 10,
        fontWeight: 600,
        fill: '#64748b',
      },
      labelBgStyle: {
        fill: '#ffffff',
        fillOpacity: 0.9,
      },
      labelBgPadding: [5, 3],
      labelBgBorderRadius: 5,
    }))
}

// --------------------------------------------------
// Evidence helpers
// --------------------------------------------------

function evidenceLink(evidence: GraphEvidence): string {
  return `/documents/${encodeURIComponent(
    evidence.document_id,
  )}?chunk=${evidence.chunk_index}`
}

function evidenceKind(evidence: GraphEvidence): string | null {
  const sourceType = evidence.source_type
  const fileType = evidence.file_type

  if (sourceType === 'web' || fileType === 'web') {
    return 'Web source'
  }

  if (isImageFileType(fileType)) {
    return 'Image OCR'
  }

  if (
    isPptFileType(fileType) ||
    evidence.slide != null ||
    sourceType === 'ppt'
  ) {
    return 'PPT/PPTX'
  }

  if (fileType === 'pdf' || sourceType === 'pdf') {
    return 'PDF'
  }

  return null
}

// --------------------------------------------------
// Rebuild status helpers
// --------------------------------------------------

function jobSummary(job: GraphRebuildJob): string {
  if (job.status === 'completed') {
    if (job.total === 0) {
      return job.skipped > 0
        ? `All ${job.skipped} documents already have graph data.`
        : 'No processed documents were available for graph generation.'
    }

    return `Graph generated for ${job.succeeded} document${
      job.succeeded === 1 ? '' : 's'
    }${job.skipped > 0 ? ` (${job.skipped} skipped)` : ''}.`
  }

  if (job.status === 'completed_with_errors') {
    return `Finished with errors: ${job.succeeded} succeeded, ${job.failed} failed.`
  }

  if (job.status === 'failed') {
    return `Graph generation failed for ${job.failed} selected documents.`
  }

  return 'Generating knowledge graph…'
}

// --------------------------------------------------
// Main component
// --------------------------------------------------

export function KnowledgeGraphPage() {
  const [searchParams, setSearchParams] = useSearchParams()

  const selectedDocumentId = searchParams.get('document') ?? ''

  const [graph, setGraph] = useState<KnowledgeGraph | null>(null)
  const [documents, setDocuments] = useState<GraphDocument[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)

  const [sourceFilter, setSourceFilter] =
    useState<GraphSourceTypeFilter>('all')

  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const [status, setStatus] =
    useState<GraphStatusResponse | null>(null)

  const [forceRebuild, setForceRebuild] = useState(false)
  const [isRequestingRebuild, setIsRequestingRebuild] = useState(false)
  const [rebuildError, setRebuildError] = useState<string | null>(null)

  const wasJobRunningRef = useRef(false)

  // Prevent duplicate simultaneous status requests.
  const statusRequestRef =
    useRef<Promise<GraphStatusResponse | null> | null>(null)

  const hasActiveFilters =
    Boolean(selectedDocumentId) ||
    sourceFilter !== 'all' ||
    Boolean(searchQuery)

  const job = status?.job ?? null
  const isJobRunning = job?.status === 'running'

  const rebuildBusy = isRequestingRebuild || isJobRunning

  // ------------------------------------------------
  // Search debounce
  // ------------------------------------------------

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(queryInput.trim())
    }, 250)

    return () => window.clearTimeout(timer)
  }, [queryInput])

  // ------------------------------------------------
  // Fetch graph data
  // ------------------------------------------------

  useEffect(() => {
    let cancelled = false

    setIsLoading(true)
    setError(null)

    const request =
  sourceFilter !== 'all' || Boolean(searchQuery)
    ? getKnowledgeGraph(selectedDocumentId || undefined, {
        sourceType: sourceFilter,
        query: searchQuery,
      })
    : getKnowledgeGraph(selectedDocumentId || undefined)

    request
      .then((data) => {
        if (cancelled) return

        setGraph(data)
        setDocuments(data.documents)

        setSelectedNodeId((current) =>
          current && data.nodes.some((node) => node.id === current)
            ? current
            : null,
        )
      })
      .catch((err: unknown) => {
        if (cancelled) return

        setGraph(null)

        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load the knowledge graph.',
        )
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [
    selectedDocumentId,
    sourceFilter,
    searchQuery,
    reloadToken,
    hasActiveFilters,
  ])

  // ------------------------------------------------
  // Graph status polling
  // ------------------------------------------------

  const loadStatus = useCallback(async () => {
    // Reuse an existing request instead of making duplicate
    // simultaneous requests.
    if (statusRequestRef.current) {
      return statusRequestRef.current
    }

    const request = (async (): Promise<GraphStatusResponse | null> => {
      try {
        const next = await getGraphStatus()

        setStatus(next)

        const running = next.job?.status === 'running'

        if (wasJobRunningRef.current && !running) {
          setReloadToken((token) => token + 1)
        }

        wasJobRunningRef.current = running

        return next
      } catch {
        return null
      } finally {
        statusRequestRef.current = null
      }
    })()

    statusRequestRef.current = request

    return request
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  useEffect(() => {
    if (!isJobRunning) return

    const timer = window.setInterval(() => {
      void loadStatus()
    }, 1200)

    return () => {
      window.clearInterval(timer)
    }
  }, [isJobRunning, loadStatus])

  // ------------------------------------------------
  // Generate / rebuild graph
  // ------------------------------------------------

  const handleRebuild = useCallback(
    async (
      options: {
        documentId?: string
        force?: boolean
      } = {},
    ) => {
      if (isRequestingRebuild || isJobRunning) {
        return
      }

      setRebuildError(null)
      setIsRequestingRebuild(true)

      try {
        const created = await rebuildKnowledgeGraph({
          documentId: options.documentId,
          force: options.force ?? forceRebuild,
        })

        setStatus((current) => ({
          job: created,
          documents: current?.documents ?? [],
        }))

        if (created.status === 'running') {
          wasJobRunningRef.current = true
          void loadStatus()
        } else {
          await loadStatus()
          setReloadToken((token) => token + 1)
        }
      } catch (err) {
        setRebuildError(
          err instanceof Error
            ? err.message
            : 'Could not start knowledge graph generation.',
        )
      } finally {
        setIsRequestingRebuild(false)
      }
    },
    [
      isRequestingRebuild,
      isJobRunning,
      forceRebuild,
      loadStatus,
    ],
  )

  // ------------------------------------------------
  // React Flow nodes and edges
  // ------------------------------------------------

  const flowNodes = useMemo(
    () =>
      graph
        ? layoutNodes(graph.nodes, graph.edges, selectedNodeId)
        : [],
    [graph, selectedNodeId],
  )

  const flowEdges = useMemo(
    () => (graph ? buildEdges(graph.edges) : []),
    [graph],
  )

  const nodeNames = useMemo(
    () =>
      new Map(
        (graph?.nodes ?? []).map((node) => [
          node.id,
          node.name,
        ]),
      ),
    [graph],
  )

  // ------------------------------------------------
  // Selected entity and relationships
  // ------------------------------------------------

  const selectedNode =
    graph?.nodes.find((node) => node.id === selectedNodeId) ?? null

  const selectedRelationships = useMemo(
    () =>
      selectedNode
        ? (graph?.edges ?? []).filter(
            (edge) =>
              edge.source === selectedNode.id ||
              edge.target === selectedNode.id,
          )
        : [],
    [graph, selectedNode],
  )

  const connectedEntities = useMemo(() => {
    if (!selectedNode) return []

    const seen = new Map<
      string,
      {
        id: string
        name: string
        relations: string[]
      }
    >()

    for (const edge of selectedRelationships) {
      const otherId =
        edge.source === selectedNode.id
          ? edge.target
          : edge.source

      if (otherId === selectedNode.id) continue

      const existing = seen.get(otherId)

      if (existing) {
        if (!existing.relations.includes(edge.relation)) {
          existing.relations.push(edge.relation)
        }
      } else {
        seen.set(otherId, {
          id: otherId,
          name: nodeNames.get(otherId) ?? 'Unknown',
          relations: [edge.relation],
        })
      }
    }

    return Array.from(seen.values())
  }, [selectedNode, selectedRelationships, nodeNames])

  // ------------------------------------------------
  // Document status
  // ------------------------------------------------

  const statusDocuments = useMemo<GraphDocumentStatus[]>(
    () => status?.documents ?? [],
    [status],
  )

  const readyDocuments = useMemo(
    () =>
      statusDocuments.filter((doc) => doc.status === 'ready'),
    [statusDocuments],
  )

  const failedGraphDocuments = useMemo(
    () =>
      readyDocuments.filter((doc) => doc.graph_status === 'failed'),
    [readyDocuments],
  )

  const completedGraphCount = useMemo(
    () =>
      readyDocuments.filter(
        (doc) => doc.graph_status === 'completed',
      ).length,
    [readyDocuments],
  )

  const filterDocuments = useMemo<GraphDocument[]>(() => {
    const base: GraphDocument[] =
      readyDocuments.length > 0
        ? readyDocuments.map((doc) => ({
            id: doc.id,
            filename: doc.filename,
          }))
        : documents

    if (
      !selectedDocumentId ||
      base.some((doc) => doc.id === selectedDocumentId)
    ) {
      return base
    }

    return [
      {
        id: selectedDocumentId,
        filename: 'Selected document',
      },
      ...base,
    ]
  }, [readyDocuments, documents, selectedDocumentId])

  // ------------------------------------------------
  // UI handlers
  // ------------------------------------------------

  function handleDocumentChange(value: string) {
    setSelectedNodeId(null)
    setSearchParams(value ? { document: value } : {})
  }

  function documentName(documentId: string): string {
    return (
      documents.find((doc) => doc.id === documentId)?.filename ??
      statusDocuments.find((doc) => doc.id === documentId)?.filename ??
      'Unknown document'
    )
  }

  function documentSourceType(documentId: string): string | null {
    const match = statusDocuments.find((doc) => doc.id === documentId)

    return match ? match.source_type.toUpperCase() : null
  }

  // ------------------------------------------------
  // Render
  // ------------------------------------------------

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-4 dark:border-slate-800 dark:bg-slate-900 sm:px-6">
        <div className="mx-auto w-full max-w-6xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">
                Knowledge graph
              </h2>

              <p className="mt-1 max-w-2xl text-xs text-slate-500 dark:text-slate-400">
                Explore entities and relationships extracted
                from your indexed PDFs, slides, OCR images,
                and saved web sources.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isLoading && graph && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Loader2 className="size-3 animate-spin" />
                  Updating…
                </span>
              )}

              <button
                type="button"
                onClick={() =>
                  void handleRebuild({
                    documentId: selectedDocumentId || undefined,
                  })
                }
                disabled={rebuildBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {rebuildBusy ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Network className="size-3.5" />
                )}

                {isJobRunning
                  ? 'Generating graph…'
                  : selectedDocumentId
                    ? 'Generate graph for this document'
                    : 'Generate graph from existing documents'}
              </button>

              {failedGraphDocuments.length > 0 && !isJobRunning && (
                <button
                  type="button"
                  onClick={() => void handleRebuild({ force: false })}
                  disabled={rebuildBusy}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium dark:border-slate-700"
                >
                  <RefreshCw className="mr-1 inline size-3.5" />
                  Retry failed ({failedGraphDocuments.length})
                </button>
              )}
            </div>
          </div>

          {/* Filters */}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Filter by source type"
              className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950"
            >
              {SOURCE_FILTERS.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  aria-pressed={sourceFilter === filter.value}
                  onClick={() => {
                    setSourceFilter(filter.value)
                    setSelectedNodeId(null)
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    sourceFilter === filter.value
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                >
                  {filter.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by document"
              value={selectedDocumentId}
              onChange={(event) =>
                handleDocumentChange(event.target.value)
              }
              className="max-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">All documents</option>

              {filterDocuments.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.filename}
                </option>
              ))}
            </select>

            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />

              <input
                type="search"
                aria-label="Search entities"
                placeholder="Search entities…"
                maxLength={120}
                value={queryInput}
                onChange={(event) =>
                  setQueryInput(event.target.value)
                }
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-8 text-xs dark:border-slate-700 dark:bg-slate-950"
              />

              {queryInput && (
                <button
                  type="button"
                  aria-label="Clear entity search"
                  onClick={() => setQueryInput('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-500">
              <input
                type="checkbox"
                checked={forceRebuild}
                onChange={(event) =>
                  setForceRebuild(event.target.checked)
                }
                className="size-3.5 accent-indigo-600"
              />
              Force rebuild
            </label>
          </div>

          {/* Rebuild error */}

          {rebuildError && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mr-2 inline size-3.5" />
              {rebuildError}
            </div>
          )}

          {/* Graph generation status */}

          {status && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              {job ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {job.status === 'running' ? (
                        <>
                          <Loader2 className="mr-1 inline size-3.5 animate-spin" />
                          Generating graph: {job.processed}/{job.total}
                          {job.current_document
                            ? ` · ${job.current_document}`
                            : ''}
                        </>
                      ) : (
                        jobSummary(job)
                      )}
                    </span>

                    <span className="text-slate-500">
                      {job.succeeded} succeeded · {job.failed} failed ·{' '}
                      {job.skipped} skipped
                    </span>
                  </div>

                  {job.status === 'running' && (
                    <div
                      role="progressbar"
                      aria-label="Graph generation progress"
                      aria-valuemin={0}
                      aria-valuemax={job.total}
                      aria-valuenow={job.processed}
                      className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                    >
                      <div
                        className="h-full rounded-full bg-indigo-500 transition-all"
                        style={{
                          width: `${
                            job.total
                              ? Math.min(
                                  100,
                                  (job.processed / job.total) * 100,
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  )}

                  {job.errors.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {job.errors.map((item, index) => (
                        <li
                          key={`${item.document_id}-${index}`}
                          className="rounded bg-red-50 px-2 py-1 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                        >
                          <strong>{item.filename}</strong>: {item.error}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  {readyDocuments.length === 0
                    ? 'Upload and index documents to generate a graph.'
                    : `${completedGraphCount} of ${readyDocuments.length} ready document already have graph data.`}
                </p>
              )}

              {/* Failed documents */}

              {failedGraphDocuments.length > 0 && !isJobRunning && (
                <ul className="mt-2 space-y-1">
                  {failedGraphDocuments.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2 py-1 dark:bg-slate-900"
                    >
                      <span className="text-slate-600 dark:text-slate-300">
                        <strong>{doc.filename}</strong>
                        {doc.graph_error ? ` — ${doc.graph_error}` : ''}
                      </span>

                      <button
                        type="button"
                        aria-label={`Retry graph for ${doc.filename}`}
                        onClick={() =>
                          void handleRebuild({
                            documentId: doc.id,
                            force: true,
                          })
                        }
                        disabled={rebuildBusy}
                        className="font-medium text-indigo-600 dark:text-indigo-400"
                      >
                        Retry
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main graph area */}

      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6 lg:flex-row lg:overflow-hidden">
        <section className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
          {isLoading && !graph ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-indigo-500" />
            </div>
          ) : error ? (
  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <Network className="size-9 text-red-500" />

    <p className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">
      {error}
    </p>

    <p className="mt-2 max-w-sm text-xs text-slate-500">
      Unable to load the knowledge graph. Please check your backend connection and try again.
    </p>

    <button
      type="button"
      onClick={() => setReloadToken((current) => current + 1)}
      className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
    >
      Retry
    </button>
  </div>
) : graph && graph.nodes.length === 0 ? (
  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <Network className="size-9 text-slate-400" />

    <p className="mt-3 text-sm font-semibold">
      {selectedDocumentId
        ? 'No entities found in this document'
        : hasActiveFilters
          ? 'No matching entities'
          : 'No knowledge graph yet'}
    </p>

    <p className="mt-2 max-w-sm text-xs text-slate-500">
      {selectedDocumentId
        ? 'This document does not contain any extracted entities yet. You can view the graph for all documents.'
        : hasActiveFilters
          ? 'Try clearing the filters or searching for another entity.'
          : 'Generate a graph from your indexed documents to explore extracted entities and relationships.'}
    </p>

    {selectedDocumentId ? (
      <button
        type="button"
        onClick={() => setSearchParams({})}
        className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700"
      >
        Show all documents
      </button>
    ) : hasActiveFilters ? (
      <button
        type="button"
        onClick={() => {
          setSourceFilter('all')
          setQueryInput('')
          setSearchQuery('')
        }}
        className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700"
      >
        Clear filters
      </button>
    ) : (
      <Link
        to="/documents"
        className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700"
      >
        Go to documents
      </Link>
    )}
  </div>
            ) : graph ? (
            <>
              <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
  <span>
  <strong>{`${graph.stats.entity_count} entities`}</strong>
</span>

<span>
  <strong>{`${graph.stats.relationship_count} relationships`}</strong>
</span>

<span>
  <strong>{`${graph.stats.document_count} documents`}</strong>
</span>
</div>

              <div className="min-h-0 flex-1">
                <ReactFlow
                  key={`${selectedDocumentId}-${sourceFilter}-${searchQuery}`}
                  nodes={flowNodes}
                  edges={flowEdges}
                  nodeTypes={nodeTypes}
                  onNodeClick={(_event, node) =>
                    setSelectedNodeId(node.id)
                  }
                  onPaneClick={() => setSelectedNodeId(null)}
                  fitView
                  fitViewOptions={{
                    padding: 0.3,
                    minZoom: 0.2,
                    maxZoom: 1.1,
                  }}
                  minZoom={0.15}
                  maxZoom={2}
                  nodesDraggable
                  nodesConnectable={false}
                  elementsSelectable
                  proOptions={{
                    hideAttribution: true,
                  }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} />

                  <Controls
                    showInteractive={false}
                    position="bottom-left"
                  />

                  <MiniMap
                    pannable
                    zoomable
                    nodeStrokeWidth={3}
                    position="bottom-right"
                    className="!rounded-lg !border !border-slate-200 dark:!border-slate-700"
                  />
                </ReactFlow>
              </div>
            </>
          ) : null}
        </section>

        {/* Entity inspector */}

        {graph && (
          <aside className="w-full shrink-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:w-80 lg:overflow-y-auto">
            {selectedNode ? (
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-base font-semibold">
                      {selectedNode.name}
                    </h3>

                    <p className="mt-1 text-[11px] uppercase text-slate-400">
                      {selectedNode.entity_type} ·{' '}
                      {selectedNode.mention_count} mentions
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    aria-label="Close node details"
                    className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                {/* Source documents */}

                <section className="mt-5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Source documents
                  </h4>

                  <ul className="mt-2 space-y-2">
                    {selectedNode.document_ids.map((docId) => {
                      const sourceType = documentSourceType(docId)

                      return (
                        <li key={docId}>
                          <Link
                            to={`/documents/${encodeURIComponent(docId)}`}
                            className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            {documentName(docId)}
                          </Link>

                          {sourceType && (
                            <span className="ml-1 text-[10px] text-slate-400">
                              · {sourceType}
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>

                {/* Connected entities */}

                {connectedEntities.length > 0 && (
                  <section className="mt-5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Connected entities ({connectedEntities.length})
                    </h4>

                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {connectedEntities.map((entity) => (
                        <li key={entity.id}>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedNodeId(entity.id)
                            }
                            title={`Relations: ${entity.relations.join(', ')}`}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                          >
                            {entity.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Relationships */}

                <section className="mt-5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Relationships ({selectedRelationships.length})
                  </h4>

                  {selectedRelationships.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      No relationships involving this entity were extracted from the document text.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {selectedRelationships.map((edge) => {
                        const outgoing =
                          edge.source === selectedNode.id

                        const otherId = outgoing
                          ? edge.target
                          : edge.source

                        const otherName =
                          nodeNames.get(otherId) ?? 'Unknown'

                        return (
                          <li
                            key={edge.id}
                            className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                          >
                            <p className="flex flex-wrap items-center gap-1 text-xs font-medium">
                              <span>
                                {outgoing
                                  ? selectedNode.name
                                  : otherName}
                              </span>

                              <ArrowRight className="size-3 text-slate-400" />

                              <span className="text-indigo-600 dark:text-indigo-400">
                                {edge.relation}
                              </span>

                              <ArrowRight className="size-3 text-slate-400" />

                              <span>
                                {outgoing
                                  ? otherName
                                  : selectedNode.name}
                              </span>
                            </p>

                            {/* Evidence */}

                            <ul className="mt-3 space-y-2">
                              {edge.evidence.map((evidence, index) => {
                                const kind = evidenceKind(evidence)

                                return (
                                  <li
                                    key={`${edge.id}-${evidence.document_id}-${evidence.chunk_index}-${index}`}
                                    className="rounded-md bg-slate-50 p-2 dark:bg-slate-950"
                                  >
                                    <blockquote className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                      “{evidence.sentence}”
                                    </blockquote>

                                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                      <Link
                                        to={evidenceLink(evidence)}
                                        className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                                      >
                                        {evidence.document_name}
                                      </Link>

                                      {kind && <span>· {kind}</span>}

                                      {evidence.slide != null ? (
                                        <span>
                                          · Slide {evidence.slide}
                                        </span>
                                      ) : evidence.page != null ? (
                                        <span>
                                          · Page {evidence.page}
                                        </span>
                                      ) : null}

                                      <span>
                                        · Chunk {evidence.chunk_index + 1}
                                      </span>

                                      {evidence.source_url && (
                                        <a
                                          href={evidence.source_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
                                        >
                                          <Globe className="size-3" />
                                          Original URL
                                          <ExternalLink className="size-2.5" />
                                        </a>
                                      )}
                                    </div>
                                  </li>
                                )
                              })}
                            </ul>

                            {edge.evidence_count > edge.evidence.length && (
                              <p className="mt-2 text-[11px] text-slate-400">
                                Showing {edge.evidence.length} of{' '}
                                {edge.evidence_count} excerpts.
                              </p>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>
              </div>
            ) : (
              /* Default inspector */

              <div>
                <h3 className="text-sm font-semibold">
                  Explore the graph
                </h3>

                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Select any node to inspect its relationships,
                  connected entities, evidence sentences, and source
                  documents.
                </p>

                <p className="mt-3 text-[11px] text-slate-400">
                  Node positions are automatically calculated from
                  the relationship structure.
                </p>

                {graph.nodes.length > 0 && (
                  <ul className="mt-4 space-y-1">
                    {graph.nodes.slice(0, 15).map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedNodeId(node.id)
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <span className="truncate">
                            {node.name}
                          </span>

                          <span className="shrink-0 text-[10px] uppercase text-slate-400">
                            {node.entity_type}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
