import {
  Background,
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { isImageFileType, isPptFileType } from '../utils/files'

type EntityNodeData = {
  label: string
  entityType: string
}

type EntityFlowNode = FlowNode<EntityNodeData, 'entity'>

const SOURCE_FILTERS: { value: GraphSourceTypeFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pdf', label: 'PDF' },
  { value: 'ppt', label: 'PPT/PPTX' },
  { value: 'image', label: 'Images' },
  { value: 'web', label: 'Web' },
]

function EntityNode({ data, selected }: NodeProps) {
  const { label, entityType } = data as EntityNodeData
  return (
    <div
      className={`rounded-xl border px-3 py-1.5 text-xs shadow-sm transition-shadow ${
        selected
          ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-400/40 dark:bg-indigo-950'
          : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
      }`}
    >
      <Handle type="target" position={Position.Top} />
      <div className="font-medium text-slate-800 dark:text-slate-100">
        {label}
      </div>
      <div className="text-[10px] uppercase tracking-wide text-slate-400">
        {entityType}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

const nodeTypes = { entity: EntityNode } as unknown as NodeTypes

function layoutNodes(
  nodes: GraphNode[],
  selectedNodeId: string | null,
): EntityFlowNode[] {
  const count = nodes.length
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)))
  const rows = Math.ceil(count / columns)
  const xSpacing = 210
  const ySpacing = 120
  return nodes.map((node, index) => {
    const column = index % columns
    const row = Math.floor(index / columns)
    return {
      id: node.id,
      type: 'entity',
      position: {
        x: (column - (columns - 1) / 2) * xSpacing,
        y: (row - (rows - 1) / 2) * ySpacing,
      },
      data: { label: node.name, entityType: node.entity_type },
      selected: node.id === selectedNodeId,
    }
  })
}

function buildEdges(edges: GraphEdge[]): FlowEdge[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: 'default',
    label: edge.relation,
    markerEnd: { type: MarkerType.ArrowClosed },
    style: { stroke: '#94a3b8' },
    labelStyle: { fontSize: 11, fill: '#64748b' },
    labelBgStyle: { fill: '#f8fafc' },
  }))
}

function evidenceLink(evidence: GraphEvidence): string {
  return `/documents/${encodeURIComponent(evidence.document_id)}?chunk=${evidence.chunk_index}`
}

function evidenceKind(evidence: GraphEvidence): string | null {
  const sourceType = evidence.source_type
  const fileType = evidence.file_type
  if (sourceType === 'web' || fileType === 'web') return 'Web source'
  if (isImageFileType(fileType)) return 'Image OCR'
  if (
    isPptFileType(fileType) ||
    evidence.slide != null ||
    sourceType === 'ppt'
  ) {
    return 'PPT/PPTX'
  }
  if (fileType === 'pdf' || sourceType === 'pdf') return 'PDF'
  return null
}

function jobSummary(job: GraphRebuildJob): string {
  if (job.status === 'completed') {
    if (job.total === 0) {
      return job.skipped > 0
        ? `All ${job.skipped} document${job.skipped === 1 ? '' : 's'} already have graph data. Tick “Force rebuild” to regenerate them.`
        : 'No processed documents were available for graph generation.'
    }
    return `Graph generated for ${job.succeeded} document${
      job.succeeded === 1 ? '' : 's'
    }${job.skipped > 0 ? ` (${job.skipped} skipped as already processed)` : ''}.`
  }
  if (job.status === 'completed_with_errors') {
    return `Graph generation finished with errors: ${job.succeeded} succeeded, ${job.failed} failed${
      job.skipped > 0 ? `, ${job.skipped} skipped` : ''
    }.`
  }
  if (job.status === 'failed') {
    return `Graph generation failed for all ${job.failed} selected document${
      job.failed === 1 ? '' : 's'
    }.`
  }
  return 'Generating knowledge graph…'
}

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
  const [status, setStatus] = useState<GraphStatusResponse | null>(null)
  const [forceRebuild, setForceRebuild] = useState(false)
  const [isRequestingRebuild, setIsRequestingRebuild] = useState(false)
  const [rebuildError, setRebuildError] = useState<string | null>(null)
  const wasJobRunningRef = useRef(false)

  const hasActiveFilters = sourceFilter !== 'all' || Boolean(searchQuery)

  useEffect(() => {
    const timer = window.setTimeout(
      () => setSearchQuery(queryInput.trim()),
      250,
    )
    return () => window.clearTimeout(timer)
  }, [queryInput])

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    setError(null)
    const request = hasActiveFilters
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
      .catch((err) => {
        if (cancelled) return
        setGraph(null)
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load the knowledge graph.',
        )
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedDocumentId, sourceFilter, searchQuery, reloadToken, hasActiveFilters])

  const loadStatus = useCallback(async () => {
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
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const job = status?.job ?? null
  const isJobRunning = job?.status === 'running'

  useEffect(() => {
    if (!isJobRunning) return
    const timer = window.setInterval(() => {
      void loadStatus()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [isJobRunning, loadStatus])

  async function handleRebuild(options: {
    documentId?: string
    force?: boolean
  } = {}) {
    if (isRequestingRebuild || isJobRunning) return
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
  }

  const flowNodes = useMemo(
    () => (graph ? layoutNodes(graph.nodes, selectedNodeId) : []),
    [graph, selectedNodeId],
  )
  const flowEdges = useMemo(
    () => (graph ? buildEdges(graph.edges) : []),
    [graph],
  )

  const nodeNames = useMemo(
    () => new Map((graph?.nodes ?? []).map((node) => [node.id, node.name])),
    [graph],
  )

  const selectedNode =
    graph?.nodes.find((node) => node.id === selectedNodeId) ?? null
  const selectedRelationships = selectedNode
    ? (graph?.edges ?? []).filter(
        (edge) =>
          edge.source === selectedNode.id || edge.target === selectedNode.id,
      )
    : []

  const connectedEntities = useMemo(() => {
    if (!selectedNode) return []
    const seen = new Set<string>()
    const result: { id: string; name: string; relations: string[] }[] = []
    for (const edge of selectedRelationships) {
      const otherId =
        edge.source === selectedNode.id ? edge.target : edge.source
      if (otherId === selectedNode.id || seen.has(otherId)) {
        const existing = result.find((item) => item.id === otherId)
        if (existing && !existing.relations.includes(edge.relation)) {
          existing.relations.push(edge.relation)
        }
        continue
      }
      seen.add(otherId)
      result.push({
        id: otherId,
        name: nodeNames.get(otherId) ?? 'Unknown',
        relations: [edge.relation],
      })
    }
    return result
  }, [selectedNode, selectedRelationships, nodeNames])

  const statusDocuments = useMemo<GraphDocumentStatus[]>(
    () => status?.documents ?? [],
    [status],
  )
  const readyDocuments = useMemo(
    () => statusDocuments.filter((doc) => doc.status === 'ready'),
    [statusDocuments],
  )
  const failedGraphDocuments = useMemo(
    () => readyDocuments.filter((doc) => doc.graph_status === 'failed'),
    [readyDocuments],
  )
  const completedGraphCount = readyDocuments.filter(
    (doc) => doc.graph_status === 'completed',
  ).length

  const filterDocuments = useMemo<GraphDocument[]>(() => {
    const base: GraphDocument[] =
      readyDocuments.length > 0
        ? readyDocuments.map((doc) => ({ id: doc.id, filename: doc.filename }))
        : documents
    if (
      !selectedDocumentId ||
      base.some((doc) => doc.id === selectedDocumentId)
    ) {
      return base
    }
    return [{ id: selectedDocumentId, filename: 'Selected document' }, ...base]
  }, [readyDocuments, documents, selectedDocumentId])

  function handleDocumentChange(value: string) {
    setSelectedNodeId(null)
    if (value) {
      setSearchParams({ document: value })
    } else {
      setSearchParams({})
    }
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
    if (!match) return null
    return match.source_type.toUpperCase()
  }

  const rebuildBusy = isRequestingRebuild || isJobRunning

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
                Entities and relationships extracted from your indexed PDFs,
                slides, OCR images, and saved web sources. Every node and edge
                is backed by exact sentences from your documents — nothing is
                generated or invented.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isLoading && graph && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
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
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="size-3.5" />
                  Retry failed ({failedGraphDocuments.length})
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div
              role="group"
              aria-label="Filter by source type"
              className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-800 dark:bg-slate-900"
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
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    sourceFilter === filter.value
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {filter.label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="sr-only sm:not-sr-only">Filter by document</span>
              <select
                aria-label="Filter by document"
                value={selectedDocumentId}
                onChange={(event) => handleDocumentChange(event.target.value)}
                className="max-w-[220px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="">All documents</option>
                {filterDocuments.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.filename}
                  </option>
                ))}
              </select>
            </label>

            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Search entities"
                placeholder="Search entities…"
                maxLength={120}
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-700 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              {queryInput && (
                <button
                  type="button"
                  aria-label="Clear entity search"
                  onClick={() => setQueryInput('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <input
                type="checkbox"
                checked={forceRebuild}
                onChange={(event) => setForceRebuild(event.target.checked)}
                className="size-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-950"
              />
              Force rebuild
            </label>
          </div>

          {rebuildError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{rebuildError}</span>
            </div>
          )}

          {status && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/50">
              {job ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {job.status === 'running' ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Loader2 className="size-3.5 animate-spin" />
                          Generating knowledge graph…{' '}
                          {job.processed}/{job.total}
                          {job.current_document
                            ? ` · ${job.current_document}`
                            : ''}
                        </span>
                      ) : (
                        jobSummary(job)
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{job.succeeded} succeeded</span>
                      <span>{job.failed} failed</span>
                      <span>{job.skipped} skipped</span>
                    </span>
                  </div>
                  {job.status === 'running' && (
                    <div
                      role="progressbar"
                      aria-label="Graph generation progress"
                      aria-valuemin={0}
                      aria-valuemax={job.total}
                      aria-valuenow={job.processed}
                      className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                    >
                      <div
                        className="h-full rounded-full bg-indigo-500 transition-all"
                        style={{
                          width: `${
                            job.total > 0
                              ? Math.min(
                                  100,
                                  Math.round((job.processed / job.total) * 100),
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  )}
                  {job.errors.length > 0 && (
                    <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto">
                      {job.errors.map((item, index) => (
                        <li
                          key={`${item.document_id}-${index}`}
                          className="rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300"
                        >
                          <span className="font-medium">{item.filename}</span>:{' '}
                          {item.error}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  {readyDocuments.length === 0
                    ? 'Upload and index documents to generate a knowledge graph from their actual text.'
                    : `${completedGraphCount} of ${readyDocuments.length} ready document${
                        readyDocuments.length === 1 ? '' : 's'
                      } already have graph data.`}
                </p>
              )}
              {failedGraphDocuments.length > 0 && !isJobRunning && (
                <ul className="mt-2 space-y-1">
                  {failedGraphDocuments.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-2 py-1 text-[11px] dark:bg-slate-900"
                    >
                      <span className="min-w-0 text-slate-600 dark:text-slate-300">
                        <span className="font-medium">{doc.filename}</span>
                        {doc.graph_error ? ` — ${doc.graph_error}` : ''}
                      </span>
                      <button
                        type="button"
                        aria-label={`Retry graph for ${doc.filename}`}
                        disabled={rebuildBusy}
                        onClick={() =>
                          void handleRebuild({
                            documentId: doc.id,
                            force: true,
                          })
                        }
                        className="rounded-md border border-slate-300 px-2 py-0.5 font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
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

      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6 lg:flex-row lg:overflow-hidden">
        <section className="relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800">
          {isLoading && !graph ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-slate-400" />
              <span className="sr-only">Loading knowledge graph</span>
            </div>
          ) : error ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <AlertCircle className="size-6 text-red-500" />
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => setReloadToken((token) => token + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <RefreshCw className="size-3.5" />
                Retry
              </button>
            </div>
          ) : graph && graph.nodes.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <Network className="size-8 text-slate-400" />
              <p className="mt-3 text-sm font-medium">
                {selectedDocumentId
                  ? 'No entities found in this document'
                  : hasActiveFilters
                    ? 'No matching entities'
                    : 'No knowledge graph yet'}
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                {selectedDocumentId
                  ? 'This document did not contain enough extractable entities or relationships. Try another document, generate its graph, or view the full graph.'
                  : hasActiveFilters
                    ? 'No entities matched the current source filter or search query. Try clearing filters or rebuilding the graph.'
                    : 'Generate a graph from your existing documents to extract entities and relationships from their actual text. Already-indexed PDFs, slides, OCR images, and saved web sources are used without re-uploading.'}
              </p>
              {selectedDocumentId ? (
                <button
                  type="button"
                  onClick={() => handleDocumentChange('')}
                  className="mt-4 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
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
                  className="mt-4 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Clear filters
                </button>
              ) : (
                <Link
                  to="/documents"
                  className="mt-4 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Go to documents
                </Link>
              )}
            </div>
          ) : graph ? (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span>{graph.stats.entity_count} entities</span>
                <span>{graph.stats.relationship_count} relationships</span>
                <span>{graph.stats.document_count} documents</span>
                {graph.edges.length === 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    Entities were found, but no supported relation sentences were
                    detected in the text.
                  </span>
                )}
              </div>
              <div className="min-h-0 flex-1">
                <ReactFlow
                  key={`${selectedDocumentId}-${sourceFilter}-${searchQuery}-${graph.nodes.length}`}
                  nodes={flowNodes}
                  edges={flowEdges}
                  nodeTypes={nodeTypes}
                  onNodeClick={(_event, node) => setSelectedNodeId(node.id)}
                  onPaneClick={() => setSelectedNodeId(null)}
                  fitView
                  fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
                  minZoom={0.2}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background />
                  <Controls showInteractive={false} />
                  <MiniMap pannable zoomable />
                </ReactFlow>
              </div>
            </>
          ) : null}
        </section>

        {graph && (
          <aside className="w-full shrink-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:w-80 lg:overflow-y-auto">
            {selectedNode ? (
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-base font-semibold tracking-tight">
                      {selectedNode.name}
                    </h3>
                    <p className="mt-0.5 text-[11px] uppercase tracking-wide text-slate-400">
                      {selectedNode.entity_type} · {selectedNode.mention_count}{' '}
                      {selectedNode.mention_count === 1
                        ? 'mention'
                        : 'mentions'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    aria-label="Close node details"
                    className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <section className="mt-4">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Source documents
                  </h4>
                  <ul className="mt-1.5 space-y-1">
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
                            <span className="ml-1.5 text-[10px] uppercase tracking-wide text-slate-400">
                              · {sourceType}
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>

                {connectedEntities.length > 0 && (
                  <section className="mt-5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Connected entities ({connectedEntities.length})
                    </h4>
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {connectedEntities.map((entity) => (
                        <li key={entity.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(entity.id)}
                            title={`Relations: ${entity.relations.join(', ')}`}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:text-indigo-400"
                          >
                            {entity.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="mt-5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Relationships ({selectedRelationships.length})
                  </h4>
                  {selectedRelationships.length === 0 ? (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      No relationships involving this entity were extracted from
                      the document text.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-3">
                      {selectedRelationships.map((edge) => {
                        const outgoing = edge.source === selectedNode.id
                        const otherId = outgoing ? edge.target : edge.source
                        const otherName = nodeNames.get(otherId) ?? 'Unknown'
                        return (
                          <li
                            key={edge.id}
                            className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                          >
                            <p className="flex flex-wrap items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                              <span>
                                {outgoing ? selectedNode.name : otherName}
                              </span>
                              <ArrowRight className="size-3 shrink-0 text-slate-400" />
                              <span className="text-indigo-600 dark:text-indigo-400">
                                {edge.relation}
                              </span>
                              <ArrowRight className="size-3 shrink-0 text-slate-400" />
                              <span>
                                {outgoing ? otherName : selectedNode.name}
                              </span>
                            </p>
                            <ul className="mt-2 space-y-2">
                              {edge.evidence.map((evidence, index) => {
                                const kind = evidenceKind(evidence)
                                return (
                                  <li
                                    key={`${edge.id}-${evidence.document_id}-${evidence.chunk_index}-${index}`}
                                    className="rounded-md bg-slate-50 p-2 dark:bg-slate-950/60"
                                  >
                                    <blockquote className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                      “{evidence.sentence}”
                                    </blockquote>
                                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                      <Link
                                        to={evidenceLink(evidence)}
                                        className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                                      >
                                        {evidence.document_name}
                                      </Link>
                                      {kind && <span>· {kind}</span>}
                                      {evidence.slide != null ? (
                                        <span>· Slide {evidence.slide}</span>
                                      ) : evidence.page != null ? (
                                        <span>· Page {evidence.page}</span>
                                      ) : null}
                                      <span>
                                        · Chunk {evidence.chunk_index + 1}
                                      </span>
                                      {evidence.source_url && (
                                        <a
                                          href={evidence.source_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-0.5 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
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
                              <p className="mt-1.5 text-[11px] text-slate-400">
                                Showing {edge.evidence.length} of{' '}
                                {edge.evidence_count} supporting excerpts.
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
              <div>
                <h3 className="text-sm font-medium">Inspect a node</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Click any node in the graph to see its connected entities, all
                  supporting relationships, exact sentences, and links to the
                  source document viewer at the cited page, slide, or chunk.
                </p>
                <p className="mt-3 text-[11px] text-slate-400 dark:text-slate-500">
                  Relationships are extracted with deterministic text patterns
                  from your documents. Only sentences that match a supported
                  pattern are shown — nothing is generated or inferred.
                </p>
                {graph.nodes.length > 0 && (
                  <ul className="mt-4 space-y-1">
                    {graph.nodes.slice(0, 12).map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(node.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <span className="truncate">{node.name}</span>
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
