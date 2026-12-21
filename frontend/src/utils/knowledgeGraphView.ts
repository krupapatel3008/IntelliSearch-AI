import type {
  GraphEvidence,
  GraphView,
  GraphViewEdge,
  GraphViewNode,
  GraphViewVisibility,
  KnowledgeGraph,
} from '../types/graph'

export const EMPTY_GRAPH_VIEW: GraphView = { nodes: [], edges: [] }

export const DEFAULT_GRAPH_VISIBILITY: GraphViewVisibility = {
  document: true,
  entity: true,
  relationship: true,
  evidence: true,
}

function evidenceLabel(evidence: GraphEvidence): string {
  const location =
    evidence.slide != null
      ? `Slide ${evidence.slide}`
      : evidence.page != null
        ? `Page ${evidence.page}`
        : 'Excerpt'
  return `${location} · Chunk ${evidence.chunk_index + 1}`
}

/**
 * Project the knowledge-graph API payload into document, entity, relationship,
 * and evidence nodes. Documents connect only through the entities they share.
 * Evidence nodes carry the stored sentence, page, and chunk.
 */
export function buildKnowledgeGraphView(graph: KnowledgeGraph): GraphView {
  const entities = [...graph.nodes].sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  )
  const entityIds = new Set(entities.map((entity) => entity.id))
  const filenameById = new Map(
    graph.documents.map((document) => [document.id, document.filename]),
  )

  const referencedDocumentIds = new Set<string>()
  const entityIdsByDocument = new Map<string, string[]>()
  for (const entity of entities) {
    for (const documentId of entity.document_ids) {
      referencedDocumentIds.add(documentId)
      const documentEntityIds = entityIdsByDocument.get(documentId) ?? []
      documentEntityIds.push(entity.id)
      entityIdsByDocument.set(documentId, documentEntityIds)
    }
  }

  const relationships = [...graph.edges]
    .filter(
      (edge) => entityIds.has(edge.source) && entityIds.has(edge.target),
    )
    .sort(
      (left, right) =>
        left.relation.localeCompare(right.relation) ||
        left.id.localeCompare(right.id),
    )

  const evidenceByDocument = new Map<string, GraphEvidence>()
  for (const relationship of relationships) {
    for (const evidence of relationship.evidence) {
      referencedDocumentIds.add(evidence.document_id)
      if (!evidenceByDocument.has(evidence.document_id)) {
        evidenceByDocument.set(evidence.document_id, evidence)
      }
    }
  }

  const documentNodes: GraphViewNode[] = [...referencedDocumentIds]
    .map((documentId) => {
      const filename =
        filenameById.get(documentId) ??
        evidenceByDocument.get(documentId)?.document_name ??
        'Unknown document'
      return {
        id: `document:${documentId}`,
        kind: 'document' as const,
        label: filename,
        data: {
          kind: 'document' as const,
          documentId,
          filename,
          entityIds: entityIdsByDocument.get(documentId) ?? [],
        },
      }
    })
    .sort(
      (left, right) =>
        left.label.localeCompare(right.label) || left.id.localeCompare(right.id),
    )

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
    },
  }))

  const relationshipNodes: GraphViewNode[] = []
  const evidenceNodes: GraphViewNode[] = []
  const edges: GraphViewEdge[] = []

  for (const document of documentNodes) {
    if (document.data.kind !== 'document') continue
    for (const entityId of document.data.entityIds) {
      edges.push({
        id: `mentions:${document.data.documentId}:${entityId}`,
        source: document.id,
        target: entityId,
        kind: 'mentions',
      })
    }
  }

  for (const relationship of relationships) {
    const relationshipNodeId = `relationship:${relationship.id}`
    relationshipNodes.push({
      id: relationshipNodeId,
      kind: 'relationship',
      label: relationship.relation,
      data: {
        kind: 'relationship',
        relationshipId: relationship.id,
        relation: relationship.relation,
        sourceEntityId: relationship.source,
        targetEntityId: relationship.target,
        evidenceCount: relationship.evidence_count,
      },
    })

    if (relationship.source === relationship.target) {
      edges.push({
        id: `relation:${relationship.id}`,
        source: relationship.source,
        target: relationshipNodeId,
        kind: 'relation',
      })
    } else {
      edges.push({
        id: `relation-out:${relationship.id}`,
        source: relationship.source,
        target: relationshipNodeId,
        kind: 'relation',
      })
      edges.push({
        id: `relation-in:${relationship.id}`,
        source: relationshipNodeId,
        target: relationship.target,
        kind: 'relation',
      })
    }

    relationship.evidence.forEach((evidence, index) => {
      const evidenceNodeId = `evidence:${relationship.id}:${index}`
      evidenceNodes.push({
        id: evidenceNodeId,
        kind: 'evidence',
        label: evidenceLabel(evidence),
        data: {
          kind: 'evidence',
          evidence,
          relationshipId: relationship.id,
        },
      })
      edges.push({
        id: `supports:${relationship.id}:${index}`,
        source: relationshipNodeId,
        target: evidenceNodeId,
        kind: 'supports',
      })
      if (referencedDocumentIds.has(evidence.document_id)) {
        edges.push({
          id: `sourced:${relationship.id}:${index}`,
          source: evidenceNodeId,
          target: `document:${evidence.document_id}`,
          kind: 'sourced-from',
        })
      }
    })
  }

  return {
    nodes: [
      ...documentNodes,
      ...entityNodes,
      ...relationshipNodes,
      ...evidenceNodes,
    ],
    edges,
  }
}

export function applyGraphVisibility(
  view: GraphView,
  visibility: GraphViewVisibility,
): GraphView {
  const nodes = view.nodes.filter((node) => visibility[node.kind])
  const visibleIds = new Set(nodes.map((node) => node.id))
  return {
    nodes,
    edges: view.edges.filter(
      (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
    ),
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
