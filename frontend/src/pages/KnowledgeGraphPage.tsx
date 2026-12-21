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
  Quote,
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
  GraphViewVisibility,
  KnowledgeGraph,
} from '../types/graph'
import { GRAPH_VIEW_NODE_KINDS } from '../types/graph'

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
  applyGraphVisibility,
  buildKnowledgeGraphView,
  connectedNodeIds,
  DEFAULT_GRAPH_VISIBILITY,
  EMPTY_GRAPH_VIEW,
} from '../utils/knowledgeGraphView'

type VisualNodeData = {
  label: string
  kind: GraphViewNodeKind
  entityType: string
  subtitle: string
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

const NODE_KIND_LABELS: Record<GraphViewNodeKind, string> = {
  document: 'Documents',
  entity: 'Entities',
  relationship: 'Relationships',
  evidence: 'Evidence',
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
      <span className="mb-1 size-2.5 rounded-full bg-indigo-500" />
      <div className="line-clamp-3 max-w-full break-words text-[11px] font-bold leading-snug text-slate-900 dark:text-white">
        {data.label}
      </div>
      <span className="mt-1 max-w-full truncate rounded-full bg-white/70 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-slate-600 dark:bg-slate-950/50 dark:text-slate-300">
        {data.entityType}
      </span>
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

const RelationshipNode = memo(function RelationshipNode({
  data,
  selected,
}: NodeProps<VisualFlowNode>) {
  return (
    <div
      className={`${nodeFrame(selected, data, 'rounded-full')} border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950`}
    >
      <Handle type="target" position={Position.Left} className="!size-2 !border-2 !border-white !bg-violet-500" />
      <div className="line-clamp-2 max-w-full break-words text-[11px] font-bold leading-snug text-violet-800 dark:text-violet-100">
        {data.label}
      </div>
      <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider text-violet-600 dark:text-violet-300">
        Relationship
      </span>
      <Handle type="source" position={Position.Right} className="!size-2 !border-2 !border-white !bg-violet-500" />
    </div>
  )
})

const EvidenceNode = memo(function EvidenceNode({
  data,
  selected,
}: NodeProps<VisualFlowNode>) {
  return (
    <div
      className={`${nodeFrame(selected, data, 'rounded-lg')} border-dashed border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950`}
    >
      <Handle type="target" position={Position.Left} className="!size-2 !border-2 !border-white !bg-amber-500" />
      <Quote className="mb-0.5 size-3 text-amber-600 dark:text-amber-300" />
      <div className="max-w-full truncate text-[10px] font-bold text-slate-900 dark:text-white">
        {data.label}
      </div>
      <div className="mt-0.5 line-clamp-2 max-w-full text-[9px] leading-snug text-slate-600 dark:text-slate-300">
        {data.subtitle}
      </div>
      <Handle type="source" position={Position.Right} className="!size-2 !border-2 !border-white !bg-amber-500" />
    </div>
  )
})

const nodeTypes = {
  document: DocumentNode,
  entity: EntityNode,
  relationship: RelationshipNode,
  evidence: EvidenceNode,
} as unknown as NodeTypes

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
  onShowAllTypes,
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
  onShowAllTypes: () => void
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
        onShowAllTypes={onShowAllTypes}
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
  onShowAllTypes,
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
  onShowAllTypes: () => void
}) {
  const { fitView, zoomTo } = useReactFlow()
  const [zoomPercent, setZoomPercent] = useState(100)

  function handleZoom(value: number) {
    const next = Math.min(200, Math.max(25, value))
    setZoomPercent(next)
    void zoomTo(next / 100)
  }

  function handleReset() {
    setZoomPercent(100)
    onResetLayout()
    void zoomTo(1)
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div className="absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col gap-2 rounded-xl border border-slate-200 bg-white/95 p-2.5 text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200">
        <label className="flex items-center gap-2 text-[11px]">
          <span className="w-10 shrink-0 font-medium">Zoom</span>
          <input
            type="range"
            min={25}
            max={200}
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
                padding: 0.2,
                duration: 200,
                minZoom: 0.25,
                maxZoom: 1.5,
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

      {showHiddenMessage && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/70 p-6 text-center dark:bg-slate-950/70">
          <p className="text-sm font-semibold">All node types are hidden</p>
          <p className="mt-1 max-w-xs text-xs text-slate-500">
            Turn a node type back on, or show every document, entity, relationship, and evidence node.
          </p>
          <button
            type="button"
            onClick={onShowAllTypes}
            className="mt-3 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700"
          >
            Show all node types
          </button>
        </div>
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onlyRenderVisibleElements={nodes.length > MAX_MINIMAP_NODES}
        nodeTypes={nodeTypes}
        onNodeClick={(_event, node) => onNodeClick(node.id)}
        onPaneClick={onPaneClick}
        onNodesChange={onNodesChange}
        onMove={(_event, viewport) => {
          setZoomPercent(
            Math.min(200, Math.max(25, Math.round(viewport.zoom * 100))),
          )
        }}
        fitView
        fitViewOptions={{ padding: 0.3, minZoom: 0.25, maxZoom: 1.25 }}
        minZoom={0.25}
        maxZoom={2}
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
              if (node.type === 'relationship') return '#8b5cf6'
              if (node.type === 'evidence') return '#f59e0b'
              return '#6366f1'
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
  const [visibility, setVisibility] = useState<GraphViewVisibility>(
    DEFAULT_GRAPH_VISIBILITY,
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
  const isJobRunning = job?.status === 'running'
  const rebuildBusy = isRequestingRebuild || isJobRunning

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(queryInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [queryInput])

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

  const fullView = useMemo(
    () => (graph ? buildKnowledgeGraphView(graph) : EMPTY_GRAPH_VIEW),
    [graph],
  )
  const viewNodeById = useMemo(
    () => new Map(fullView.nodes.map((node) => [node.id, node])),
    [fullView],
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

  const visibleView = useMemo(
    () => applyGraphVisibility(fullView, visibility),
    [fullView, visibility],
  )
  const nodeScale = nodeScalePercent / 100
  const layout = useMemo(
    () =>
      layoutKnowledgeGraph(visibleView.nodes, visibleView.edges, {
        nodeSize: Math.round(124 * nodeScale),
        pinned: pinnedRef.current,
      }),
    [visibleView, nodeScale, layoutVersion],
  )
  const positions = dragPositions ?? layout
  const highlightedIds = useMemo(
    () => connectedNodeIds(visibleView, selectedNodeId),
    [visibleView, selectedNodeId],
  )

  const flowNodes = useMemo<VisualFlowNode[]>(() => {
    const hasSelection = Boolean(selectedNodeId)
    return visibleView.nodes.map((node) => {
      const size = nodeDimensions(node.kind, nodeScale)
      const position = positions.get(node.id) ?? { x: 0, y: 0 }
      const highlighted = hasSelection && highlightedIds.has(node.id)
      const subtitle =
        node.data.kind === 'evidence' ? node.data.evidence.sentence : ''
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
          subtitle,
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
            : edge.kind === 'supports'
              ? '#f59e0b'
              : '#64748b'
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'bezier',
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

  const toggleNodeKind = useCallback((kind: GraphViewNodeKind) => {
    setDragPositions(null)
    setVisibility((current) => ({ ...current, [kind]: !current[kind] }))
  }, [])

  const showAllNodeTypes = useCallback(() => {
    setDragPositions(null)
    setVisibility(DEFAULT_GRAPH_VISIBILITY)
  }, [])

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null)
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

  const allTypesHidden =
    graph !== null &&
    graph.nodes.length > 0 &&
    visibleView.nodes.length === 0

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
                Explore documents, entities, relationships, and source evidence
                extracted from your indexed PDFs, slides, OCR images, and saved
                web sources.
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
              aria-label="Filter by node type"
              className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950"
            >
              {GRAPH_VIEW_NODE_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={visibility[kind]}
                  onClick={() => toggleNodeKind(kind)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    visibility[kind]
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                >
                  {NODE_KIND_LABELS[kind]}
                </button>
              ))}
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
                              ? Math.min(100, (job.processed / job.total) * 100)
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
                onNodeClick={setSelectedNodeId}
                onPaneClick={handlePaneClick}
                onNodesChange={handleNodesChange}
                showHiddenMessage={allTypesHidden}
                onShowAllTypes={showAllNodeTypes}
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
                onSelectNode={setSelectedNodeId}
              />
            ) : selectedViewNode?.data.kind === 'document' ? (
              <DocumentInspector
                node={selectedViewNode}
                graph={graph}
                sourceLabel={documentSourceType(selectedViewNode.data.documentId)}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={setSelectedNodeId}
              />
            ) : selectedViewNode?.data.kind === 'relationship' ? (
              <RelationshipInspector
                node={selectedViewNode}
                graph={graph}
                nodeNames={nodeNames}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={setSelectedNodeId}
              />
            ) : selectedViewNode?.data.kind === 'evidence' ? (
              <EvidenceInspector
                node={selectedViewNode}
                graph={graph}
                nodeNames={nodeNames}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={setSelectedNodeId}
              />
            ) : (
              <div>
                <h3 className="text-sm font-semibold">Explore the graph</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Select a document, entity, relationship, or evidence node to
                  inspect its connections and the source text behind them.
                </p>
                <p className="mt-3 text-[11px] text-slate-400">
                  Node positions come from the links between documents, shared
                  entities, relationships, and evidence. Drag a node to pin it.
                </p>
                {graph.nodes.length > 0 && (
                  <ul className="mt-4 space-y-1">
                    {graph.nodes.slice(0, 15).map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(node.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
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
                    <button
                      type="button"
                      onClick={() => onSelectNode(`relationship:${edge.id}`)}
                      className="text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      {edge.relation}
                    </button>
                    <ArrowRight className="size-3 text-slate-400" />
                    <span>{outgoing ? otherName : entity.name}</span>
                  </p>
                  <ul className="mt-3 space-y-2">
                    {edge.evidence.map((evidence, index) => (
                      <li key={`${edge.id}-${evidence.document_id}-${evidence.chunk_index}-${index}`}>
                        <button
                          type="button"
                          onClick={() =>
                            onSelectNode(`evidence:${edge.id}:${index}`)
                          }
                          className="mb-1 text-[10px] font-medium text-amber-700 hover:underline dark:text-amber-300"
                        >
                          Show evidence node
                        </button>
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
                <button
                  type="button"
                  onClick={() => onSelectNode(`evidence:${edge.id}:${index}`)}
                  className="mb-1 text-[10px] font-medium text-amber-700 hover:underline dark:text-amber-300"
                >
                  {item.slide != null
                    ? `Slide ${item.slide}`
                    : item.page != null
                      ? `Page ${item.page}`
                      : 'Excerpt'}{' '}
                  · Chunk {item.chunk_index + 1}
                </button>
                <EvidenceQuote evidence={item} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function RelationshipInspector({
  node,
  graph,
  nodeNames,
  onClose,
  onSelectNode,
}: {
  node: GraphViewNode
  graph: KnowledgeGraph
  nodeNames: Map<string, string>
  onClose: () => void
  onSelectNode: (nodeId: string) => void
}) {
  if (node.data.kind !== 'relationship') return null
  const data = node.data
  const edge = graph.edges.find((item) => item.id === data.relationshipId)
  const sourceName = nodeNames.get(data.sourceEntityId) ?? 'Unknown'
  const targetName = nodeNames.get(data.targetEntityId) ?? 'Unknown'
  return (
    <div>
      <InspectorHeader
        title={data.relation}
        meta="Relationship"
        onClose={onClose}
      />
      <p className="mt-3 flex flex-wrap items-center gap-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => onSelectNode(data.sourceEntityId)}
          className="hover:text-indigo-600 hover:underline"
        >
          {sourceName}
        </button>
        <ArrowRight className="size-3 text-slate-400" />
        <span className="text-indigo-600 dark:text-indigo-400">
          {data.relation}
        </span>
        <ArrowRight className="size-3 text-slate-400" />
        <button
          type="button"
          onClick={() => onSelectNode(data.targetEntityId)}
          className="hover:text-indigo-600 hover:underline"
        >
          {targetName}
        </button>
      </p>
      <section className="mt-5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Source evidence ({edge?.evidence.length ?? 0})
        </h4>
        {edge && edge.evidence.length > 0 ? (
          <ul className="mt-2 space-y-2">
            {edge.evidence.map((evidence, index) => (
              <li key={`${edge.id}-${index}`}>
                <button
                  type="button"
                  onClick={() => onSelectNode(`evidence:${edge.id}:${index}`)}
                  className="mb-1 text-[10px] font-medium text-amber-700 hover:underline dark:text-amber-300"
                >
                  Show evidence node
                </button>
                <EvidenceQuote evidence={evidence} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            No source sentence was stored for this relationship.
          </p>
        )}
        {edge && edge.evidence_count > edge.evidence.length && (
          <p className="mt-2 text-[11px] text-slate-400">
            Showing {edge.evidence.length} of {edge.evidence_count} excerpts.
          </p>
        )}
      </section>
    </div>
  )
}

function EvidenceInspector({
  node,
  graph,
  nodeNames,
  onClose,
  onSelectNode,
}: {
  node: GraphViewNode
  graph: KnowledgeGraph
  nodeNames: Map<string, string>
  onClose: () => void
  onSelectNode: (nodeId: string) => void
}) {
  if (node.data.kind !== 'evidence') return null
  const { evidence, relationshipId } = node.data
  const edge = graph.edges.find((item) => item.id === relationshipId)
  const sourceName = edge ? (nodeNames.get(edge.source) ?? 'Unknown') : null
  const targetName = edge ? (nodeNames.get(edge.target) ?? 'Unknown') : null
  return (
    <div>
      <InspectorHeader
        title={node.label}
        meta="Evidence"
        onClose={onClose}
      />
      <div className="mt-4">
        <EvidenceQuote evidence={evidence} />
      </div>
      <section className="mt-5 space-y-2 text-xs">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Connected nodes
        </h4>
        <button
          type="button"
          onClick={() => onSelectNode(`document:${evidence.document_id}`)}
          className="block text-left font-medium text-emerald-700 hover:underline dark:text-emerald-300"
        >
          Document: {evidence.document_name}
        </button>
        {edge && (
          <button
            type="button"
            onClick={() => onSelectNode(`relationship:${edge.id}`)}
            className="block text-left font-medium text-violet-700 hover:underline dark:text-violet-300"
          >
            Relationship: {sourceName} {edge.relation} {targetName}
          </button>
        )}
        {edge && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onSelectNode(edge.source)}
              className="rounded-full border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"
            >
              {sourceName}
            </button>
            <button
              type="button"
              onClick={() => onSelectNode(edge.target)}
              className="rounded-full border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"
            >
              {targetName}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
