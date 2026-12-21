import { describe, expect, it } from 'vitest'

import type { KnowledgeGraph } from '../types/graph'
import { layoutKnowledgeGraph } from './knowledgeGraphLayout'
import { buildKnowledgeGraphView } from './knowledgeGraphView'

function syntheticGraph(
  entityCount: number,
  relationshipCount: number,
  evidencePerRelationship: number,
  documentCount: number,
): KnowledgeGraph {
  const documentIds = Array.from(
    { length: documentCount },
    (_, index) => `d${index}`,
  )

  return {
    nodes: Array.from({ length: entityCount }, (_, index) => ({
      id: `e${index}`,
      name: `Concept ${index}`,
      entity_type: 'concept',
      mention_count: 1,
      document_count: 1,
      document_ids: [documentIds[index % documentCount]],
    })),
    edges: Array.from({ length: relationshipCount }, (_, index) => ({
      id: `r${index}`,
      source: `e${index % entityCount}`,
      target: `e${(index + 1) % entityCount}`,
      relation: 'related to',
      evidence_count: evidencePerRelationship,
      evidence: Array.from({ length: evidencePerRelationship }, (_, evidenceIndex) => ({
        document_id: documentIds[index % documentCount],
        document_name: `Document ${index % documentCount}`,
        chunk_index: evidenceIndex,
        page: null,
        sentence: `Synthetic evidence ${index}-${evidenceIndex}.`,
      })),
    })),
    documents: documentIds.map((id, index) => ({
      id,
      filename: `Document ${index}`,
    })),
    stats: {
      entity_count: entityCount,
      relationship_count: relationshipCount,
      document_count: documentCount,
    },
  }
}

describe('knowledge graph performance', () => {
  it.each([
    [40, 50, 1, 10],
    [150, 250, 2, 50],
    [300, 500, 2, 100],
  ])(
    'projects and lays out %i entities, %i relationships, %i evidence items per relationship, and %i documents',
    (entityCount, relationshipCount, evidencePerRelationship, documentCount) => {
      const graph = syntheticGraph(
        entityCount,
        relationshipCount,
        evidencePerRelationship,
        documentCount,
      )
      const start = performance.now()
      const view = buildKnowledgeGraphView(graph)
      const fixedPosition = { x: 17, y: 23 }
      const positions = layoutKnowledgeGraph(view.nodes, view.edges, {
        pinned: new Map([['e0', fixedPosition]]),
      })
      const elapsedMs = performance.now() - start

      expect(view.nodes).toHaveLength(
        documentCount +
          entityCount +
          relationshipCount +
          relationshipCount * evidencePerRelationship,
      )
      expect(
        view.nodes.filter((node) => node.kind === 'relationship'),
      ).toHaveLength(relationshipCount)
      expect(
        view.nodes.filter((node) => node.kind === 'evidence'),
      ).toHaveLength(relationshipCount * evidencePerRelationship)
      expect(
        view.edges.filter((edge) => edge.kind === 'relation'),
      ).toHaveLength(relationshipCount * 2)
      expect(positions.size).toBe(view.nodes.length)
      expect(
        [...positions.values()].every(
          (position) => Number.isFinite(position.x) && Number.isFinite(position.y),
        ),
      ).toBe(true)
      expect(positions.get('e0')).toEqual(fixedPosition)
      if (view.nodes.length > 300) {
        expect(elapsedMs).toBeLessThan(1_500)
      }
    },
  )
})
