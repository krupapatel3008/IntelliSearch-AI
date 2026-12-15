import { Loader2, PlugZap } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { getOllamaHealth } from '../services/api'
import type { OllamaHealthResponse } from '../types/api'

type ViewState = 'checking' | 'connected' | 'disconnected'

const dotStyles: Record<ViewState, string> = {
  checking: 'bg-amber-400 animate-pulse',
  connected: 'bg-emerald-500',
  disconnected: 'bg-red-500',
}

const labels: Record<ViewState, string> = {
  checking: 'Checking connection…',
  connected: 'Connected',
  disconnected: 'Disconnected',
}

export function OllamaStatus({ model }: { model: string }) {
  const [health, setHealth] = useState<OllamaHealthResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const modelRef = useRef(model)
  modelRef.current = model

  const runCheck = useCallback(async (targetModel: string) => {
    setChecking(true)
    setError(null)
    try {
      const result = await getOllamaHealth(targetModel)
      setHealth(result)
    } catch (err) {
      setHealth(null)
      setError(
        err instanceof Error
          ? err.message
          : 'Could not check the Ollama connection.',
      )
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setChecking(true)
    getOllamaHealth(modelRef.current)
      .then((result) => {
        if (!cancelled) setHealth(result)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setHealth(null)
        setError(
          err instanceof Error
            ? err.message
            : 'Could not check the Ollama connection.',
        )
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const viewState: ViewState = checking
    ? 'checking'
    : health?.status === 'connected'
      ? 'connected'
      : 'disconnected'

  const showServerHelp =
    !checking && health?.status === 'server_unreachable'
  const showModelHelp = !checking && health?.status === 'model_missing'

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={`mt-1.5 size-2.5 shrink-0 rounded-full ${dotStyles[viewState]}`}
          />
          <div className="min-w-0">
            <p className="text-sm font-medium" role="status">
              Ollama status: {labels[viewState]}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {checking
                ? 'Checking the local Ollama server and model…'
                : health
                  ? health.message
                  : error}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => runCheck(model)}
          disabled={checking}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {checking ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <PlugZap className="size-3.5" />
          )}
          {checking ? 'Testing…' : 'Test Connection'}
        </button>
      </div>

      {!checking && health && (
        <dl className="mt-3 grid gap-1.5 border-t border-slate-200 pt-3 text-xs dark:border-slate-700 sm:grid-cols-2">
          <div className="flex items-center gap-1.5">
            <dt className="text-slate-500 dark:text-slate-400">
              Ollama server:
            </dt>
            <dd
              className={
                health.reachable
                  ? 'font-medium text-emerald-600 dark:text-emerald-400'
                  : 'font-medium text-red-600 dark:text-red-400'
              }
            >
              {health.reachable ? 'Running' : 'Not reachable'}
            </dd>
          </div>
          <div className="flex items-center gap-1.5">
            <dt className="text-slate-500 dark:text-slate-400">
              Model {health.model}:
            </dt>
            <dd
              className={
                health.model_available
                  ? 'font-medium text-emerald-600 dark:text-emerald-400'
                  : 'font-medium text-red-600 dark:text-red-400'
              }
            >
              {health.model_available ? 'Installed' : 'Not installed'}
            </dd>
          </div>
        </dl>
      )}

      {showServerHelp && (
        <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="font-medium">Start Ollama on your Mac:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4 font-mono">
            <li>brew install ollama</li>
            <li>ollama serve</li>
          </ol>
        </div>
      )}

      {showModelHelp && (
        <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="font-medium">Download the model:</p>
          <p className="mt-1 font-mono">
            ollama pull {health?.model || model}
          </p>
        </div>
      )}
    </div>
  )
}
