import type { GraphViewNodeKind } from '../types/graph'

export interface LayoutPosition {
  x: number
  y: number
}

export interface LayoutNodeInput {
  id: string
  kind?: GraphViewNodeKind
  connectionCount?: number
}

export interface LayoutEdgeInput {
  source: string
  target: string
}

export interface LayoutOptions {
  /** Spacing hint in pixels. Dragged nodes listed in `pinned` stay fixed. */
  nodeSize?: number
  pinned?: ReadonlyMap<string, LayoutPosition>
}

const BASE_NODE_SIZE: Record<
  GraphViewNodeKind,
  { width: number; height: number }
> = {
  document: { width: 168, height: 76 },
  entity: { width: 124, height: 124 },
}

const RADIAL_GAP = 32
const MIN_RING_CAPACITY = 6

export function nodeDimensions(
  kind: GraphViewNodeKind,
  scale: number,
  connectionCount = 0,
): { width: number; height: number } {
  const base = BASE_NODE_SIZE[kind]
  const safeScale = Number.isFinite(scale)
    ? Math.min(1.6, Math.max(0.7, scale))
    : 1
  const connectionGrowth =
    kind === 'entity' && Number.isFinite(connectionCount)
      ? Math.min(24, Math.sqrt(Math.max(0, connectionCount)) * 5)
      : 0
  return {
    width: Math.round((base.width + connectionGrowth) * safeScale),
    height: Math.round((base.height + connectionGrowth) * safeScale),
  }
}

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function dimensionsForNode(
  node: LayoutNodeInput,
  nodeSize: number,
): { width: number; height: number } {
  if (!node.kind) return { width: nodeSize, height: nodeSize }
  return nodeDimensions(
    node.kind,
    nodeSize / BASE_NODE_SIZE.entity.width,
    node.connectionCount,
  )
}

/**
 * Places a central entity at the origin and expands connected nodes through
 * deterministic, capacity-sized rings. Positions are node top-left corners.
 */
export function layoutKnowledgeGraph(
  nodes: readonly LayoutNodeInput[],
  edges: readonly LayoutEdgeInput[],
  options: LayoutOptions = {},
): Map<string, LayoutPosition> {
  const positions = new Map<string, LayoutPosition>()
  if (nodes.length === 0) return positions

  const nodeSize =
    Number.isFinite(options.nodeSize) && options.nodeSize
      ? Math.max(48, options.nodeSize)
      : 124
  const ordered = [...nodes].sort((left, right) =>
    left.id.localeCompare(right.id),
  )
  const indexById = new Map(ordered.map((node, index) => [node.id, index]))
  const adjacency = ordered.map(() => new Set<number>())
  for (const edge of edges) {
    if (edge.source === edge.target) continue
    const source = indexById.get(edge.source)
    const target = indexById.get(edge.target)
    if (source === undefined || target === undefined) continue
    adjacency[source].add(target)
    adjacency[target].add(source)
  }

  const nodeOrder = (left: number, right: number) =>
    adjacency[right].size - adjacency[left].size ||
    ordered[left].id.localeCompare(ordered[right].id)
  const entitySeeds = ordered
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => node.kind === 'entity')
    .map(({ index }) => index)
    .sort(nodeOrder)
  const allSeeds = ordered.map((_, index) => index).sort(nodeOrder)
  const rootIndex = entitySeeds[0] ?? allSeeds[0]

  const traversal: number[] = []
  const visited = new Uint8Array(ordered.length)
  const visitComponent = (seed: number) => {
    const queue = [seed]
    visited[seed] = 1
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor]
      traversal.push(current)
      const neighbors = [...adjacency[current]].sort(nodeOrder)
      for (const neighbor of neighbors) {
        if (visited[neighbor]) continue
        visited[neighbor] = 1
        queue.push(neighbor)
      }
    }
  }
  visitComponent(rootIndex)
  for (const seed of allSeeds) {
    if (!visited[seed]) visitComponent(seed)
  }

  const dimensions = ordered.map((node) => dimensionsForNode(node, nodeSize))
  const nodeRadii = dimensions.map(({ width, height }) =>
    Math.hypot(width, height) / 2,
  )
  const largestRadius = nodeRadii.reduce(
    (largest, radius) => Math.max(largest, radius),
    0,
  )
  const ringStep = largestRadius * 2 + RADIAL_GAP
  const firstRingRadius = nodeRadii[rootIndex] + largestRadius + RADIAL_GAP
  const pinned = options.pinned ?? new Map<string, LayoutPosition>()
  const centerPosition = (index: number, centerX: number, centerY: number) => {
    const node = ordered[index]
    const fixed = pinned.get(node.id)
    if (fixed) return fixed
    return {
      x: centerX - dimensions[index].width / 2,
      y: centerY - dimensions[index].height / 2,
    }
  }

  positions.set(ordered[rootIndex].id, centerPosition(rootIndex, 0, 0))

  const rootAngle = (hashString(ordered[rootIndex].id) / 0xffffffff) * Math.PI * 2
  let traversalIndex = 1
  let ringIndex = 0
  while (traversalIndex < traversal.length) {
    const radius = firstRingRadius + ringIndex * ringStep
    const capacity = Math.max(
      MIN_RING_CAPACITY,
      Math.floor((Math.PI * 2 * radius) / ringStep),
    )
    const ring = traversal.slice(traversalIndex, traversalIndex + capacity)
    ring.forEach((nodeIndex, index) => {
      const angle = rootAngle + (Math.PI * 2 * index) / ring.length
      positions.set(
        ordered[nodeIndex].id,
        centerPosition(
          nodeIndex,
          Math.cos(angle) * radius,
          Math.sin(angle) * radius,
        ),
      )
    })
    traversalIndex += ring.length
    ringIndex += 1
  }

  return positions
}

/** Return a new position map with one dragged node fixed at `position`. */
export function applyDraggedPosition(
  positions: ReadonlyMap<string, LayoutPosition>,
  nodeId: string,
  position: LayoutPosition,
): Map<string, LayoutPosition> {
  const next = new Map(positions)
  next.set(nodeId, { x: position.x, y: position.y })
  return next
}
