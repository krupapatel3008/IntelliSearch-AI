import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  type NodeTypes,
  type OnNodesChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Maximize2,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'

import {
  memo,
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
  GraphViewNode,
  GraphViewNodeKind,
  KnowledgeGraph,
} from '../types/graph'

import {
  isImageFileType,
  isPptFileType,
} from '../utils/files'
import {
  applyDraggedPosition,
  layoutKnowledgeGraph,
  nodeDimensions,
  type LayoutPosition,
} from '../utils/knowledgeGraphLayout'
import {
  buildKnowledgeGraphView,
  connectedNodeIds,
  DEFAULT_SHOW_DOCUMENTS,
  DEFAULT_VISIBLE_ENTITY_COUNT,
  EMPTY_GRAPH_VIEW,
} from '../utils/knowledgeGraphView'

type VisualNodeData = {
  label: string
  kind: GraphViewNodeKind
  entityType: string
  connectionCount: number
  highlighted: boolean
  dimmed: boolean
}

type VisualFlowNode = FlowNode<VisualNodeData, GraphViewNodeKind>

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

const MAX_MINIMAP_NODES = 500
const MIN_GRAPH_ZOOM = 0.05
const MAX_GRAPH_ZOOM = 2
const FIT_VIEW_OPTIONS = { padding: 0.24, minZoom: MIN_GRAPH_ZOOM, maxZoom: 1.25 }

const ENTITY_TYPE_COLORS: Record<string, string> = {
  person: '#3b82f6',
  organization: '#8b5cf6',
  location: '#10b981',
  technology: '#f59e0b',
  concept: '#06b6d4',
  acronym: '#0ea5e9',
  date: '#f43f5e',
}

const TYPE_STYLES: Record<string, string> = {
  person: 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950',
  organization:
    'border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950',
  location:
    'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950',
  technology:
    'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950',
  concept: 'border-cyan-300 bg-cyan-50 dark:border-cyan-800 dark:bg-cyan-950',
  acronym:
    'border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950',
  date: 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950',
}

function nodeFrame(selected: boolean, data: VisualNodeData, shape: string) {
  const emphasis = data.dimmed
    ? 'opacity-30 saturate-50'
    : selected
      ? 'z-10 scale-105 shadow-2xl ring-4 ring-indigo-500/50'
      : data.highlighted
        ? 'z-10 shadow-xl ring-4 ring-indigo-400/40'
        : 'shadow-lg'
  return `flex h-full w-full flex-col items-center justify-center border-2 px-2 text-center ${shape} ${emphasis}`
}

const EntityNode = memo(function EntityNode({
  data,
  selected,
}: NodeProps<VisualFlowNode>) {
  const style =
    TYPE_STYLES[data.entityType.toLowerCase()] ??
    'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
  return (
    <div className={`${nodeFrame(selected, data, 'rounded-full')} ${style}`}>
      <Handle type="target" position={Position.Left} className="!size-2 !border-2 !border-white !bg-indigo-500" />
      <span
        className="mb-1 size-2.5 rounded-full"
        style={{
          backgroundColor:
            ENTITY_TYPE_COLORS[data.entityType.toLowerCase()] ?? '#64748b',
        }}
      />
      <div className="line-clamp-3 max-w-full break-words text-[11px] font-bold leading-snug text-slate-900 dark:text-white">
        {data.label}
      </div>
      <span className="mt-1 max-w-full truncate rounded-full bg-white/70 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-slate-600 dark:bg-slate-950/50 dark:text-slate-300">
        {data.entityType}
      </span>
      {data.connectionCount > 0 && (
        <span className="mt-0.5 text-[8px] text-slate-500 dark:text-slate-400">
          {data.connectionCount} connection{data.connectionCount === 1 ? '' : 's'}
        </span>
      )}
      <Handle type="source" position={Position.Right} className="!size-2 !border-2 !border-white !bg-indigo-500" />
    </div>
  )
})

const DocumentNode = memo(function DocumentNode({
  data,
  selected,
}: NodeProps<VisualFlowNode>) {
  return (
    <div
      className={`${nodeFrame(selected, data, 'rounded-xl')} border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950`}
    >
      <Handle type="target" position={Position.Left} className="!size-2 !border-2 !border-white !bg-emerald-500" />
      <FileText className="mb-1 size-3.5 text-emerald-600 dark:text-emerald-300" />
      <div className="line-clamp-2 max-w-full break-words text-[11px] font-bold leading-snug text-slate-900 dark:text-white">
        {data.label}
      </div>
      <span className="mt-1 text-[8px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
        Document
      </span>
      <Handle type="source" position={Position.Right} className="!size-2 !border-2 !border-white !bg-emerald-500" />
    </div>
  )
})

const nodeTypes: NodeTypes = {
  document: DocumentNode,
  entity: EntityNode,
}

function evidenceLink(evidence: GraphEvidence): string {
  return `/documents/${encodeURIComponent(evidence.document_id)}?chunk=${evidence.chunk_index}`
}

function evidenceKind(evidence: GraphEvidence): string | null {
  const sourceType = evidence.source_type
  const fileType = evidence.file_type
  if (sourceType === 'web' || fileType === 'web') return 'Web source'
  if (isImageFileType(fileType)) return 'Image OCR'
  if (isPptFileType(fileType) || evidence.slide != null || sourceType === 'ppt') {
    return 'PPT/PPTX'
  }
  if (fileType === 'pdf' || sourceType === 'pdf') return 'PDF'
  return null
}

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
  if (job.status === 'cancelled') {
    return 'Graph generation was cancelled.'
  }
  return 'Generating knowledge graph…'
}

function EvidenceQuote({ evidence }: { evidence: GraphEvidence }) {
  const kind = evidenceKind(evidence)
  return (
    <div className="rounded-md bg-slate-50 p-2 dark:bg-slate-950">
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
          <span>· Slide {evidence.slide}</span>
        ) : evidence.page != null ? (
          <span>· Page {evidence.page}</span>
        ) : null}
        <span>· Chunk {evidence.chunk_index + 1}</span>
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
    </div>
  )
}

const GraphCanvas = memo(function GraphCanvas({
  nodes,
  edges,
  nodeScalePercent,
  onNodeScalePercent,
  onResetLayout,
  onNodeClick,
  onPaneClick,
  onNodesChange,
  showHiddenMessage,
  onClearFilters,
  entityTypes,
  visibleEntityCount,
  totalEntityCount,
  onShowMore,
}: {
  nodes: VisualFlowNode[]
  edges: FlowEdge[]
  nodeScalePercent: number
  onNodeScalePercent: (value: number) => void
  onResetLayout: () => void
  onNodeClick: (nodeId: string) => void
  onPaneClick: () => void
  onNodesChange: OnNodesChange<VisualFlowNode>
  showHiddenMessage: boolean
  onClearFilters: () => void
  entityTypes: string[]
  visibleEntityCount: number
  totalEntityCount: number
  onShowMore: () => void
}) {
  return (
    <ReactFlowProvider>
      <GraphCanvasSurface
        nodes={nodes}
        edges={edges}
        nodeScalePercent={nodeScalePercent}
        onNodeScalePercent={onNodeScalePercent}
        onResetLayout={onResetLayout}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onNodesChange={onNodesChange}
        showHiddenMessage={showHiddenMessage}
        onClearFilters={onClearFilters}
        entityTypes={entityTypes}
        visibleEntityCount={visibleEntityCount}
        totalEntityCount={totalEntityCount}
        onShowMore={onShowMore}
      />
    </ReactFlowProvider>
  )
})

const GraphCanvasSurface = memo(function GraphCanvasSurface({
  nodes,
  edges,
  nodeScalePercent,
  onNodeScalePercent,
  onResetLayout,
  onNodeClick,
  onPaneClick,
  onNodesChange,
  showHiddenMessage,
  onClearFilters,
  entityTypes,
  visibleEntityCount,
  totalEntityCount,
  onShowMore,
}: {
  nodes: VisualFlowNode[]
  edges: FlowEdge[]
  nodeScalePercent: number
  onNodeScalePercent: (value: number) => void
  onResetLayout: () => void
  onNodeClick: (nodeId: string) => void
  onPaneClick: () => void
  onNodesChange: OnNodesChange<VisualFlowNode>
  showHiddenMessage: boolean
  onClearFilters: () => void
  entityTypes: string[]
  visibleEntityCount: number
  totalEntityCount: number
  onShowMore: () => void
}) {
  const { fitView, zoomTo } = useReactFlow()
  const [zoomPercent, setZoomPercent] = useState(100)
  const canvasRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return

    let width = canvas.clientWidth
    let height = canvas.clientHeight
    let animationFrame = 0
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || (entry.contentRect.width === width && entry.contentRect.height === height)) {
        return
      }
      width = entry.contentRect.width
      height = entry.contentRect.height
      window.cancelAnimationFrame(animationFrame)
      animationFrame = window.requestAnimationFrame(() => {
        void fitView(FIT_VIEW_OPTIONS)
      })
    })
    observer.observe(canvas)

    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(animationFrame)
    }
  }, [fitView])

  function handleZoom(value: number) {
    const next = Math.min(MAX_GRAPH_ZOOM * 100, Math.max(MIN_GRAPH_ZOOM * 100, value))
    setZoomPercent(next)
    void zoomTo(next / 100)
  }

  function handleReset() {
    setZoomPercent(100)
    onResetLayout()
    void zoomTo(1)
  }

  return (
    <div ref={canvasRef} className="relative min-h-0 flex-1">
      <div className="absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col gap-2 rounded-xl border border-slate-200 bg-white/95 p-2.5 text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200">
        <label className="flex items-center gap-2 text-[11px]">
          <span className="w-10 shrink-0 font-medium">Zoom</span>
          <input
            type="range"
            min={MIN_GRAPH_ZOOM * 100}
            max={MAX_GRAPH_ZOOM * 100}
            step={1}
            value={zoomPercent}
            aria-label="Zoom"
            aria-valuemin={25}
            aria-valuemax={200}
            aria-valuenow={zoomPercent}
            onChange={(event) => handleZoom(Number(event.target.value))}
            className="w-24 accent-indigo-600 sm:w-32"
          />
          <span className="w-10 text-right tabular-nums">{zoomPercent}%</span>
        </label>
        <label className="flex items-center gap-2 text-[11px]">
          <span className="w-10 shrink-0 font-medium">Size</span>
          <input
            type="range"
            min={70}
            max={160}
            step={1}
            value={nodeScalePercent}
            aria-label="Node size"
            aria-valuemin={70}
            aria-valuemax={160}
            aria-valuenow={nodeScalePercent}
            onChange={(event) => onNodeScalePercent(Number(event.target.value))}
            className="w-24 accent-indigo-600 sm:w-32"
          />
          <span className="w-10 text-right tabular-nums">{nodeScalePercent}%</span>
        </label>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              void fitView({
                padding: 0.24,
                duration: 200,
                minZoom: MIN_GRAPH_ZOOM,
                maxZoom: 1.25,
              })
            }}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <Maximize2 className="size-3" />
            Fit to screen
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <RotateCcw className="size-3" />
            Reset graph view
          </button>
        </div>
      </div>

      <div className="absolute right-3 top-3 z-10 max-w-[min(15rem,calc(100%-1.5rem))] rounded-xl border border-slate-200 bg-white/95 p-2.5 text-[10px] shadow-sm dark:border-slate-700 dark:bg-slate-900/95">
        <p className="mb-1 font-semibold text-slate-600 dark:text-slate-300">
          Entity types
        </p>
        <div className="flex flex-wrap gap-x-2 gap-y-1">
          {entityTypes.map((type) => (
            <span key={type} className="inline-flex items-center gap-1">
              <span
                className="size-2 rounded-full"
                style={{
                  backgroundColor:
                    ENTITY_TYPE_COLORS[type.toLowerCase()] ?? '#64748b',
                }}
              />
              {type}
            </span>
          ))}
        </div>
        <p className="mt-2 inline-flex items-center gap-1 text-slate-500">
          <ArrowRight className="size-3 text-violet-500" />
          Labeled relationship · evidence in inspector
        </p>
        <p className="mt-1 inline-flex items-center gap-1 text-slate-500">
          <span className="w-5 border-t-2 border-emerald-500" />
          Document mentions entity
        </p>
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-200 pt-2 dark:border-slate-700">
          <span className="text-slate-500">
            Showing {visibleEntityCount} of {totalEntityCount} entities
          </span>
          {visibleEntityCount < totalEntityCount && (
            <button
              type="button"
              onClick={onShowMore}
              className="shrink-0 font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Show 40 more
            </button>
          )}
        </div>
      </div>

      {showHiddenMessage && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/70 p-6 text-center dark:bg-slate-950/70">
          <p className="text-sm font-semibold">No entities match these filters</p>
          <p className="mt-1 max-w-xs text-xs text-slate-500">
            Clear the entity or relationship filter to restore the graph.
          </p>
          <button
            type="button"
            onClick={onClearFilters}
            className="mt-3 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700"
          >
            Clear graph filters
          </button>
        </div>
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onlyRenderVisibleElements={nodes.length > DEFAULT_VISIBLE_ENTITY_COUNT}
        nodeTypes={nodeTypes}
        onNodeClick={(_event, node) => onNodeClick(node.id)}
        onPaneClick={onPaneClick}
        onNodesChange={onNodesChange}
        onMove={(_event, viewport) => {
          setZoomPercent(
            Math.min(
              MAX_GRAPH_ZOOM * 100,
              Math.max(MIN_GRAPH_ZOOM * 100, Math.round(viewport.zoom * 100)),
            ),
          )
        }}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={MIN_GRAPH_ZOOM}
        maxZoom={MAX_GRAPH_ZOOM}
        nodesDraggable
        nodesConnectable={false}
        elementsSelectable
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1.2}
          color="#94a3b8"
        />
        {nodes.length <= MAX_MINIMAP_NODES ? (
          <MiniMap
            pannable
            zoomable
            nodeStrokeWidth={3}
            position="bottom-right"
            className="!rounded-lg !border !border-slate-200 dark:!border-slate-700"
            nodeColor={(node) => {
              if (node.type === 'document') return '#10b981'
              const nodeData = node.data as VisualNodeData
              return (
                ENTITY_TYPE_COLORS[nodeData.entityType.toLowerCase()] ??
                '#64748b'
              )
            }}
          />
        ) : (
          <div
            role="status"
            className="absolute bottom-3 right-3 z-10 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[10px] text-slate-500 dark:border-slate-700 dark:bg-slate-900/90"
          >
            Minimap hidden for large graph
          </div>
        )}
      </ReactFlow>
    </div>
  )
})

export function KnowledgeGraphPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedDocumentId = searchParams.get('document') ?? ''

  const [graph, setGraph] = useState<KnowledgeGraph | null>(null)
  const [documents, setDocuments] = useState<GraphDocument[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [sourceFilter, setSourceFilter] = useState<GraphSourceTypeFilter>('all')
  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [status, setStatus] = useState<GraphStatusResponse | null>(null)
  const [forceRebuild, setForceRebuild] = useState(false)
  const [isRequestingRebuild, setIsRequestingRebuild] = useState(false)
  const [rebuildError, setRebuildError] = useState<string | null>(null)
  const [showDocuments, setShowDocuments] = useState(
    DEFAULT_SHOW_DOCUMENTS,
  )
  const [entityTypeFilter, setEntityTypeFilter] = useState('all')
  const [relationshipTypeFilter, setRelationshipTypeFilter] = useState('all')
  const [visibleEntityCount, setVisibleEntityCount] = useState(
    DEFAULT_VISIBLE_ENTITY_COUNT,
  )
  const [nodeScalePercent, setNodeScalePercent] = useState(100)
  const [layoutVersion, setLayoutVersion] = useState(0)
  const [dragPositions, setDragPositions] = useState<Map<
    string,
    LayoutPosition
  > | null>(null)

  const wasJobRunningRef = useRef(false)
  const statusRequestRef = useRef<Promise<GraphStatusResponse | null> | null>(
    null,
  )
  const pinnedRef = useRef<Map<string, LayoutPosition>>(new Map())

  const hasActiveFilters =
    Boolean(selectedDocumentId) ||
    sourceFilter !== 'all' ||
    Boolean(searchQuery)

  const job = status?.job ?? null
  const hasEligibleDocuments =
    status?.documents.some((document) => document.status === 'ready') ?? false
  const isJobRunning =
    job?.status === 'running' && hasEligibleDocuments
  const displayedJob = hasEligibleDocuments ? job : null
  const rebuildBusy = isRequestingRebuild || isJobRunning

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(queryInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  useEffect(() => {
    setVisibleEntityCount(DEFAULT_VISIBLE_ENTITY_COUNT)
  }, [selectedDocumentId, sourceFilter, searchQuery, reloadToken])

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
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedDocumentId, sourceFilter, searchQuery, reloadToken, hasActiveFilters])

  const loadStatus = useCallback(async () => {
    if (statusRequestRef.current) return statusRequestRef.current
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
        setStatus((current) =>
          current ? { ...current, job: null } : null,
        )
        wasJobRunningRef.current = false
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
    return () => window.clearInterval(timer)
  }, [isJobRunning, loadStatus])

  const handleRebuild = useCallback(
    async (
      options: { documentId?: string; force?: boolean } = {},
    ) => {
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
    },
    [isRequestingRebuild, isJobRunning, forceRebuild, loadStatus],
  )

  const visibleView = useMemo(
    () =>
      graph
        ? buildKnowledgeGraphView(graph, {
            includeDocuments: showDocuments,
            entityType: entityTypeFilter,
            relationshipType: relationshipTypeFilter,
            visibleEntityCount,
          })
        : EMPTY_GRAPH_VIEW,
    [
      graph,
      showDocuments,
      entityTypeFilter,
      relationshipTypeFilter,
      visibleEntityCount,
    ],
  )
  const layoutNodes = useMemo(
    () =>
      visibleView.nodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        connectionCount:
          node.data.kind === 'entity' ? node.data.connectionCount : 0,
      })),
    [visibleView],
  )
  const viewNodeById = useMemo(
    () => new Map(visibleView.nodes.map((node) => [node.id, node])),
    [visibleView],
  )
  const entityById = useMemo(
    () => new Map((graph?.nodes ?? []).map((node) => [node.id, node])),
    [graph],
  )
  useEffect(() => {
    if (selectedNodeId && !viewNodeById.has(selectedNodeId)) {
      setSelectedNodeId(null)
    }
  }, [selectedNodeId, viewNodeById])

  const nodeScale = nodeScalePercent / 100
  const layout = useMemo(
    () =>
      layoutKnowledgeGraph(layoutNodes, visibleView.edges, {
        nodeSize: Math.round(124 * nodeScale),
        pinned: pinnedRef.current,
      }),
    [layoutNodes, visibleView.edges, nodeScale, layoutVersion],
  )
  const positions = useMemo(() => {
    const current = new Map(layout)
    for (const [nodeId, position] of dragPositions ?? []) {
      if (current.has(nodeId)) current.set(nodeId, position)
    }
    return current
  }, [layout, dragPositions])
  const highlightedIds = useMemo(
    () => connectedNodeIds(visibleView, selectedNodeId),
    [visibleView, selectedNodeId],
  )

  const flowNodes = useMemo<VisualFlowNode[]>(() => {
    const hasSelection = Boolean(selectedNodeId)
    return visibleView.nodes.map((node) => {
      const connectionCount =
        node.data.kind === 'entity' ? node.data.connectionCount : 0
      const size = nodeDimensions(node.kind, nodeScale, connectionCount)
      const position = positions.get(node.id) ?? { x: 0, y: 0 }
      const highlighted = hasSelection && highlightedIds.has(node.id)
      const entityType =
        node.data.kind === 'entity' ? node.data.entityType : node.kind
      return {
        id: node.id,
        type: node.kind,
        position,
        data: {
          label: node.label,
          kind: node.kind,
          entityType,
          connectionCount,
          highlighted,
          dimmed: hasSelection && !highlighted,
        },
        selected: node.id === selectedNodeId,
        width: size.width,
        height: size.height,
        style: { width: size.width, height: size.height },
      }
    })
  }, [
    visibleView.nodes,
    positions,
    nodeScale,
    selectedNodeId,
    highlightedIds,
  ])

  const flowEdges = useMemo<FlowEdge[]>(() => {
    const hasSelection = Boolean(selectedNodeId)
    return visibleView.edges.map((edge) => {
      const touches =
        edge.source === selectedNodeId || edge.target === selectedNodeId
      const dimmed = hasSelection && !touches
      const color =
        edge.kind === 'mentions'
          ? '#10b981'
          : edge.kind === 'relation'
            ? '#8b5cf6'
            : '#64748b'
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'bezier',
        label: edge.relation,
        labelStyle: { fill: dimmed ? '#94a3b8' : color, fontSize: 10 },
        labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 },
        animated: touches,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: dimmed ? '#cbd5e1' : color,
        },
        style: {
          stroke: dimmed ? '#cbd5e1' : color,
          strokeWidth: touches ? 3 : 2,
          opacity: dimmed ? 0.16 : 0.95,
        },
      }
    })
  }, [visibleView.edges, selectedNodeId])

  const handleNodesChange = useCallback<OnNodesChange<VisualFlowNode>>(
    (changes) => {
      setDragPositions((current) => {
        let next = current ?? layout
        let pins = pinnedRef.current
        let changed = false
        for (const change of changes) {
          if (change.type === 'position' && change.position) {
            next = applyDraggedPosition(next, change.id, change.position)
            pins = applyDraggedPosition(pins, change.id, change.position)
            changed = true
          }
        }
        if (!changed) return current
        pinnedRef.current = pins
        return next
      })
    },
    [layout],
  )

  const handleNodeScale = useCallback((value: number) => {
    const next = Math.min(160, Math.max(70, value))
    setDragPositions(null)
    setNodeScalePercent(next)
  }, [])

  const handleResetLayout = useCallback(() => {
    pinnedRef.current = new Map()
    setDragPositions(null)
    setNodeScalePercent(100)
    setLayoutVersion((version) => version + 1)
  }, [])

  const clearGraphFilters = useCallback(() => {
    setDragPositions(null)
    setEntityTypeFilter('all')
    setRelationshipTypeFilter('all')
  }, [])

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null)
  }, [])

  const selectGraphNode = useCallback((nodeId: string) => {
    if (nodeId.startsWith('document:')) setShowDocuments(true)
    setSelectedNodeId(nodeId)
  }, [])

  const nodeNames = useMemo(
    () => new Map((graph?.nodes ?? []).map((node) => [node.id, node.name])),
    [graph],
  )

  const selectedViewNode = selectedNodeId
    ? (viewNodeById.get(selectedNodeId) ?? null)
    : null
  const selectedNodeData = selectedViewNode?.data
  const selectedEntity =
    selectedNodeData?.kind === 'entity'
      ? (entityById.get(selectedNodeData.entityId) ?? null)
      : null

  const selectedRelationships = useMemo(
    () =>
      selectedEntity
        ? (graph?.edges ?? []).filter(
            (edge) =>
              edge.source === selectedEntity.id ||
              edge.target === selectedEntity.id,
          )
        : [],
    [graph, selectedEntity],
  )

  const connectedEntities = useMemo(() => {
    if (!selectedEntity) return []
    const seen = new Map<
      string,
      { id: string; name: string; relations: string[] }
    >()
    for (const edge of selectedRelationships) {
      const otherId =
        edge.source === selectedEntity.id ? edge.target : edge.source
      if (otherId === selectedEntity.id) continue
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
  }, [selectedEntity, selectedRelationships, nodeNames])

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
  const completedGraphCount = useMemo(
    () =>
      readyDocuments.filter((doc) => doc.graph_status === 'completed').length,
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
    return [{ id: selectedDocumentId, filename: 'Selected document' }, ...base]
  }, [readyDocuments, documents, selectedDocumentId])

  const entityTypes = useMemo(
    () =>
      [...new Set((graph?.nodes ?? []).map((node) => node.entity_type))].sort(
        (left, right) => left.localeCompare(right),
      ),
    [graph],
  )
  const relationshipTypes = useMemo(
    () =>
      [...new Set((graph?.edges ?? []).map((edge) => edge.relation))].sort(
        (left, right) => left.localeCompare(right),
      ),
    [graph],
  )
  const totalEntityCount = useMemo(
    () =>
      (graph?.nodes ?? []).filter(
        (node) =>
          entityTypeFilter === 'all' ||
          node.entity_type.toLowerCase() === entityTypeFilter.toLowerCase(),
      ).length,
    [graph, entityTypeFilter],
  )
  const visibleEntityTypes = useMemo(
    () =>
      [
        ...new Set(
          visibleView.nodes.flatMap((node) =>
            node.data.kind === 'entity' ? [node.data.entityType] : [],
          ),
        ),
      ].sort((left, right) => left.localeCompare(right)),
    [visibleView],
  )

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

  const noVisibleEntities =
    graph !== null &&
    graph.nodes.length > 0 &&
    !visibleView.nodes.some((node) => node.kind === 'entity')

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
                Explore connected entities and their source-backed relationships.
                Documents are optional; evidence stays available in the inspector.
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

            <div
              role="group"
              aria-label="Graph filters"
              className="flex flex-wrap items-center gap-2"
            >
              <select
                aria-label="Filter by entity type"
                value={entityTypeFilter}
                onChange={(event) => {
                  setEntityTypeFilter(event.target.value)
                  setSelectedNodeId(null)
                }}
                className="max-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="all">All entity types</option>
                {entityTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by relationship type"
                value={relationshipTypeFilter}
                onChange={(event) => {
                  setRelationshipTypeFilter(event.target.value)
                  setSelectedNodeId(null)
                }}
                className="max-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="all">All relationship types</option>
                {relationshipTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-500">
                <input
                  type="checkbox"
                  checked={showDocuments}
                  onChange={(event) => {
                    setShowDocuments(event.target.checked)
                    setSelectedNodeId(null)
                  }}
                  className="size-3.5 accent-indigo-600"
                />
                Show source documents
              </label>
            </div>

            <select
              aria-label="Filter by document"
              value={selectedDocumentId}
              onChange={(event) => handleDocumentChange(event.target.value)}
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
                onChange={(event) => setQueryInput(event.target.value)}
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

            {(entityTypeFilter !== 'all' ||
              relationshipTypeFilter !== 'all') && (
              <button
                type="button"
                onClick={clearGraphFilters}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Clear graph filters
              </button>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-500">
              <input
                type="checkbox"
                checked={forceRebuild}
                onChange={(event) => setForceRebuild(event.target.checked)}
                className="size-3.5 accent-indigo-600"
              />
              Force rebuild
            </label>
          </div>

          {rebuildError && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mr-2 inline size-3.5" />
              {rebuildError}
            </div>
          )}

          {status && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              {displayedJob ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {displayedJob.status === 'running' ? (
                        <>
                          <Loader2 className="mr-1 inline size-3.5 animate-spin" />
                          Generating graph: {displayedJob.processed}/{displayedJob.total}
                          {displayedJob.current_document
                            ? ` · ${displayedJob.current_document}`
                            : ''}
                          {displayedJob.total_batches > 0
                            ? ` · batch ${displayedJob.current_batch}/${displayedJob.total_batches}`
                            : ''}
                        </>
                      ) : (
                        jobSummary(displayedJob)
                      )}
                    </span>
                    <span className="text-slate-500">
                      {displayedJob.succeeded} succeeded · {displayedJob.failed} failed ·{' '}
                      {displayedJob.skipped} skipped
                    </span>
                  </div>
                  {displayedJob.status === 'running' && (
                    <div
                      role="progressbar"
                      aria-label="Graph generation progress"
                      aria-valuemin={0}
                      aria-valuemax={displayedJob.total}
                      aria-valuenow={displayedJob.processed}
                      className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                    >
                      <div
                        className="h-full rounded-full bg-indigo-500 transition-all"
                        style={{
                          width: `${
                            displayedJob.total
                              ? Math.min(100, (displayedJob.processed / displayedJob.total) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  )}
                  {displayedJob.errors.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {displayedJob.errors.map((item, index) => (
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

      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6 lg:flex-row lg:overflow-hidden">
        <section className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50 to-indigo-50/50 shadow-sm dark:border-slate-800 dark:from-slate-900 dark:via-slate-950 dark:to-indigo-950/20">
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
                Unable to load the knowledge graph. Please check your backend
                connection and try again.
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
              <div className="grid grid-cols-3 gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/90">
                <div
                  role="group"
                  aria-label={`${graph.stats.entity_count} entities`}
                  className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2 dark:border-indigo-900/50 dark:bg-indigo-950/30"
                >
                  <p className="text-lg font-bold text-indigo-700 dark:text-indigo-300">
                    {graph.stats.entity_count}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Entities
                  </p>
                </div>
                <div
                  role="group"
                  aria-label={`${graph.stats.relationship_count} relationships`}
                  className="rounded-xl border border-violet-100 bg-violet-50/70 px-3 py-2 dark:border-violet-900/50 dark:bg-violet-950/30"
                >
                  <p className="text-lg font-bold text-violet-700 dark:text-violet-300">
                    {graph.stats.relationship_count}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Relationships
                  </p>
                </div>
                <div
                  role="group"
                  aria-label={`${graph.stats.document_count} documents`}
                  className="rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2 dark:border-emerald-900/50 dark:bg-emerald-950/30"
                >
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {graph.stats.document_count}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Documents
                  </p>
                </div>
              </div>
              <GraphCanvas
                nodes={flowNodes}
                edges={flowEdges}
                nodeScalePercent={nodeScalePercent}
                onNodeScalePercent={handleNodeScale}
                onResetLayout={handleResetLayout}
                onNodeClick={selectGraphNode}
                onPaneClick={handlePaneClick}
                onNodesChange={handleNodesChange}
                showHiddenMessage={noVisibleEntities}
                onClearFilters={clearGraphFilters}
                entityTypes={visibleEntityTypes}
                visibleEntityCount={visibleView.nodes.filter(
                  (node) => node.kind === 'entity',
                ).length}
                totalEntityCount={totalEntityCount}
                onShowMore={() =>
                  setVisibleEntityCount(
                    (count) => count + DEFAULT_VISIBLE_ENTITY_COUNT,
                  )
                }
              />
            </>
          ) : null}
        </section>

        {graph && (
          <aside
            aria-label="Graph inspector"
            className="w-full shrink-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:w-80 lg:overflow-y-auto"
          >
            {selectedEntity ? (
              <EntityInspector
                entity={selectedEntity}
                relationships={selectedRelationships}
                connectedEntities={connectedEntities}
                nodeNames={nodeNames}
                documentName={documentName}
                documentSourceType={documentSourceType}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={selectGraphNode}
              />
            ) : selectedViewNode?.data.kind === 'document' ? (
              <DocumentInspector
                node={selectedViewNode}
                graph={graph}
                sourceLabel={documentSourceType(selectedViewNode.data.documentId)}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={selectGraphNode}
              />
            ) : (
              <div>
                <h3 className="text-sm font-semibold">Explore the graph</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Select an entity to inspect its relationships and supporting
                  source evidence.
                </p>
                <p className="mt-3 text-[11px] text-slate-400">
                  Relationship direction is preserved. Drag an entity to pin
                  it; source documents can be shown from the graph filters.
                </p>
                {visibleView.nodes.some((node) => node.kind === 'entity') && (
                  <ul className="mt-4 space-y-1">
                    {visibleView.nodes
                      .filter(
                        (node): node is GraphViewNode & {
                          data: Extract<GraphViewNode['data'], { kind: 'entity' }>
                        } => node.data.kind === 'entity',
                      )
                      .slice(0, 15)
                      .map((node) => (
                        <li key={node.id}>
                          <button
                            type="button"
                            onClick={() => selectGraphNode(node.id)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <span className="truncate">{node.data.name}</span>
                            <span className="shrink-0 text-[10px] uppercase text-slate-400">
                              {node.data.entityType}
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

function InspectorHeader({
  title,
  meta,
  onClose,
}: {
  title: string
  meta: string
  onClose: () => void
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="break-words text-base font-semibold">{title}</h3>
        <p className="mt-1 text-[11px] uppercase text-slate-400">{meta}</p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close node details"
        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}

function EntityInspector({
  entity,
  relationships,
  connectedEntities,
  nodeNames,
  documentName,
  documentSourceType,
  onClose,
  onSelectNode,
}: {
  entity: GraphNode
  relationships: GraphEdge[]
  connectedEntities: { id: string; name: string; relations: string[] }[]
  nodeNames: Map<string, string>
  documentName: (documentId: string) => string
  documentSourceType: (documentId: string) => string | null
  onClose: () => void
  onSelectNode: (nodeId: string) => void
}) {
  return (
    <div>
      <InspectorHeader
        title={entity.name}
        meta={`${entity.entity_type} · ${entity.mention_count} mentions`}
        onClose={onClose}
      />
      <section className="mt-5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Source documents
        </h4>
        <ul className="mt-2 space-y-2">
          {entity.document_ids.map((docId) => {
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
                <button
                  type="button"
                  onClick={() => onSelectNode(`document:${docId}`)}
                  className="ml-2 text-[10px] font-medium text-emerald-700 hover:underline dark:text-emerald-300"
                >
                  Show document node
                </button>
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
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {connectedEntities.map((connected) => (
              <li key={connected.id}>
                <button
                  type="button"
                  onClick={() => onSelectNode(connected.id)}
                  title={`Relations: ${connected.relations.join(', ')}`}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {connected.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="mt-5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Relationships ({relationships.length})
        </h4>
        {relationships.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No relationships involving this entity were extracted from the
            document text.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {relationships.map((edge) => {
              const outgoing = edge.source === entity.id
              const otherId = outgoing ? edge.target : edge.source
              const otherName = nodeNames.get(otherId) ?? 'Unknown'
              return (
                <li
                  key={edge.id}
                  className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                >
                  <p className="flex flex-wrap items-center gap-1 text-xs font-medium">
                    <span>{outgoing ? entity.name : otherName}</span>
                    <ArrowRight className="size-3 text-slate-400" />
                    <span className="text-indigo-600 dark:text-indigo-400">
                      {edge.relation}
                    </span>
                    <ArrowRight className="size-3 text-slate-400" />
                    <span>{outgoing ? otherName : entity.name}</span>
                  </p>
                  <ul className="mt-3 space-y-2">
                    {edge.evidence.map((evidence, index) => (
                      <li key={`${edge.id}-${evidence.document_id}-${evidence.chunk_index}-${index}`}>
                        <EvidenceQuote evidence={evidence} />
                      </li>
                    ))}
                  </ul>
                  {edge.evidence_count > edge.evidence.length && (
                    <p className="mt-2 text-[11px] text-slate-400">
                      Showing {edge.evidence.length} of {edge.evidence_count}{' '}
                      excerpts.
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function DocumentInspector({
  node,
  graph,
  sourceLabel,
  onClose,
  onSelectNode,
}: {
  node: GraphViewNode
  graph: KnowledgeGraph
  sourceLabel: string | null
  onClose: () => void
  onSelectNode: (nodeId: string) => void
}) {
  if (node.data.kind !== 'document') return null
  const { documentId, filename, entityIds } = node.data
  const evidence = graph.edges.flatMap((edge) =>
    edge.evidence
      .map((item, index) => ({ item, index, edge }))
      .filter(({ item }) => item.document_id === documentId),
  )
  return (
    <div>
      <InspectorHeader
        title={filename}
        meta={sourceLabel ? `Document · ${sourceLabel}` : 'Document'}
        onClose={onClose}
      />
      <Link
        to={`/documents/${encodeURIComponent(documentId)}`}
        className="mt-3 inline-flex text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
      >
        Open document
      </Link>
      <section className="mt-5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Shared entities ({entityIds.length})
        </h4>
        {entityIds.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No extracted entities in this document are on the current graph.
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {entityIds.map((entityId) => (
              <li key={entityId}>
                <button
                  type="button"
                  onClick={() => onSelectNode(entityId)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {graph.nodes.find((item) => item.id === entityId)?.name ??
                    'Unknown'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="mt-5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Source evidence ({evidence.length})
        </h4>
        {evidence.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            This document mentions entities, but no relationship sentence was
            extracted from it.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {evidence.map(({ item, index, edge }) => (
              <li key={`${edge.id}-${index}`}>
                <EvidenceQuote evidence={item} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
