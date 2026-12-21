import type { GraphViewNodeKind } from '../types/graph'

export interface LayoutPosition {
  x: number
  y: number
}

export interface LayoutNodeInput {
  id: string
}

export interface LayoutEdgeInput {
  source: string
  target: string
}

export interface LayoutOptions {
  /** Spacing hint in pixels. Dragged nodes listed in `pinned` stay fixed. */
  nodeSize?: number
  pinned?: ReadonlyMap<string, LayoutPosition>
  iterations?: number
}

const BASE_NODE_SIZE: Record<
  GraphViewNodeKind,
  { width: number; height: number }
> = {
  document: { width: 168, height: 76 },
  entity: { width: 124, height: 124 },
  relationship: { width: 132, height: 52 },
  evidence: { width: 176, height: 76 },
}

const FORCE_LAYOUT_NODE_LIMIT = 300

export function nodeDimensions(
  kind: GraphViewNodeKind,
  scale: number,
): { width: number; height: number } {
  const base = BASE_NODE_SIZE[kind]
  const safeScale = Number.isFinite(scale)
    ? Math.min(1.6, Math.max(0.7, scale))
    : 1
  return {
    width: Math.round(base.width * safeScale),
    height: Math.round(base.height * safeScale),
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

function layoutLargeGraph(
  ordered: readonly LayoutNodeInput[],
  connections: readonly { source: number; target: number }[],
  spacing: number,
  pinned: ReadonlyMap<string, LayoutPosition>,
): Map<string, LayoutPosition> {
  const adjacency = ordered.map(() => new Set<number>())
  for (const { source, target } of connections) {
    adjacency[source].add(target)
    adjacency[target].add(source)
  }

  const seeds = ordered
    .map((_, index) => index)
    .sort(
      (left, right) =>
        adjacency[right].size - adjacency[left].size ||
        ordered[left].id.localeCompare(ordered[right].id),
    )
  const visited = new Uint8Array(ordered.length)
  const components: number[][][] = []

  for (const seed of seeds) {
    if (visited[seed]) continue
    visited[seed] = 1
    let frontier = [seed]
    const layers: number[][] = []

    while (frontier.length > 0) {
      layers.push(frontier)
      const next: number[] = []
      for (const nodeIndex of frontier) {
        const neighbors = [...adjacency[nodeIndex]].sort((a, b) => a - b)
        for (const neighbor of neighbors) {
          if (visited[neighbor]) continue
          visited[neighbor] = 1
          next.push(neighbor)
        }
      }
      frontier = next
    }
    components.push(layers)
  }

  const columns = Math.ceil(Math.sqrt(components.length))
  const rows = Math.ceil(components.length / columns)
  const horizontalStep = spacing * 1.8
  const verticalStep = spacing * 1.35
  const gap = spacing * 2
  const widths = Array.from({ length: columns }, () => 0)
  const heights = Array.from({ length: rows }, () => 0)
  const componentHeights = components.map((layers) =>
    Math.max(
      spacing * 2,
      layers.reduce(
        (largest, layer) => Math.max(largest, layer.length),
        0,
      ) * verticalStep,
    ),
  )

  components.forEach((layers, index) => {
    const width = Math.max(
      spacing * 2,
      (layers.length - 1) * horizontalStep + spacing * 2,
    )
    const column = index % columns
    const row = Math.floor(index / columns)
    widths[column] = Math.max(widths[column], width)
    heights[row] = Math.max(heights[row], componentHeights[index])
  })

  const xOffsets = widths.map((_, index) =>
    widths.slice(0, index).reduce((total, width) => total + width + gap, 0),
  )
  const yOffsets = heights.map((_, index) =>
    heights.slice(0, index).reduce((total, height) => total + height + gap, 0),
  )
  const positions = new Map<string, LayoutPosition>()

  components.forEach((layers, componentIndex) => {
    const column = componentIndex % columns
    const row = Math.floor(componentIndex / columns)
    const componentHeight = componentHeights[componentIndex]
    layers.forEach((layer, depth) => {
      layer.forEach((nodeIndex, index) => {
        const node = ordered[nodeIndex]
        positions.set(
          node.id,
          pinned.get(node.id) ?? {
            x: xOffsets[column] + spacing + depth * horizontalStep,
            y:
              yOffsets[row] +
              componentHeight / 2 +
              (index - (layer.length - 1) / 2) * verticalStep,
          },
        )
      })
    })
  })
  return positions
}

/**
 * Uses a deterministic force layout for small graphs and a linear-time,
 * edge-driven layered layout for large graphs. Pinned positions remain fixed.
 */
export function layoutKnowledgeGraph(
  nodes: readonly LayoutNodeInput[],
  edges: readonly LayoutEdgeInput[],
  options: LayoutOptions = {},
): Map<string, LayoutPosition> {
  const positions = new Map<string, LayoutPosition>()
  if (nodes.length === 0) return positions

  const ordered = [...nodes].sort((left, right) =>
    left.id.localeCompare(right.id),
  )
  const count = ordered.length
  const spacing = Math.max(48, options.nodeSize ?? 124)
  const radius = Math.max(spacing * 2.2, Math.sqrt(count) * spacing * 1.05)
  const center = radius + spacing
  const indexById = new Map(ordered.map((node, index) => [node.id, index]))
  const pinned = options.pinned ?? new Map<string, LayoutPosition>()

  const coords = ordered.map((node) => {
    const fixed = pinned.get(node.id)
    if (fixed) return { x: fixed.x, y: fixed.y }
    const hash = hashString(node.id)
    const angle = ((hash % 10000) / 10000) * Math.PI * 2
    const ring = 0.45 + ((hash >>> 9) % 100) / 180
    return {
      x: center + Math.cos(angle) * radius * ring,
      y: center + Math.sin(angle) * radius * ring,
    }
  })

  const forces = ordered.map(() => ({ x: 0, y: 0 }))
  const area = radius * radius * 4
  const k = Math.sqrt(area / count)
  const iterations = options.iterations ?? 80

  const connections = edges
    .filter((edge) => edge.source !== edge.target)
    .map((edge) => ({
      source: indexById.get(edge.source),
      target: indexById.get(edge.target),
    }))
    .filter(
      (edge): edge is { source: number; target: number } =>
        edge.source !== undefined && edge.target !== undefined,
    )

  if (count > FORCE_LAYOUT_NODE_LIMIT) {
    return layoutLargeGraph(ordered, connections, spacing, pinned)
  }

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (const force of forces) {
      force.x = 0
      force.y = 0
    }

    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        let dx = coords[i].x - coords[j].x
        let dy = coords[i].y - coords[j].y
        const distance = Math.max(1, Math.hypot(dx, dy))
        const strength = (k * k) / distance
        dx = (dx / distance) * strength
        dy = (dy / distance) * strength
        forces[i].x += dx
        forces[i].y += dy
        forces[j].x -= dx
        forces[j].y -= dy
      }
    }

    for (const connection of connections) {
      const dx = coords[connection.target].x - coords[connection.source].x
      const dy = coords[connection.target].y - coords[connection.source].y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const strength = (distance * distance) / k
      const fx = (dx / distance) * strength
      const fy = (dy / distance) * strength
      forces[connection.source].x += fx
      forces[connection.source].y += fy
      forces[connection.target].x -= fx
      forces[connection.target].y -= fy
    }

    const temperature = Math.max(12, spacing * 0.22) * (1 - iteration / iterations)
    for (let index = 0; index < count; index += 1) {
      if (pinned.has(ordered[index].id)) continue
      const force = forces[index]
      const magnitude = Math.max(1, Math.hypot(force.x, force.y))
      const movement = Math.min(magnitude, temperature)
      coords[index].x += (force.x / magnitude) * movement
      coords[index].y += (force.y / magnitude) * movement
    }
  }

  ordered.forEach((node, index) => {
    positions.set(node.id, { x: coords[index].x, y: coords[index].y })
  })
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
