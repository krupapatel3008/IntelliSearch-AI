import { describe, expect, it } from 'vitest'

import type { GraphViewNodeKind } from '../types/graph'
import {
  layoutKnowledgeGraph,
  nodeDimensions,
  type LayoutEdgeInput,
  type LayoutNodeInput,
} from './knowledgeGraphLayout'

const nodeKinds: GraphViewNodeKind[] = [
  'document',
  'entity',
]

function makeNodes(count: number): LayoutNodeInput[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `node-${String(index).padStart(4, '0')}`,
    kind: nodeKinds[index % nodeKinds.length],
  }))
}

function centerOf(
  node: LayoutNodeInput,
  position: { x: number; y: number },
) {
  const size = nodeDimensions(
    node.kind ?? 'entity',
    1,
    node.connectionCount,
  )
  return {
    x: position.x + size.width / 2,
    y: position.y + size.height / 2,
  }
}

function expectNoNodeOverlaps(
  nodes: readonly LayoutNodeInput[],
  positions: ReadonlyMap<string, { x: number; y: number }>,
) {
  for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
    const left = nodes[leftIndex]
    const leftPosition = positions.get(left.id)
    expect(leftPosition).toBeDefined()
    const leftSize = nodeDimensions(
      left.kind ?? 'entity',
      1,
      left.connectionCount,
    )

    for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
      const right = nodes[rightIndex]
      const rightPosition = positions.get(right.id)
      expect(rightPosition).toBeDefined()
      const rightSize = nodeDimensions(
        right.kind ?? 'entity',
        1,
        right.connectionCount,
      )
      const overlapsX =
        Math.abs(
          leftPosition!.x +
            leftSize.width / 2 -
            (rightPosition!.x + rightSize.width / 2),
        ) <
        (leftSize.width + rightSize.width) / 2
      const overlapsY =
        Math.abs(
          leftPosition!.y +
            leftSize.height / 2 -
            (rightPosition!.y + rightSize.height / 2),
        ) <
        (leftSize.height + rightSize.height) / 2
      expect(overlapsX && overlapsY).toBe(false)
    }
  }
}

describe('knowledge graph radial layout', () => {
  it('increases entity node dimensions with relationship count', () => {
    expect(nodeDimensions('entity', 1, 12).width).toBeGreaterThan(
      nodeDimensions('entity', 1, 1).width,
    )
  })

  it('centers the most-connected entity and spaces a small graph without overlaps', () => {
    const nodes = makeNodes(8)
    const edges = nodes.slice(1).map((node) => ({
      source: nodes[1].id,
      target: node.id,
    }))

    const positions = layoutKnowledgeGraph(nodes, edges)
    const hubCenter = centerOf(nodes[1], positions.get(nodes[1].id)!)

    expect(hubCenter).toEqual({ x: 0, y: 0 })
    expectNoNodeOverlaps(nodes, positions)
  })

  it('keeps a medium connected graph deterministic and overlap-free', () => {
    const nodes = makeNodes(36)
    const edges: LayoutEdgeInput[] = nodes.flatMap((node, index) => [
      { source: node.id, target: nodes[(index + 1) % nodes.length].id },
      { source: node.id, target: nodes[(index + 5) % nodes.length].id },
    ])

    const first = layoutKnowledgeGraph(nodes, edges)
    const second = layoutKnowledgeGraph(nodes, edges)

    expect([...first.entries()]).toEqual([...second.entries()])
    expectNoNodeOverlaps(nodes, first)
  })

  it('prevents overlap when entity dimensions scale with connection count', () => {
    const nodes = makeNodes(36).map((node, index) => ({
      ...node,
      connectionCount: index === 1 ? 24 : index % 8,
    }))
    const edges = nodes.slice(1).map((node) => ({
      source: nodes[1].id,
      target: node.id,
    }))

    const positions = layoutKnowledgeGraph(nodes, edges)

    expectNoNodeOverlaps(nodes, positions)
  })

  it('uses multiple concentric rings for large graphs', () => {
    const nodes = makeNodes(260)
    const edges: LayoutEdgeInput[] = nodes
      .slice(1)
      .map((node, index) => ({ source: nodes[index].id, target: node.id }))

    const positions = layoutKnowledgeGraph(nodes, edges)
    const radii = new Set(
      nodes.map((node) => {
        const center = centerOf(node, positions.get(node.id)!)
        return Math.round(Math.hypot(center.x, center.y))
      }),
    )

    expect(radii.size).toBeGreaterThan(8)
    expectNoNodeOverlaps(nodes, positions)
  })

  it('places high-degree neighbors in nearby inner rings', () => {
    const nodes = makeNodes(48)
    const edges = nodes.slice(1).map((node) => ({
      source: nodes[1].id,
      target: node.id,
    }))

    const positions = layoutKnowledgeGraph(nodes, edges)
    const hub = centerOf(nodes[1], positions.get(nodes[1].id)!)
    const neighborRadii = nodes.slice(2).map((node) => {
      const center = centerOf(node, positions.get(node.id)!)
      return Math.hypot(center.x - hub.x, center.y - hub.y)
    })

    expect(Math.max(...neighborRadii)).toBeLessThan(5 * Math.min(...neighborRadii))
  })

  it('keeps disconnected components on distinct deterministic rings', () => {
    const nodes = makeNodes(12)
    const edges: LayoutEdgeInput[] = [
      { source: nodes[0].id, target: nodes[1].id },
      { source: nodes[1].id, target: nodes[2].id },
      { source: nodes[3].id, target: nodes[4].id },
      { source: nodes[4].id, target: nodes[5].id },
    ]

    const first = layoutKnowledgeGraph(nodes, edges)
    const second = layoutKnowledgeGraph(nodes, edges)

    expect([...first.entries()]).toEqual([...second.entries()])
    expectNoNodeOverlaps(nodes, first)
  })
})
