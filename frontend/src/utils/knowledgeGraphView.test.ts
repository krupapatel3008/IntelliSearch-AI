import { describe, expect, it } from 'vitest'

import type { KnowledgeGraph } from '../types/graph'
import {
  buildKnowledgeGraphView,
  DEFAULT_VISIBLE_ENTITY_COUNT,
} from './knowledgeGraphView'

function makeGraph(entityCount = 3): KnowledgeGraph {
  const nodes = Array.from({ length: entityCount }, (_, index) => ({
    id: `e${index}`,
    name: `Entity ${index}`,
    entity_type: index === 2 ? 'concept' : 'technology',
    mention_count: index + 1,
    document_count: 1,
    document_ids: ['d1'],
  }))
  return {
    nodes,
    edges: [
      {
        id: 'r1',
        source: 'e0',
        target: 'e1',
        relation: 'uses',
        evidence_count: 1,
        evidence: [
          {
            document_id: 'd1',
            document_name: 'notes.pdf',
            chunk_index: 0,
            page: 1,
            sentence: 'Entity 0 uses Entity 1.',
          },
        ],
      },
      {
        id: 'r2',
        source: 'e1',
        target: 'e2',
        relation: 'stores in',
        evidence_count: 1,
        evidence: [
          {
            document_id: 'd1',
            document_name: 'notes.pdf',
            chunk_index: 1,
            page: 2,
            sentence: 'Entity 1 stores in Entity 2.',
          },
        ],
      },
    ],
    documents: [{ id: 'd1', filename: 'notes.pdf' }],
    stats: {
      entity_count: entityCount,
      relationship_count: 2,
      document_count: 1,
    },
  }
}

describe('knowledge graph view projection', () => {
  it('uses entity nodes and direct directional relationship edges by default', () => {
    const view = buildKnowledgeGraphView(makeGraph())

    expect(view.nodes.map((node) => node.kind)).toEqual([
      'entity',
      'entity',
      'entity',
    ])
    expect(view.edges).toEqual([
      {
        id: 'relation:r1',
        source: 'e0',
        target: 'e1',
        kind: 'relation',
        relation: 'uses',
      },
      {
        id: 'relation:r2',
        source: 'e1',
        target: 'e2',
        kind: 'relation',
        relation: 'stores in',
      },
    ])
  })

  it('limits the initial projection and prioritizes the most connected entities', () => {
    const graph = makeGraph(100)
    graph.edges = Array.from({ length: 99 }, (_, index) => ({
      id: `hub-${index}`,
      source: 'e0',
      target: `e${index + 1}`,
      relation: 'connects to',
      evidence_count: 1,
      evidence: [],
    }))

    const view = buildKnowledgeGraphView(graph)
    expect(view.nodes).toHaveLength(DEFAULT_VISIBLE_ENTITY_COUNT)
    expect(view.nodes[0].id).toBe('e0')
    expect(view.edges).toHaveLength(DEFAULT_VISIBLE_ENTITY_COUNT - 1)
    expect(view.nodes.every((node) => node.kind === 'entity')).toBe(true)
  })

  it('adds document nodes only when requested', () => {
    const graph = makeGraph()
    expect(buildKnowledgeGraphView(graph).nodes).toHaveLength(3)

    const withDocuments = buildKnowledgeGraphView(graph, {
      includeDocuments: true,
    })
    expect(withDocuments.nodes.filter((node) => node.kind === 'document')).toHaveLength(1)
    expect(withDocuments.edges.filter((edge) => edge.kind === 'mentions')).toHaveLength(3)
  })

  it('filters entity and relationship types before ranking and projection', () => {
    const graph = makeGraph()
    const view = buildKnowledgeGraphView(graph, {
      entityType: 'concept',
      relationshipType: 'stores in',
    })

    expect(view.nodes.map((node) => node.id)).toEqual(['e2'])
    expect(view.edges).toEqual([])

    const relationshipView = buildKnowledgeGraphView(graph, {
      relationshipType: 'stores in',
    })
    expect(relationshipView.edges).toHaveLength(1)
    expect(relationshipView.edges[0].relation).toBe('stores in')
  })

  it('does not create relationship edges to entities outside the visible limit', () => {
    const graph = makeGraph(4)
    graph.edges.push({
      id: 'r3',
      source: 'e0',
      target: 'e3',
      relation: 'supports',
      evidence_count: 1,
      evidence: [],
    })

    const view = buildKnowledgeGraphView(graph, { visibleEntityCount: 2 })
    const visibleIds = new Set(view.nodes.map((node) => node.id))
    expect(view.nodes).toHaveLength(2)
    expect(
      view.edges.every(
        (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
      ),
    ).toBe(true)
  })
})
