import { useEffect, useState } from 'react'

import { getHealth } from '../services/api'
import type { HealthResponse } from '../types/api'

export type BackendStatus = 'checking' | 'online' | 'offline'

const POLL_INTERVAL_MS = 30_000

export function useBackendHealth() {
  const [status, setStatus] = useState<BackendStatus>('checking')
  const [health, setHealth] = useState<HealthResponse | null>(null)

  useEffect(() => {
    let cancelled = false

    const check = () => {
      getHealth()
        .then((data) => {
          if (cancelled) return
          setHealth(data)
          setStatus('online')
        })
        .catch(() => {
          if (!cancelled) setStatus('offline')
        })
    }

    check()
    const interval = window.setInterval(check, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  return { status, health }
}
