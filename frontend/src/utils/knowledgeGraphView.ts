import type {
  GraphView,
  GraphViewEdge,
  GraphViewNode,
  KnowledgeGraph,
} from '../types/graph'

export const DEFAULT_VISIBLE_ENTITY_COUNT = 40
export const EMPTY_GRAPH_VIEW: GraphView = { nodes: [], edges: [] }

export const DEFAULT_SHOW_DOCUMENTS = false

export interface KnowledgeGraphViewOptions {
  includeDocuments?: boolean
  entityType?: string
  relationshipType?: string
  visibleEntityCount?: number
}

/**
 * Project the API graph into direct entity relationships. Source documents are
 * optional; supporting evidence remains attached to relationships in the API
 * graph and is shown in the entity inspector rather than as canvas nodes.
 */
export function buildKnowledgeGraphView(
  graph: KnowledgeGraph,
  options: KnowledgeGraphViewOptions = {},
): GraphView {
  const entityType = options.entityType?.toLocaleLowerCase()
  const relationshipType = options.relationshipType?.toLocaleLowerCase()
  const visibleEntityCount = Number.isFinite(options.visibleEntityCount)
    ? Math.max(1, Math.floor(options.visibleEntityCount!))
    : DEFAULT_VISIBLE_ENTITY_COUNT

  const eligibleEntities = graph.nodes.filter(
    (entity) =>
      !entityType ||
      entityType === 'all' ||
      entity.entity_type.toLocaleLowerCase() === entityType,
  )
  const eligibleIds = new Set(eligibleEntities.map((entity) => entity.id))
  const eligibleRelationships = graph.edges.filter(
    (edge) =>
      eligibleIds.has(edge.source) &&
      eligibleIds.has(edge.target) &&
      (!relationshipType ||
        relationshipType === 'all' ||
        edge.relation.toLocaleLowerCase() === relationshipType),
  )

  const connectionCounts = new Map<string, number>()
  for (const relationship of eligibleRelationships) {
    connectionCounts.set(
      relationship.source,
      (connectionCounts.get(relationship.source) ?? 0) + 1,
    )
    if (relationship.target !== relationship.source) {
      connectionCounts.set(
        relationship.target,
        (connectionCounts.get(relationship.target) ?? 0) + 1,
      )
    }
  }

  const entities = [...eligibleEntities]
    .sort(
      (left, right) =>
        (connectionCounts.get(right.id) ?? 0) -
          (connectionCounts.get(left.id) ?? 0) ||
        right.document_count - left.document_count ||
        right.mention_count - left.mention_count ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id),
    )
    .slice(0, visibleEntityCount)
  const entityIds = new Set(entities.map((entity) => entity.id))
  const entityNodes: GraphViewNode[] = entities.map((entity) => ({
    id: entity.id,
    kind: 'entity',
    label: entity.name,
    data: {
      kind: 'entity',
      entityId: entity.id,
      name: entity.name,
      entityType: entity.entity_type,
      mentionCount: entity.mention_count,
      documentCount: entity.document_count,
      documentIds: [...entity.document_ids],
      connectionCount: connectionCounts.get(entity.id) ?? 0,
    },
  }))

  const relationships = eligibleRelationships.filter(
    (edge) => entityIds.has(edge.source) && entityIds.has(edge.target),
  )
  const relationEdges: GraphViewEdge[] = relationships.map((edge) => ({
    id: `relation:${edge.id}`,
    source: edge.source,
    target: edge.target,
    kind: 'relation',
    relation: edge.relation,
  }))

  if (options.includeDocuments !== true) {
    return { nodes: entityNodes, edges: relationEdges }
  }

  const filenameById = new Map(
    graph.documents.map((document) => [document.id, document.filename]),
  )
  const entityIdsByDocument = new Map<string, Set<string>>()
  const addDocumentEntity = (documentId: string, entityId: string) => {
    const linkedEntities = entityIdsByDocument.get(documentId) ?? new Set()
    linkedEntities.add(entityId)
    entityIdsByDocument.set(documentId, linkedEntities)
  }

  for (const entity of entities) {
    for (const documentId of entity.document_ids) {
      addDocumentEntity(documentId, entity.id)
    }
  }
  for (const relationship of relationships) {
    for (const evidence of relationship.evidence) {
      addDocumentEntity(evidence.document_id, relationship.source)
      addDocumentEntity(evidence.document_id, relationship.target)
      if (!filenameById.has(evidence.document_id)) {
        filenameById.set(evidence.document_id, evidence.document_name)
      }
    }
  }

  const documentNodes: GraphViewNode[] = [...entityIdsByDocument.entries()]
    .map(([documentId, linkedEntities]) => ({
      id: `document:${documentId}`,
      kind: 'document' as const,
      label: filenameById.get(documentId) ?? 'Unknown document',
      data: {
        kind: 'document' as const,
        documentId,
        filename: filenameById.get(documentId) ?? 'Unknown document',
        entityIds: [...linkedEntities].sort(),
      },
    }))
    .sort(
      (left, right) =>
        left.label.localeCompare(right.label) || left.id.localeCompare(right.id),
    )

  const documentEdges: GraphViewEdge[] = documentNodes.flatMap((document) => {
    if (document.data.kind !== 'document') return []
    const { documentId, entityIds } = document.data
    return entityIds.map((entityId) => ({
      id: `mentions:${documentId}:${entityId}`,
      source: document.id,
      target: entityId,
      kind: 'mentions' as const,
    }))
  })

  return {
    nodes: [...documentNodes, ...entityNodes],
    edges: [...documentEdges, ...relationEdges],
  }
}

export function connectedNodeIds(
  view: GraphView,
  nodeId: string | null,
): Set<string> {
  const connected = new Set<string>()
  if (!nodeId) return connected
  connected.add(nodeId)
  for (const edge of view.edges) {
    if (edge.source === nodeId) connected.add(edge.target)
    if (edge.target === nodeId) connected.add(edge.source)
  }
  return connected
}
