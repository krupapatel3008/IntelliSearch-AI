import { Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { getWebSearchHealth } from '../services/api'
import type { WebSearchHealthResponse } from '../types/api'

export function WebSearchStatus() {
  const [health, setHealth] = useState<WebSearchHealthResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)

  const check = useCallback(async () => {
    setChecking(true)
    setError(null)
    try {
      setHealth(await getWebSearchHealth())
    } catch (err) {
      setHealth(null)
      setError(
        err instanceof Error
          ? err.message
          : 'Could not check the web search configuration.',
      )
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void check()
  }, [check])

  const configured = health?.configured === true

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={`mt-1.5 size-2.5 shrink-0 rounded-full ${
              checking
                ? 'animate-pulse bg-amber-400'
                : configured
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
          />
          <div className="min-w-0">
            <p className="text-sm font-medium" role="status">
              Web search:{' '}
              {checking
                ? 'Checking…'
                : configured
                  ? 'Configured'
                  : 'Not configured'}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {checking
                ? 'Checking the server-side search configuration…'
                : health?.message ?? error}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void check()}
          disabled={checking}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {checking ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          Refresh
        </button>
      </div>
    </div>
  )
}
