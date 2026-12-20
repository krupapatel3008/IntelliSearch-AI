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

/**
 * Deterministic Fruchterman–Reingold layout. The same nodes, edges, size, and
 * pins always produce the same coordinates. Pinned positions are left exactly
 * where a drag placed them.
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
