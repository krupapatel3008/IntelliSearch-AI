export interface GraphNode {
  id: string
  name: string
  entity_type: string
  mention_count: number
  document_count: number
  document_ids: string[]
}

export interface GraphEvidence {
  document_id: string
  document_name: string
  file_type?: string | null
  source_type?: string | null
  chunk_index: number
  page: number | null
  slide?: number | null
  source_url?: string | null
  sentence: string
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  relation: string
  evidence_count: number
  evidence: GraphEvidence[]
}

export interface GraphDocument {
  id: string
  filename: string
}

export interface GraphStats {
  entity_count: number
  relationship_count: number
  document_count: number
}

export interface KnowledgeGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  documents: GraphDocument[]
  stats: GraphStats
}

export type GraphSourceTypeFilter = 'all' | 'pdf' | 'ppt' | 'image' | 'web'

export interface GraphQueryOptions {
  sourceType?: GraphSourceTypeFilter
  query?: string
}

export type GraphRebuildStatus =
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed'

export interface GraphRebuildError {
  document_id: string
  filename: string
  error: string
}

export interface GraphRebuildJob {
  job_id: string
  status: GraphRebuildStatus
  total: number
  processed: number
  succeeded: number
  skipped: number
  failed: number
  current_document: string | null
  force: boolean
  started_at: string | null
  finished_at: string | null
  errors: GraphRebuildError[]
}

export interface GraphDocumentStatus {
  id: string
  filename: string
  file_type: string
  source_type: string
  status: string
  chunk_count: number | null
  graph_status: string
  graph_error: string | null
  graph_processed_at: string | null
}

export interface GraphStatusResponse {
  job: GraphRebuildJob | null
  documents: GraphDocumentStatus[]
}

/** View-only kinds. These are projected in the browser from `KnowledgeGraph`. */
export const GRAPH_VIEW_NODE_KINDS = [
  'document',
  'entity',
  'relationship',
  'evidence',
] as const

export type GraphViewNodeKind = (typeof GRAPH_VIEW_NODE_KINDS)[number]

export type GraphViewVisibility = Record<GraphViewNodeKind, boolean>

export interface GraphViewDocumentData {
  kind: 'document'
  documentId: string
  filename: string
  entityIds: string[]
}

export interface GraphViewEntityData {
  kind: 'entity'
  entityId: string
  name: string
  entityType: string
  mentionCount: number
  documentCount: number
  documentIds: string[]
}

export interface GraphViewRelationshipData {
  kind: 'relationship'
  relationshipId: string
  relation: string
  sourceEntityId: string
  targetEntityId: string
  evidenceCount: number
}

export interface GraphViewEvidenceData {
  kind: 'evidence'
  evidence: GraphEvidence
  relationshipId: string
}

export type GraphViewNodeData =
  | GraphViewDocumentData
  | GraphViewEntityData
  | GraphViewRelationshipData
  | GraphViewEvidenceData

export interface GraphViewNode {
  id: string
  kind: GraphViewNodeKind
  label: string
  data: GraphViewNodeData
}

export type GraphViewEdgeKind =
  | 'mentions'
  | 'relation'
  | 'supports'
  | 'sourced-from'

export interface GraphViewEdge {
  id: string
  source: string
  target: string
  kind: GraphViewEdgeKind
}

export interface GraphView {
  nodes: GraphViewNode[]
  edges: GraphViewEdge[]
}
